# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: p08-core-journey.spec.ts >> seeded tenant can queue three tracks, compute a timeline, and preview a plan
- Location: e2e\p08-core-journey.spec.ts:3:1

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByRole('heading', { name: 'OTOMIX P08 journey harness' })
Expected: visible
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByRole('heading', { name: 'OTOMIX P08 journey harness' }) with timeout 5000ms
  - waiting for getByRole('heading', { name: 'OTOMIX P08 journey harness' })

```

# Test source

```ts
  1  | import { expect, test } from '@playwright/test';
  2  | 
  3  | test('seeded tenant can queue three tracks, compute a timeline, and preview a plan', async ({ page }) => {
  4  |   await page.goto('/journey');
> 5  |   await expect(page.getByRole('heading', { name: 'OTOMIX P08 journey harness' })).toBeVisible();
     |                                                                                   ^ Error: expect(locator).toBeVisible() failed
  6  |   await expect(page.getByText(/Seeded signed-in tenant; 3 uploaded tracks/)).toBeVisible();
  7  | 
  8  |   for (const trackId of ['track-1', 'track-2', 'track-3']) {
  9  |     await page.getByRole('button', { name: new RegExp(`^${trackId},`) }).click();
  10 |   }
  11 | 
  12 |   await expect(page.getByRole('button', { name: 'Remove track-1' })).toBeVisible();
  13 |   await expect(page.getByRole('button', { name: 'Remove track-2' })).toBeVisible();
  14 |   await expect(page.getByRole('button', { name: 'Remove track-3' })).toBeVisible();
  15 |   await expect(page.getByLabel('Timeline')).toHaveText('Timeline beats: 6');
  16 | 
  17 |   await page.getByRole('button', { name: 'Build plan' }).click();
  18 |   await expect(page.getByLabel('Plan status')).toHaveText('Mix plan ready');
  19 |   await page.getByRole('button', { name: 'Preview' }).click();
  20 |   await expect(page.getByLabel('Preview status')).toHaveText('Preview scheduled: 1');
  21 |   await expect(page.getByLabel('DSP automation count')).toHaveText('DSP automations: 2');
  22 | });
  23 | 
```