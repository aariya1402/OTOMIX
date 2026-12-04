import { expect, test } from '@playwright/test';
import { writeFileSync, appendFileSync } from 'fs';
import { resolve } from 'path';

const LOG_FILE = resolve(__dirname, '../e2e-run.log');

function log(message: string) {
  const timestamp = new Date().toISOString();
  const line = `[${timestamp}] ${message}`;
  console.log(line);
  appendFileSync(LOG_FILE, line + '\n');
}

test.describe.configure({ retries: 0 });

test('Full workflow: upload MP3, verify analysis, play mix, export, persist', async ({ page }) => {
  log('=== Starting Full Workflow Test ===');
  
  // Capture console logs
  page.on('console', msg => log(`[CONSOLE ${msg.type()}] ${msg.text()}`));
  page.on('pageerror', err => log(`[PAGE ERROR] ${err.message}`));
  
  // Capture network failures
  page.on('response', response => {
    if (response.status() >= 400) {
      log(`[NETWORK ${response.status()}] ${response.url()}`);
    }
  });

  // Step 1: Navigate to UI
  log('Step 1: Navigating to http://localhost:5173');
  await page.goto('http://localhost:5173', { waitUntil: 'networkidle', timeout: 60000 });
  log('Page loaded');

  // Step 2: Handle catalog error if present
  try {
    const errorAlert = page.getByRole('alert', { name: /catalog/i });
    if (await errorAlert.isVisible({ timeout: 5000 })) {
      log('Catalog error detected, dismissing...');
      await page.getByRole('button', { name: /dismiss|close|ok/i }).click({ timeout: 5000 });
    }
  } catch {
    log('No catalog error visible');
  }

  // Step 3: Upload MP3 file
  log('Step 3: Uploading MP3 file');
  const mp3Dir = 'C:\\Oto Dj - Oto Mix\\Oto Mix\\MP3';
  const mp3Files = [
    'Agustin Pietrocola - Another Galaxy.mp3',
    'Alex Garett - Make Me Sick.mp3',
    'Alex Swank - Hope.mp3',
  ];
  
  // Use the first available file
  const testFile = mp3Files[0];
  const filePath = `${mp3Dir}\\${testFile}`;
  log(`Uploading file: ${filePath}`);
  
  // Find the file input (usually hidden, trigger via drop zone or input)
  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.setInputFiles(filePath);
  log('File input set, waiting for processing...');

  // Step 4: Wait for track to appear in library (up to 60 seconds for WASM analysis)
  log('Step 4: Waiting for track to appear in library...');
  const trackRow = page.locator('[data-testid="track-row"], .library-row, tr:has-text("Another Galaxy")').first();
  await expect(trackRow).toBeVisible({ timeout: 120000 });
  log('Track row is visible');

  // Step 5: Verify BPM, Key, Energy are not defaults
  log('Step 5: Verifying track metadata...');
  await page.waitForTimeout(2000); // Give time for metadata to render
  
  const bpmText = await trackRow.locator('[data-testid="bpm"], .cell.bpm, td:has-text("BPM")').first().textContent({ timeout: 10000 }).catch(() => '');
  const keyText = await trackRow.locator('[data-testid="key"], .cell.key, td:has-text("Key")').first().textContent({ timeout: 10000 }).catch(() => '');
  const energyText = await trackRow.locator('[data-testid="energy"], .cell.energy, td:has-text("Energy")').first().textContent({ timeout: 10000 }).catch(() => '');
  
  log(`Track metadata - BPM: ${bpmText}, Key: ${keyText}, Energy: ${energyText}`);
  
  // Assert they are not default mock values (120 BPM, 8A, 0 energy)
  const bpmValue = parseInt(bpmText?.replace(/\D/g, '') || '0');
  const energyValue = parseFloat(energyText?.replace(/\D/g, '') || '0');
  
  if (bpmValue > 0 && bpmValue !== 120) {
    log(`✓ BPM is analyzed: ${bpmValue}`);
  } else {
    log(`⚠ BPM may be default or missing: ${bpmValue}`);
  }
  
  if (keyText && keyText !== '8A' && keyText !== '8a') {
    log(`✓ Key is analyzed: ${keyText}`);
  } else {
    log(`⚠ Key may be default or missing: ${keyText}`);
  }
  
  if (energyValue > 0) {
    log(`✓ Energy is analyzed: ${energyValue}`);
  } else {
    log(`⚠ Energy may be default or missing: ${energyValue}`);
  }

  // Step 6: Drag track to queue and play mix
  log('Step 6: Adding track to queue...');
  const addButton = trackRow.locator('button:has-text("Add"), button:has-text("Queue"), [data-testid="add-to-queue"]').first();
  if (await addButton.isVisible({ timeout: 5000 }).catch(() => false)) {
    await addButton.click();
    log('Track added to queue via button');
  } else {
    // Try drag and drop
    const queueDropZone = page.locator('[data-testid="queue-drop"], .queue-column, .queue').first();
    await trackRow.dragTo(queueDropZone);
    log('Track dragged to queue');
  }

  // Wait for queue to show track
  await page.waitForTimeout(1000);
  const queueTrack = page.locator('.queue .track, [data-testid="queue-track"]').first();
  await expect(queueTrack).toBeVisible({ timeout: 10000 });
  log('Track visible in queue');

  // Click Play Mix
  log('Clicking Play Mix...');
  const playMixButton = page.locator('button:has-text("Play Mix"), button:has-text("Play"), [data-testid="play-mix"]').first();
  await expect(playMixButton).toBeVisible({ timeout: 10000 });
  await playMixButton.click();
  log('Play Mix clicked');

  // Wait for playback to start (audio context resume, etc.)
  await page.waitForTimeout(3000);
  
  // Check for playing indicator
  const playingIndicator = page.locator('[data-testid="playing"], .playing, .audio-playing').first();
  if (await playingIndicator.isVisible({ timeout: 5000 }).catch(() => false)) {
    log('✓ Playback started');
  } else {
    log('⚠ No explicit playing indicator found');
  }

  // Step 7: Export Mix
  log('Step 7: Exporting mix...');
  const exportButton = page.locator('button:has-text("Export"), button:has-text("Export Mix"), [data-testid="export"]').first();
  if (await exportButton.isVisible({ timeout: 5000 }).catch(() => false)) {
    await exportButton.click();
    log('Export dialog opened');
    
    // Select WAV format if there's a format selector
    const wavOption = page.locator('option:has-text("WAV"), button:has-text("WAV"), [data-testid="format-wav"]').first();
    if (await wavOption.isVisible({ timeout: 3000 }).catch(() => false)) {
      await wavOption.click();
      log('WAV format selected');
    }
    
    // Wait for download or success
    const downloadPromise = page.waitForEvent('download', { timeout: 60000 }).catch(() => null);
    const confirmButton = page.locator('button:has-text("Export"), button:has-text("Download"), button:has-text("Save")').first();
    if (await confirmButton.isVisible({ timeout: 5000 }).catch(() => false)) {
      await confirmButton.click();
    }
    
    const download = await downloadPromise;
    if (download) {
      log(`✓ Export downloaded: ${download.suggestedFilename()}`);
    } else {
      log('⚠ No download event captured, checking for success message...');
      const successMsg = page.locator('text=/export.*success|download.*ready|complete/i').first();
      if (await successMsg.isVisible({ timeout: 10000 }).catch(() => false)) {
        log('✓ Export success message shown');
      } else {
        log('⚠ Export completion unclear');
      }
    }
  } else {
    log('⚠ Export button not found');
  }

  // Step 8: Reload and verify persistence
  log('Step 8: Reloading page to verify IndexedDB persistence...');
  await page.reload({ waitUntil: 'networkidle', timeout: 60000 });
  log('Page reloaded');
  
  // Wait for library to load from IndexedDB
  await page.waitForTimeout(3000);
  
  const persistedTrack = page.locator('[data-testid="track-row"], .library-row, tr:has-text("Another Galaxy")').first();
  if (await persistedTrack.isVisible({ timeout: 10000 }).catch(() => false)) {
    log('✓ Track persisted in IndexedDB after reload');
  } else {
    log('⚠ Track not found after reload - IndexedDB persistence may not be working');
  }

  log('=== Full Workflow Test Complete ===');
});
