import { test, expect } from '@playwright/test';
import { createBackend } from '../mock-backend.mjs';
import { openLedger, openCustomer, addEntry, lsJSON, inviteHash, OTHER_EXEC } from './helpers.mjs';

/* Four customers, one of each kind, with activity dates that disagree with
   both the alphabet and the amounts so every sort has a distinct order:
     Deepak  +100  (milenge)  last 2026-08-09
     Bala    -400  (denge)    last 2026-08-07
     asha    +900  (milenge)  last 2026-08-05
     Chetan     0  (settled)  last 2026-08-03
     Esha    -50   (denge)    last 2026-08-01 */
const ledger = () => {
  const u = (id, name) => ({ user_id: id, name, created_at: '2026-07-01', phone: '', cohort: '', last_reminded: '', token: 'tok_' + id + '_1234567890' });
  const t = (id, user, date, type, amount) => ({ id, user_name: user, date, type, amount, comment: '', photo: '' });
  return {
    users: [u('u1', 'asha'), u('u2', 'Bala'), u('u3', 'Chetan'), u('u4', 'Deepak'), u('u5', 'Esha')],
    transactions: [
      t('t1', 'u1', '2026-08-05', 'given', 900),
      t('t2', 'u2', '2026-08-07', 'received', 400),
      t('t3', 'u3', '2026-08-02', 'given', 250),
      t('t4', 'u3', '2026-08-03', 'received', 250),
      t('t5', 'u4', '2026-08-09', 'given', 100),
      t('t6', 'u5', '2026-08-01', 'received', 50),
    ],
  };
};

const names = (page) => page.locator('.customer-row .customer-name').allTextContents();

async function pick(page, { filter, sort }) {
  await page.locator('#btn-view').click();
  await expect(page.locator('#dlg-view')).toBeVisible();
  if (filter) await page.locator(`#view-filters .opt[data-filter="${filter}"]`).click();
  if (sort) await page.locator(`#view-sorts .opt[data-sort="${sort}"]`).click();
  await page.locator('#dlg-view [data-close]').click();
  await expect(page.locator('#dlg-view')).toBeHidden();
}

test('default is everyone by recent activity, with no filter indicators', async ({ page }) => {
  await openLedger(page, createBackend(ledger()));
  expect(await names(page)).toEqual(['Deepak', 'Bala', 'asha', 'Chetan', 'Esha']);
  await expect(page.locator('#view-status')).toBeHidden();
  await expect(page.locator('#view-dot')).toBeHidden();
});

test('sorts: signed amount both ways, and name both ways ignoring case', async ({ page }) => {
  await openLedger(page, createBackend(ledger()));
  await pick(page, { sort: 'amt-desc' });
  expect(await names(page)).toEqual(['asha', 'Deepak', 'Chetan', 'Esha', 'Bala']);
  await expect(page.locator('#view-status')).toContainText('Amount: high → low');
  await expect(page.locator('#view-dot')).toBeVisible();
  await pick(page, { sort: 'amt-asc' });
  expect(await names(page)).toEqual(['Bala', 'Esha', 'Chetan', 'Deepak', 'asha']);
  await pick(page, { sort: 'name-asc' });
  expect(await names(page)).toEqual(['asha', 'Bala', 'Chetan', 'Deepak', 'Esha']);
  await pick(page, { sort: 'name-desc' });
  expect(await names(page)).toEqual(['Esha', 'Deepak', 'Chetan', 'Bala', 'asha']);
});

test('filters show milenge / denge / settled, with counts in the menu', async ({ page }) => {
  await openLedger(page, createBackend(ledger()));
  await page.locator('#btn-view').click();
  await expect(page.locator('#view-n-all')).toHaveText('5');
  await expect(page.locator('#view-n-due')).toHaveText('2');
  await expect(page.locator('#view-n-adv')).toHaveText('2');
  await expect(page.locator('#view-n-settled')).toHaveText('1');
  await page.locator('#dlg-view [data-close]').click();

  await pick(page, { filter: 'due' });
  expect(await names(page)).toEqual(['Deepak', 'asha']);
  await expect(page.locator('#view-status')).toContainText('Milenge (2)');
  await pick(page, { filter: 'settled' });
  expect(await names(page)).toEqual(['Chetan']);
  // the totals strip always describes the whole ledger, not the filtered list
  await expect(page.locator('#sum-get')).toContainText('1,000');
  await expect(page.locator('#sum-count')).toHaveText('5');
});

