import { test, expect, type Page } from './fixture';

// ROADMAP row 182: the unsubscribe trash at the end of Sources. The routes are
// mocked: e2e cannot subscribe without the network, and the seeded sources are
// shared with other suites (test/importer/trash.test.ts covers the server).
async function login(page: Page) {
  await page.goto('/studio/login');
  await page.locator('[name=password]').fill('test-password');
  await page.getByRole('button', { name: 'log in', exact: true }).click();
  await expect(page.locator('#composer-text')).toBeVisible();
}
const trashed = {
  id: 'trashed-one', kind: 'blyg', origin: 'https://gone.example/', feedUrl: 'https://gone.example/feed.xml', hopperFeedUrl: null, title: 'Gone Blyg',
  trashedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(), purgeAfter: new Date(Date.now() + 28 * 86_400_000).toISOString(),
  kept: { hopperItems: 2, signals: 1, readMarks: 0 },
};

test('an unsubscribed source waits in the trash and offers restore', async ({ page }) => {
  let items = [trashed];
  const calls: string[] = [];
  await page.route('**/api/subscription-trash', (route) => route.fulfill({ json: { items } }));
  await page.route('**/api/subscription-trash/trashed-one/restore', (route) => {
    calls.push('restore');
    items = [];
    return route.fulfill({ status: 503, json: { code: 'internal', message: 'restore failed in this test' } });
  });
  await login(page);
  await page.goto('/studio/reading?view=sources');
  const row = page.locator('#subscription-trash [data-trash="trashed-one"]');
  await expect(row).toContainText('Gone Blyg');
  await expect(row).toContainText('2 hopper picks · 1 thumb');
  await expect(row).toContainText('28 days left');
  await row.locator('[data-action="restore"]').click();
  // The failure is shown, and the list reloads from the server, which now holds nothing.
  await expect(page.getByText('restore failed in this test')).toBeVisible();
  await expect(page.locator('#subscription-trash')).toHaveCount(0);
  expect(calls).toEqual(['restore']);
});

test('the trash stays hidden while it is empty', async ({ page }) => {
  await page.route('**/api/subscription-trash', (route) => route.fulfill({ json: { items: [] } }));
  await login(page);
  await page.goto('/studio/reading?view=sources');
  await expect(page.locator('[aria-label="subscriptions"]')).toBeVisible();
  await expect(page.locator('#subscription-trash')).toHaveCount(0);
});
