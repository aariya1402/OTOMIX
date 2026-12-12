import { expect, test } from '@playwright/test';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';

const ANALYSIS_TIMEOUT = 240_000;

test('exports a nonempty mix from two uploaded MP3s', async ({ page, browserName }) => {
  test.setTimeout(300_000);

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const supportsOfflineAudioContext = await page.evaluate(
    () => typeof OfflineAudioContext === 'function'
  );
  test.skip(
    !supportsOfflineAudioContext,
    'This browser does not support OfflineAudioContext, which the export renderer requires'
  );

  const uploadedTracks = [
    {
      title: 'Agustin Pietrocola - Another Galaxy.mp3',
      path: resolve(process.cwd(), 'MP3', 'Agustin Pietrocola - Another Galaxy.mp3'),
    },
    {
      title: 'Alex Garett - Make Me Sick.mp3',
      path: resolve(process.cwd(), 'MP3', 'Alex Garett - Make Me Sick.mp3'),
    },
  ];
  const uploadInput = page.getByLabel('Browse audio files');
  const hashLookup = page.waitForResponse((response) =>
    new URL(response.url()).pathname.includes('/api/v1/catalog/features/by-hash/'),
    { timeout: ANALYSIS_TIMEOUT }
  );
  await uploadInput.setInputFiles(uploadedTracks.map((track) => track.path));
  await hashLookup;
  await expect.poll(
    () => uploadInput.evaluate((input) => (input as HTMLInputElement).files?.length ?? 0),
    { timeout: ANALYSIS_TIMEOUT }
  ).toBe(0);

  for (const [index, track] of uploadedTracks.entries()) {
    const row = page.locator('[data-testid^="track-row-"]').filter({ hasText: track.title }).last();
    const dropTargetTestId = index === 0 ? 'queue-empty-state' : 'queue-rows';
    const dropTarget = page.getByTestId(dropTargetTestId);
    await expect(row).toBeVisible();
    await expect(row.locator('[data-testid^="bpm-"]')).toBeVisible();
    await expect(row.locator('[data-testid^="key-"]')).toBeVisible();
    await expect(row).toHaveAttribute('draggable', 'true');
    if (browserName === 'webkit') {
      const dropWasHandled = await row.evaluate((source, targetTestId) => {
        const target = document.querySelector(`[data-testid="${targetTestId}"]`);
        if (!(target instanceof HTMLElement)) throw new Error('Queue drop target is missing');
        const trackId = source.getAttribute('data-testid')?.replace(/^track-row-/, '');
        if (!trackId) throw new Error('Library row has no track ID');
        const dataTransfer = new DataTransfer();
        dataTransfer.setData('text/plain', trackId);
        source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }));
        target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }));
        const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer });
        target.dispatchEvent(drop);
        return drop.defaultPrevented;
      }, dropTargetTestId);
      expect(dropWasHandled).toBe(true);
    } else {
      await row.dragTo(dropTarget);
    }
    await expect(page.getByTestId('queue-count')).toHaveText(`${index + 1} track${index === 0 ? '' : 's'}`);
  }

  const exportButton = page.locator('.export-mix');
  await expect(exportButton).toBeEnabled();

  const downloadPromise = page.waitForEvent('download');
  await exportButton.click();
  const download = await downloadPromise;
  const downloadedFilePath = await download.path();
  if (!downloadedFilePath) {
    throw new Error('Playwright did not provide a path for the exported download');
  }

  const { size } = await stat(downloadedFilePath);
  console.log(`[E2E] Downloaded file size: ${size} bytes`);
  expect(size).toBeGreaterThan(0);
});
