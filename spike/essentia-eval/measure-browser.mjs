import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const samples = [
  { file: 'MP3/Anyma - Beautiful.mp3', seconds: '30', label: 'Anyma - Beautiful' },
  { file: 'MP3/Amity (AUS) - Vampiere.mp3', seconds: '30', label: 'Amity (AUS) - Vampiere' },
  { file: 'MP3/Juan Deminicis - Oscillations.mp3', seconds: '30', label: 'Juan Deminicis - Oscillations' },
];
const profilePath = join(tmpdir(), `otomix-essentia-edge-${process.pid}`);
const stopPath = join(tmpdir(), `otomix-essentia-memory-stop-${process.pid}`);
const memoryValues = [];
const logs = [];
let memoryBuffer = '';
const psScript = `
$profile = '${profilePath.replaceAll("'", "''")}';
$stop = '${stopPath.replaceAll("'", "''")}';
while (-not (Test-Path $stop)) {
  try {
    $processes = @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'");
    $tracked = New-Object 'System.Collections.Generic.HashSet[int]';
    foreach ($root in ($processes | Where-Object { $_.CommandLine -like "*$profile*" })) {
      [void]$tracked.Add([int]$root.ProcessId);
    }
    $changed = $true;
    while ($changed) {
      $changed = $false;
      foreach ($process in $processes) {
        if ($tracked.Contains([int]$process.ParentProcessId) -and $tracked.Add([int]$process.ProcessId)) {
          $changed = $true;
        }
      }
    }
    $bytes = ($processes | Where-Object { $tracked.Contains([int]$_.ProcessId) } | Measure-Object WorkingSetSize -Sum).Sum;
    if ($null -eq $bytes) { $bytes = 0; }
    Write-Output "MEMORY:$bytes";
  } catch {
    Write-Output "MEMORY_ERROR:$($_.Exception.Message)";
  }
  Start-Sleep -Milliseconds 200;
}
`;
const sampler = spawn('powershell.exe', ['-NoProfile', '-Command', psScript], {
  stdio: ['ignore', 'pipe', 'pipe'],
});
sampler.stdout.setEncoding('utf8');
sampler.stdout.on('data', (chunk) => {
  memoryBuffer += chunk;
  const lines = memoryBuffer.split(/\r?\n/);
  memoryBuffer = lines.pop() ?? '';
  for (const line of lines) {
    if (line.startsWith('MEMORY:')) memoryValues.push(Number(line.slice('MEMORY:'.length)));
    else if (line.startsWith('MEMORY_ERROR:')) logs.push(line);
  }
});
sampler.stderr.setEncoding('utf8');
sampler.stderr.on('data', (chunk) => logs.push(`memory sampler: ${chunk.trim()}`));
const samplerExit = new Promise((resolveExit) => sampler.once('exit', resolveExit));

await rm(profilePath, { recursive: true, force: true });
await rm(stopPath, { force: true });
const context = await chromium.launchPersistentContext(profilePath, {
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
const page = await context.newPage();
const outputs = [];
page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`));
page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`));
page.on('requestfailed', (request) => logs.push(`requestfailed: ${request.url()} ${request.failure()?.errorText}`));

try {
  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const text = document.querySelector('#status')?.textContent ?? '';
    return text.startsWith('Ready;') || text.startsWith('Error:') || text.startsWith('Worker error:');
  }, { timeout: 60_000 });

  const readyStatus = await page.locator('#status').textContent();
  if (!readyStatus?.startsWith('Ready;')) {
    throw new Error(`Essentia.js failed to initialize in the browser: ${readyStatus}`);
  }
  const coldLoadMs = Number(readyStatus.split(' in ')[1]?.replace(' ms', ''));

  for (const sample of samples) {
    await page.locator('#analysis-seconds').selectOption(sample.seconds);
    await page.locator('#result').evaluate((element) => { element.textContent = ''; });
    await page.locator('#audio-file').setInputFiles(resolve(sample.file));
    await page.waitForFunction(() => {
      const text = document.querySelector('#status')?.textContent ?? '';
      return text.startsWith('Analysis completed') ||
        text.startsWith('Error:') ||
        text.startsWith('Worker error:') ||
        text.startsWith('Decode error:');
    }, { timeout: 180_000 });

    const status = await page.locator('#status').textContent();
    const resultText = await page.locator('#result').textContent();
    outputs.push({
      file: sample.label,
      analyzedSeconds: 30,
      status,
      features: resultText ? JSON.parse(resultText) : null,
    });
    await page.locator('#audio-file').setInputFiles([]);
  }

  const memoryStart = memoryValues.length;
  await page.locator('#analysis-seconds').selectOption('300');
  await page.locator('#result').evaluate((element) => { element.textContent = ''; });
  await page.locator('#audio-file').setInputFiles(resolve(samples[1].file));
  await page.waitForFunction(() => {
    const text = document.querySelector('#status')?.textContent ?? '';
    return text.startsWith('Analysis completed') ||
      text.startsWith('Error:') ||
      text.startsWith('Worker error:') ||
      text.startsWith('Decode error:');
  }, { timeout: 600_000 });

  const fiveMinuteStatus = await page.locator('#status').textContent();
  const fiveMinuteResult = await page.locator('#result').textContent();
  const fiveMinuteMemory = memoryValues.slice(memoryStart);
  outputs.push({
    file: samples[1].label,
    analyzedSeconds: 300,
    status: fiveMinuteStatus,
    features: fiveMinuteResult ? JSON.parse(fiveMinuteResult) : null,
    peakBrowserProcessTreeMB: fiveMinuteMemory.length
      ? Math.max(...fiveMinuteMemory) / (1024 * 1024)
      : null,
    memorySamples: fiveMinuteMemory.length,
  });

  console.log(JSON.stringify({ coldLoadMs, outputs, logs }, null, 2));
} finally {
  await context.close();
  await writeFile(stopPath, 'stop');
  await samplerExit;
  await rm(profilePath, { recursive: true, force: true });
  await rm(stopPath, { force: true });
}
