'use strict';

const { test, expect } = require('@playwright/test');

test.use({
  launchOptions: {
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  },
});

test('P12 local auditory test loads real audio and phase controls', async ({ page, request }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  await page.goto('http://localhost:3010/p12-audio-test.html', {
    waitUntil: 'networkidle',
  });

  await expect(page.locator('h1')).toHaveText('P12 Audible Transition Test');
  await expect(page.locator('#outgoing option')).not.toHaveCount(0);
  await expect(page.locator('#incoming option')).not.toHaveCount(0);

  const mp3Response = await request.get(
    'http://localhost:3010/MP3/Alex%20Swank%20-%20Hope.mp3',
  );
  expect(mp3Response.status()).toBe(200);
  expect(mp3Response.headers()['content-type']).toContain('audio/mpeg');

  await page.click('#play-cancel');
  await page.click('#scan-residual');
  await expect(page.locator('#residual-result')).not.toContainText('Not scanned');
  await expect(page.locator('#residual-result')).not.toContainText('Loading');

  expect(pageErrors).toEqual([]);
});