test('inside Denge, high → low means the largest amount owed first', async ({ page }) => {
  await openLedger(page, createBackend(ledger()));
  await pick(page, { filter: 'adv', sort: 'amt-desc' });
  expect(await names(page)).toEqual(['Bala', 'Esha']);
  await pick(page, { sort: 'amt-asc' });
  expect(await names(page)).toEqual(['Esha', 'Bala']);
});

test('totals are one-tap filters: tap to apply, tap again or "customers" to clear', async ({ page }) => {
  await openLedger(page, createBackend(ledger()));
  const get = page.locator('.summary-cell[data-filter="due"]');
  const give = page.locator('.summary-cell[data-filter="adv"]');
  await get.click();
  expect(await names(page)).toEqual(['Deepak', 'asha']);
  await expect(get).toHaveAttribute('aria-pressed', 'true');
  await give.click();
  expect(await names(page)).toEqual(['Bala', 'Esha']);
  await expect(get).toHaveAttribute('aria-pressed', 'false');
  await give.click();
  await expect(page.locator('.customer-row')).toHaveCount(5);
  // "customers" is the way back to everyone; it never lights up as a filter itself
  await expect(page.locator('.summary-cell[aria-pressed="true"]')).toHaveCount(0);
  await get.click();
  await page.locator('.summary-cell[data-filter="all"]').click();
  await expect(page.locator('.customer-row')).toHaveCount(5);
});

test('search combines with the filter, and a filter-hidden match is not "nahi mila"', async ({ page }) => {
  await openLedger(page, createBackend(ledger()));
  await pick(page, { filter: 'due' });
  await page.locator('#search').fill('a');           // asha, Bala, Chetan, Deepak, Esha all match
  expect(await names(page)).toEqual(['Deepak', 'asha']);
  await page.locator('#search').fill('bala');        // exists, but is denge
  await expect(page.locator('.customer-row')).toHaveCount(0);
  await expect(page.locator('#search-empty')).toBeHidden();
  await expect(page.locator('#filter-empty')).toBeVisible();
  await page.locator('#filter-empty-all').click();
  expect(await names(page)).toEqual(['Bala']);
  await expect(page.locator('#view-status')).toBeHidden();
});

test('a filter with no customers explains itself instead of a blank list', async ({ page }) => {
  const data = ledger();
  data.transactions = data.transactions.filter((t) => t.user_name !== 'u3');
  data.users = data.users.filter((u) => u.user_id !== 'u3');
  await openLedger(page, createBackend(data));
  await pick(page, { filter: 'settled' });
  await expect(page.locator('#filter-empty')).toBeVisible();
  await expect(page.locator('#filter-empty-title')).toContainText('settled');
  await page.locator('#view-clear').click();
  await expect(page.locator('.customer-row')).toHaveCount(4);
});

test('sort is remembered across a reload; the filter is not', async ({ page }) => {
  await openLedger(page, createBackend(ledger()));
  await pick(page, { filter: 'due', sort: 'name-asc' });
  expect(await lsJSON(page, 'bahi.view')).toEqual({ sort: 'name-asc' });
  await page.reload();
  await expect(page.locator('.customer-row')).toHaveCount(5);
  expect(await names(page)).toEqual(['asha', 'Bala', 'Chetan', 'Deepak', 'Esha']);
  await expect(page.locator('#view-status')).toContainText('Name: A → Z');
  // Reset puts both back and the indicators away
  await page.locator('#view-clear').click();
  expect(await names(page)).toEqual(['Deepak', 'Bala', 'asha', 'Chetan', 'Esha']);
  await expect(page.locator('#view-dot')).toBeHidden();
});

test('a newly added customer is never hidden behind an active filter', async ({ page }) => {
  await openLedger(page, createBackend(ledger()));
  await pick(page, { filter: 'due' });
  await page.locator('#fab').click();
  await page.locator('#cust-input-name').fill('Farid');
  await page.locator('#cust-save').click();
  await expect(page.locator('.customer-row', { hasText: 'Farid' })).toBeVisible();
  await expect(page.locator('.customer-row')).toHaveCount(6);
});

