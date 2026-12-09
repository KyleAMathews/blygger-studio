/**
 * A client hands the owner to authorize by a navigation from its own site, so a
 * signed-in owner arrives with `Sec-Fetch-Site: cross-site`. The owner bridge
 * refuses cross-site requests (docs/auth-security-evaluation.md I02), and bridging
 * there was a 500 for every signed-in owner (found session 97 by the coauthor agent's
 * first grant on venkateshrao). Now the owner is asked for the password through the
 * provider's signed login continuation, and I02 stays as it was.
 * Also: the login and consent pages name the blyg (Venkat, session 97).
 * Driver: the real Worker at a /blyg mount. Limits: targeted witnesses; the OAuth
 * flow oracles are separate, and the law for this path is proposed to them.
 */
import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { makeApp } from '../src/index.ts';

const base = 'https://cross-site-authorize.example.test';
const navigation = { accept: 'text/html,application/xhtml+xml', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };

async function fixture() {
  const app = makeApp('/blyg');
  const ip = 'fd00:' + crypto.randomUUID().replaceAll('-', '').match(/.{4}/g)!.slice(0, 7).join(':');
  const request = async (path: string, init: RequestInit = {}) => {
    const req = new Request(new URL(path, base), { redirect: 'manual', ...init });
    req.headers.set('CF-Connecting-IP', ip);
    const ctx = createExecutionContext(), response = await app.fetch(req, env, ctx);
    await waitOnExecutionContext(ctx); return response;
  };
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('site_title', 'Cross-Site Test Blyg') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  const loggedIn = await request('/blyg/studio/login', { method: 'POST', body: new URLSearchParams({ password: env.OWNER_PASSWORD }) });
  expect(loggedIn.status).toBe(302);
  const cookie = loggedIn.headers.get('set-cookie')!.split(';')[0];
  const registered = await request('/blyg/studio/auth/oauth2/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    client_name: 'coauthor', redirect_uris: ['https://agent.example.test/callback'], grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'], token_endpoint_auth_method: 'client_secret_basic', scope: 'offline_access owner:read owner:draft',
  }) });
  expect(registered.status).toBe(201);
  const { client_id } = await registered.json() as { client_id: string };
  const challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('v'.repeat(43)))))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const authorize = '/blyg/studio/auth/oauth2/authorize?' + new URLSearchParams({
    response_type: 'code', client_id, redirect_uri: 'https://agent.example.test/callback', scope: 'offline_access owner:read owner:draft',
    state: 'st', code_challenge: challenge, code_challenge_method: 'S256', resource: base + '/blyg/api',
  });
  return { request, cookie, authorize };
}

const unescapeHtml = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

it('a signed-in owner arriving cross-site is asked for the password, never a 500, and reaches consent', async () => {
  const f = await fixture();
  const arrival = await f.request(f.authorize, { headers: { cookie: f.cookie, ...navigation, 'sec-fetch-site': 'cross-site' } });
  expect(arrival.status).toBe(302);
  const login = new URL(arrival.headers.get('location')!, base);
  expect(login.pathname).toBe('/blyg/studio/login');
  expect(login.searchParams.has('sig')).toBe(true);
  // The refused bridge minted nothing.
  expect(arrival.headers.getSetCookie()).toEqual([]);

  const page = await f.request(login.pathname + login.search, { headers: { cookie: f.cookie, ...navigation, 'sec-fetch-site': 'cross-site' } });
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain('type="password"');
  const query = /name="oauth_query" value="([^"]*)"/.exec(html);
  expect(query).not.toBeNull();

  const posted = await f.request('/blyg/studio/login', { method: 'POST', headers: { cookie: f.cookie, origin: base, 'sec-fetch-site': 'same-origin', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ password: env.OWNER_PASSWORD, return_to: '', oauth_query: unescapeHtml(query![1]) }).toString() });
  expect(posted.status).toBe(302);
  const consent = new URL(posted.headers.get('location')!, base);
  expect(consent.pathname).toBe('/blyg/studio/auth/consent');
  const cookies = [f.cookie, ...posted.headers.getSetCookie().map(c => c.split(';')[0])].join('; ');
  const consentPage = await f.request(consent.pathname + consent.search, { headers: { cookie: cookies, ...navigation, 'sec-fetch-site': 'same-origin' } });
  expect(consentPage.status).toBe(200);
  expect(await consentPage.text()).toContain('Allow coauthor?');
});

it('a signed-in owner arriving from the same site still goes straight to consent (the bridge path is unchanged)', async () => {
  const f = await fixture();
  const arrival = await f.request(f.authorize, { headers: { cookie: f.cookie, ...navigation, 'sec-fetch-site': 'same-site' } });
  expect(arrival.status).toBe(200);
  expect(arrival.headers.get('content-type')).toContain('text/html');
  expect(await arrival.text()).toContain('Allow coauthor?');
});

it('the login and consent pages name the blyg and its address', async () => {
  const f = await fixture();
  const signedOut = await f.request('/blyg/studio/login', { headers: navigation });
  const login = await signedOut.text();
  expect(login).toContain('<h1>Cross-Site Test Blyg</h1>');
  expect(login).toContain('cross-site-authorize.example.test/blyg/');
  expect(login).toContain('<title>blyg studio — Cross-Site Test Blyg — login</title>');

  const consent = await (await f.request(f.authorize, { headers: { cookie: f.cookie, ...navigation, 'sec-fetch-site': 'same-origin' } })).text();
  expect(consent).toContain('<strong>Cross-Site Test Blyg</strong> (cross-site-authorize.example.test/blyg/)');
});

it('a blyg title is escaped on both pages', async () => {
  const f = await fixture();
  await env.DB.prepare("UPDATE settings SET value = '<img src=x onerror=alert(1)>' WHERE key = 'site_title'").run();
  const login = await (await f.request('/blyg/studio/login', { headers: navigation })).text();
  const consent = await (await f.request(f.authorize, { headers: { cookie: f.cookie, ...navigation, 'sec-fetch-site': 'same-origin' } })).text();
  for (const html of [login, consent]) {
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  }
});
