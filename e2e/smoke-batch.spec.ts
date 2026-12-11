import { expect, test } from '@playwright/test';
import { resolve } from 'path';

test.describe.configure({ retries: 0 });

test('SMOKE-015: normal MP3/FLAC flow and five-track batch reach Deep', async ({ page }) => {
  await page.goto('http://localhost:5173', {
    waitUntil: 'networkidle',
    timeout: 60_000,
  });

  const fixturePath = resolve(
    process.cwd(),
    'packages',
    'workers',
    'test',
    'fixtures',
    '5s-48khz-stereo.flac'
  );
  const audioInput = page.locator('input[aria-label="Browse audio files"]');

  await audioInput.setInputFiles(fixturePath);

  const firstTrack = page.locator('[data-testid^="track-row-local-"]').first();
  await expect(firstTrack).toHaveAttribute('data-analysis-stage', 'deep', {
    timeout: 120_000,
  });

  await audioInput.setInputFiles([
    fixturePath,
    fixturePath,
    fixturePath,
    fixturePath,
    fixturePath,
  ]);

  await expect(page.getByTestId('app-title')).toBeVisible();

  const sortControl = page.getByRole('combobox', { name: 'Sort tracks' });
  await expect(sortControl).toBeEnabled();
  await sortControl.selectOption({ label: 'BPM' });

  const batchTracks = page.locator('[data-testid^="track-row-local-"]');
  await expect(batchTracks).toHaveCount(6, { timeout: 180_000 });

  await expect
    .poll(async () => {
      const deepTracks = page.locator(
        '[data-testid^="track-row-local-"][data-analysis-stage="deep"]'
      );
      return deepTracks.count();
    }, { timeout: 180_000 })
    .toBe(6);

  await expect(page.getByTestId('app-title')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'OTOMIX MixPlan' })).toBeVisible();
});