test('paise that net to zero count as settled, not as a ₹0 milenge', async ({ page }) => {
  const data = ledger();
  const t = (id, type, amount) => ({ id, user_name: 'u3', date: '2026-08-03', type, amount, comment: '', photo: '' });
  data.transactions.push(t('p1', 'given', 0.1), t('p2', 'given', 0.2), t('p3', 'received', 0.3));
  await openLedger(page, createBackend(data));
  await pick(page, { filter: 'settled' });
  expect(await names(page)).toEqual(['Chetan']);
  await pick(page, { filter: 'due' });
  expect(await names(page)).toEqual(['Deepak', 'asha']);
  // and every other screen agrees with the list about who is settled
  await pick(page, { filter: 'all' });
  await expect(page.locator('.customer-row', { hasText: 'Chetan' }).locator('.customer-amt small')).toHaveCount(0);
  await openCustomer(page, 'Chetan');
  await expect(page.locator('#bal-word')).toHaveText('settled up');
  await expect(page.locator('#btn-remind')).toBeHidden();
});

test('a filter set in the demo does not follow the merchant out of it', async ({ page }) => {
  await page.goto('/');
  await page.locator('#btn-demo').click();
  await page.locator('.customer-row').first().waitFor();
  await page.locator('.summary-cell[data-filter="adv"]').click();
  await expect(page.locator('#view-status')).toBeVisible();
  await page.locator('#btn-settings').click();
  await page.locator('#btn-leave-demo').click();
  await page.locator('#btn-demo').click();
  await page.locator('.customer-row').first().waitFor();
  await expect(page.locator('#view-status')).toBeHidden();
  await expect(page.locator('.customer-row')).toHaveCount(await page.locator('#sum-count').innerText().then(Number));
});

test('a filter does not follow the merchant into a different khata', async ({ page }) => {
  /* Switched from Settings, not by invite link: a link reloads the page, which
     would clear the filter by accident and prove nothing. */
  const a = createBackend(ledger());
  const b = createBackend({ key: 'otherkey', url: OTHER_EXEC,
    users: [{ user_id: 'z1', name: 'Naya Khata Wala', created_at: '2026-08-01', phone: '', cohort: '', last_reminded: '', token: '' }] });
  await a.install(page, { only: true });
  await b.install(page, { only: true });
  await page.goto('/' + inviteHash(a));
  await expect(page.locator('.customer-row')).toHaveCount(5);
  await pick(page, { filter: 'adv', sort: 'name-desc' });
  expect(await names(page)).toEqual(['Esha', 'Bala']);

  await page.locator('#btn-settings').click();
  await page.locator('.settings-conn summary').click();
  await page.locator('#set-url').fill(OTHER_EXEC);
  await page.locator('#set-key').fill('otherkey');
  await page.locator('#dlg-settings button[type="submit"]').click();
  await page.locator('#switch-go').click();

  // a settled customer: the Denge filter would have hidden the whole new khata
  await expect(page.locator('.customer-row', { hasText: 'Naya Khata Wala' })).toBeVisible();
  await expect(page.locator('#filter-empty')).toBeHidden();
  // the sort is a habit of this phone, not of the khata: it stays
  await expect(page.locator('#view-status')).toHaveText(/^\s*Name: Z → A\s*Reset\s*$/);
});

