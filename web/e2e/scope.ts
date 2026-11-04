import { expect, type Locator, type Page } from '@playwright/test';

/** The header's organisation and pool button, and the sheet it opens (shell/OrgPoolSwitcher). */
export const scopeButton = (page: Page) => page.getByRole('button', { name: /^Organisation and pool: / });
export const scopeSheet = (page: Page) => page.getByRole('dialog', { name: 'Organisation and pool' });

const rows = (page: Page, list: 'Pools' | 'Organisations') => scopeSheet(page).getByRole('list', { name: list }).getByRole('button');
const labels = (found: Locator) => found.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function openScope(page: Page): Promise<void> {
  if (await scopeSheet(page).isVisible()) return;
  await scopeButton(page).click();
  await expect(scopeSheet(page)).toBeVisible();
}

export async function closeScope(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(scopeSheet(page)).toHaveCount(0);
}

/** The current choice, as the header button names it. */
export async function expectScope(page: Page, pool: string, org: string, options?: { timeout?: number }): Promise<void> {
  await expect(scopeButton(page)).toHaveAccessibleName(`Organisation and pool: ${pool}, ${org}`, options);
}

/** The pool rows, "All pools" first, each as "<pool>, <role>". */
export async function expectPools(page: Page, expected: string[]): Promise<void> {
  await openScope(page);
  await expect.poll(() => labels(rows(page, 'Pools'))).toEqual(expected);
  await closeScope(page);
}

/** The organisation rows ("<org>, <role>"); an empty list means the section is not shown. */
export async function expectOrgs(page: Page, expected: string[]): Promise<void> {
  await openScope(page);
  if (expected.length === 0) await expect(scopeSheet(page).getByRole('list', { name: 'Organisations' })).toHaveCount(0);
  else await expect.poll(() => labels(rows(page, 'Organisations'))).toEqual(expected);
  await closeScope(page);
}

/** Picks a pool by its row ("<pool>, <role>"); the sheet closes. */
export async function choosePool(page: Page, row: string): Promise<void> {
  await openScope(page);
  await scopeSheet(page).getByRole('button', { name: row, exact: true }).click();
  await expect(scopeSheet(page)).toHaveCount(0);
}

/** Switches organisation by name; the sheet stays open for a pool, so it is closed here. */
export async function chooseOrg(page: Page, name: string): Promise<void> {
  await openScope(page);
  await scopeSheet(page)
    .getByRole('list', { name: 'Organisations' })
    .getByRole('button', { name: new RegExp(`^${escape(name)}(, .*)?$`) })
    .click();
  await expect(scopeButton(page)).toHaveAccessibleName(new RegExp(`, ${escape(name)}$`));
  await closeScope(page);
}
