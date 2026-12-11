// Link previews (session 96): a long og:description, the avatar fallback as a
// small card, and the owner's switch that drops the avatar from item previews.
import { SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { apiJson, BASE, createAndPublish, getPublic, login } from "./helpers.ts";

const meta = (html: string, attr: string, name: string) => new RegExp(`<meta ${attr}="${name}" content="([^"]*)">`).exec(html)?.[1];

async function uploadAvatar(cookie: string) {
  const form = new FormData();
  form.set("file", new File([new Uint8Array([7, 7])], "me.png", { type: "image/png" }));
  const avatar = (await (await SELF.fetch(`${BASE}/blyg/api/media`, { method: "POST", headers: { cookie }, body: form })).json()) as { id: string };
  await apiJson(cookie, "PATCH", "/blyg/api/settings", { avatarMediaId: avatar.id });
}

// Settings outlive a test in this pool.
beforeEach(async () => {
  await apiJson(await login(), "PATCH", "/blyg/api/settings", { siteUrl: "https://example.org/blyg/", avatarMediaId: "", socialAvatar: true });
});

describe("og:description", () => {
  const sentence = "Protocols are the thin layer where coordination happens between strangers. ";

  it("carries up to 1,000 characters, cut at a word, while the meta description stays short", async () => {
    // A thread: a fragment is capped at 1,000 characters, so its whole text always fits.
    const cookie = await login();
    const id = (await apiJson(cookie, "POST", "/blyg/api/items", { contentMd: sentence.repeat(30), kind: "thread" })).json.id as string;
    expect((await apiJson(cookie, "POST", `/blyg/api/items/${id}/publish`, {})).status).toBe(200);
    const html = await (await getPublic(`/blyg/t/${id}/`)).text();
    const og = meta(html, "property", "og:description")!;
    expect(og.length).toBeLessThanOrEqual(1001);
    expect(og.length).toBeGreaterThan(800);
    expect(og.endsWith("…")).toBe(true);
    expect(og.slice(0, -1)).toMatch(/[a-z.]$/);
    expect(sentence.repeat(30)).toContain(og.slice(0, -1));
    expect(meta(html, "name", "description")!.length).toBeLessThanOrEqual(201);
  });

  it("is the whole text when it fits", async () => {
    const id = await createAndPublish(await login(), "# Title\n\nA short body.");
    const html = await (await getPublic(`/blyg/f/${id}/`)).text();
    expect(meta(html, "property", "og:description")).toBe("A short body.");
  });
});

describe("the avatar in item previews", () => {
  it("is a small card, not the large banner", async () => {
    const cookie = await login();
    await uploadAvatar(cookie);
    const id = await createAndPublish(cookie, "no picture here");
    const html = await (await getPublic(`/blyg/f/${id}/`)).text();
    expect(meta(html, "property", "og:image")).toBeTruthy();
    expect(meta(html, "name", "twitter:card")).toBe("summary");
  });

  it("is left out when the owner turns it off, on live and pinned pages alike", async () => {
    const cookie = await login();
    await uploadAvatar(cookie);
    await apiJson(cookie, "PATCH", "/blyg/api/settings", { socialAvatar: false });
    expect((await apiJson(cookie, "GET", "/blyg/api/settings")).json.socialAvatar).toBe(false);
    const id = await createAndPublish(cookie, "no picture here either");
    await apiJson(cookie, "PUT", `/blyg/api/items/${id}/versions/1/pin`);
    for (const path of [`/blyg/f/${id}/`, `/blyg/f/${id}/v1/`]) {
      const html = await (await getPublic(path)).text();
      expect(html).not.toContain("og:image");
      expect(meta(html, "name", "twitter:card")).toBe("summary");
    }
    // The archive is the blyg itself: its face stays.
    expect(await (await getPublic("/blyg/archive/")).text()).toContain('property="og:image"');
  });
});