test('the list follows the money live: settling a customer moves them out of Milenge', async ({ page }) => {
  await openLedger(page, createBackend(ledger()));
  await page.locator('.summary-cell[data-filter="due"]').click();
  await openCustomer(page, 'Deepak');
  await addEntry(page, { type: 'received', amount: 100 });
  await page.locator('#btn-back').click();
  // the filter survived the trip to the customer screen, and Deepak is now settled
  await expect(page.locator('.summary-cell[data-filter="due"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await names(page)).toEqual(['asha']);
  await expect(page.locator('#view-status')).toContainText('Milenge (1)');
  await page.locator('#btn-view').click();
  await expect(page.locator('#view-n-due')).toHaveText('1');
  await expect(page.locator('#view-n-settled')).toHaveText('2');
});

test('a sync keeps the chosen filter and sort, and applies them to what arrived', async ({ page }) => {
  const backend = createBackend(ledger());
  await openLedger(page, backend);
  await pick(page, { filter: 'due', sort: 'amt-desc' });
  backend.state.users.push({ user_id: 'u9', name: 'Gita', created_at: '2026-08-10', phone: '', cohort: '', last_reminded: '', token: '' });
  backend.state.transactions.push({ id: 't9', user_name: 'u9', date: '2026-08-10', type: 'given', amount: 500, comment: '', photo: '' });
  await page.locator('#btn-refresh').click();
  await expect(page.locator('.customer-row')).toHaveCount(3);
  expect(await names(page)).toEqual(['asha', 'Gita', 'Deepak']);
  await expect(page.locator('#view-status')).toContainText('Milenge (3) · Amount: high → low');
});

test('equal amounts fall back to recent activity, so the order never shuffles', async ({ page }) => {
  const data = ledger();
  data.transactions.push({ id: 't7', user_name: 'u3', date: '2026-08-04', type: 'given', amount: 100, comment: '', photo: '' });
  await openLedger(page, createBackend(data));           // Chetan +100 (08-04), Deepak +100 (08-09)
  await pick(page, { sort: 'amt-desc' });
  expect(await names(page)).toEqual(['asha', 'Deepak', 'Chetan', 'Esha', 'Bala']);
  await pick(page, { sort: 'amt-asc' });
  expect(await names(page)).toEqual(['Bala', 'Esha', 'Deepak', 'Chetan', 'asha']);
});

test('name sort reads numbers as numbers and ignores case and accents', async ({ page }) => {
  const u = (id, name) => ({ user_id: id, name, created_at: '2026-07-01', phone: '', cohort: '', last_reminded: '', token: '' });
  await openLedger(page, createBackend({
    users: [u('a', 'Shop 10'), u('b', 'shop 2'), u('c', 'Émile'), u('d', 'eshwar'), u('e', 'Zed')],
    transactions: [],
  }));
  await pick(page, { sort: 'name-asc' });
  expect(await names(page)).toEqual(['Émile', 'eshwar', 'shop 2', 'Shop 10', 'Zed']);
});

for (const junk of ['{"sort":"by-moon-phase"}', 'not json', '"recent"', 'null', '[]', '{"filter":"due"}']) {
  test(`a junk or outdated saved view (${junk}) is ignored, not trusted`, async ({ page }) => {
    await page.addInitScript((v) => localStorage.setItem('bahi.view', v), junk);
    await openLedger(page, createBackend(ledger()));
    await expect(page.locator('.customer-row')).toHaveCount(5);   // a stored filter is never honoured
    expect(await names(page)).toEqual(['Deepak', 'Bala', 'asha', 'Chetan', 'Esha']);
    await expect(page.locator('#view-status')).toBeHidden();
    // and the app still works: a fresh choice replaces the junk
    await page.addInitScript(() => {});
    await pick(page, { sort: 'name-asc' });
    expect(await page.evaluate(() => localStorage.getItem('bahi.view'))).toBe('{"sort":"name-asc"}');
  });
}

test('a choice applies the moment it is tapped, and Esc closes the sheet without undoing it', async ({ page }) => {
  await openLedger(page, createBackend(ledger()));
  await page.locator('#btn-view').click();
  await page.locator('#view-sorts .opt[data-sort="name-asc"]').click();
  await expect(page.locator('#view-sorts .opt[data-sort="name-asc"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#view-sorts .opt[aria-pressed="true"]')).toHaveCount(1);
  await expect(page.locator('#view-filters .opt[aria-pressed="true"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('#dlg-view')).toBeHidden();
  expect(await names(page)).toEqual(['asha', 'Bala', 'Chetan', 'Deepak', 'Esha']);
  // Reset inside the sheet clears both and leaves the sheet open
  await pick(page, { filter: 'due' });
  await page.locator('#btn-view').click();
  await page.locator('#view-reset').click();
  await expect(page.locator('#dlg-view')).toBeVisible();
  await expect(page.locator('#view-filters .opt[data-filter="all"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#view-sorts .opt[data-sort="recent"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await lsJSON(page, 'bahi.view')).toEqual({ sort: 'recent' });
});

test('no customers at all still shows the first-run empty state, whatever the filter', async ({ page }) => {
  await openLedger(page, createBackend({ users: [], transactions: [] }));
  await page.locator('.summary-cell[data-filter="due"]').click();
  await expect(page.locator('#home-empty')).toBeVisible();
  await expect(page.locator('#filter-empty')).toBeHidden();
});

test('phone widths keep the search row, status line and sheet inside the page', async ({ page }) => {
  await openLedger(page, createBackend(ledger()));
  await pick(page, { filter: 'settled', sort: 'amt-desc' });   // the longest status line
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const btn = await page.locator('#btn-view').boundingBox();
    expect(btn.width).toBeGreaterThanOrEqual(44);            // a real touch target
    expect(btn.x + btn.width).toBeLessThanOrEqual(width);
    await page.locator('#btn-view').click();
    // every option and the Done button are reachable on a short screen
    await page.locator('#view-sorts .opt[data-sort="name-desc"]').scrollIntoViewIfNeeded();
    await expect(page.locator('#view-sorts .opt[data-sort="name-desc"]')).toBeInViewport();
    await expect(page.locator('#dlg-view [data-close]')).toBeInViewport();
    await page.locator('#dlg-view [data-close]').click();
  }
});
