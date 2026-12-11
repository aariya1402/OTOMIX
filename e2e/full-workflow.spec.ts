import { expect, test } from '@playwright/test';
import { resolve } from 'path';

test.describe.configure({ retries: 0 });

test('Full workflow: Fast visibility, Deep persistence, hydration, and Preview scheduling', async ({ page }) => {
  await page.goto('http://localhost:5173', { waitUntil: 'networkidle', timeout: 60_000 });

  const filePath = resolve(
    process.cwd(),
    'packages',
    'workers',
    'test',
    'fixtures',
    '5s-48khz-stereo.flac'
  );

  await page.locator('input[aria-label="Browse audio files"]').setInputFiles(filePath);

  const localTrack = page.locator('[data-testid^="track-row-local-"]').first();
  await expect(localTrack).toBeVisible({ timeout: 120_000 });
  await expect(localTrack).toHaveAttribute('data-analysis-stage', 'fast');

  await expect(localTrack).toHaveAttribute('data-analysis-stage', 'deep', { timeout: 120_000 });
  await expect(page.getByTestId(/^bpm-local-/)).toBeVisible();
  await expect(page.getByTestId(/^key-local-/)).toBeVisible();

  const trackId = await localTrack.getAttribute('data-testid');
  expect(trackId).toMatch(/^track-row-local-/);

  await page.reload({ waitUntil: 'networkidle', timeout: 60_000 });

  const hydratedTrack = page.locator('[data-testid^="track-row-local-"]').first();
  await expect(hydratedTrack).toBeVisible({ timeout: 30_000 });
  await expect(hydratedTrack).toHaveAttribute('data-analysis-stage', 'deep');

  await hydratedTrack.click();
  await page.locator('input[aria-label="Re-pick audio file"]').setInputFiles(filePath);
  await expect(page.getByTestId(/^needs-file-badge-/)).toHaveCount(0, { timeout: 30_000 });

  await hydratedTrack.dragTo(page.getByTestId('queue-rows'));
  await expect(page.getByTestId('queue-count')).toContainText('1 track');

  const playMix = page.getByRole('button', { name: 'Play Mix' });
  await expect(playMix).toBeEnabled({ timeout: 30_000 });
  await playMix.click();

  const unsupportedWebAudio = page.getByText('This browser does not support Web Audio');
  if (await unsupportedWebAudio.isVisible().catch(() => false)) {
    await expect(unsupportedWebAudio).toBeVisible();
  } else {
    await expect(
      page.getByRole('button', { name: /Playing Mix/ })
    ).toBeVisible({ timeout: 30_000 });

    await expect(page.getByTestId('preview-progress')).toBeVisible({ timeout: 30_000 });
  }
});
