import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(root, '..', '..');
const edgePath = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const samples = [
  { file: 'Anyma - Beautiful.mp3', bpm: 127, key: 'F# major' },
  { file: 'Amity (AUS) - Vampiere.mp3', bpm: 124, key: 'G minor' },
  { file: 'Juan Deminicis - Oscillations.mp3', bpm: 120, key: 'D major' },
];
const bpmCandidates = [
  { name: 'web-audio-beat-detector', page: 'web.html' },
  { name: 'realtime-bpm-analyzer', page: 'realtime.html' },
];
const candidates = process.argv[2] === 'meyda'
  ? [{ name: 'meyda + Krumhansl-Schmuckler', page: 'meyda.html' }]
  : bpmCandidates;

async function waitForResult(page) {
  await page.waitForFunction(() => {
    const text = document.querySelector('#status')?.textContent ?? '';
    return text.startsWith('Completed in ') || text.startsWith('Error:');
  }, { timeout: 600_000 });
}

for (const candidate of candidates) {
  const browser = await chromium.launch({ executablePath: edgePath, headless: true });
  const memoryValues = [];
  const logs = [];
  let memoryBuffer = '';
  const psScript = `
$parent = ${process.pid};
$tracked = New-Object 'System.Collections.Generic.HashSet[int]';
$seenRoot = $false;
$attempts = 0;
while ($true) {
  try {
    $processes = @(Get-CimInstance Win32_Process);
    $roots = @($processes | Where-Object { $_.Name -eq 'msedge.exe' -and [int]$_.ParentProcessId -eq $parent });
    foreach ($root in $roots) { [void]$tracked.Add([int]$root.ProcessId); }
    if ($roots.Count -gt 0) { $seenRoot = $true; }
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
    $active = @($processes | Where-Object { $tracked.Contains([int]$_.ProcessId) }).Count;
    $attempts += 1;
    if ($seenRoot -and $active -eq 0) { break; }
    if (-not $seenRoot -and $attempts -ge 100) {
      Write-Output 'MEMORY_ERROR: Edge process was not found as a child of the measurement process';
      break;
    }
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

  try {
    const page = await browser.newPage();
    page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`));
    page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`));
    await page.goto(`http://127.0.0.1:5173/${candidate.page}`, { waitUntil: 'domcontentloaded' });
    await page.locator('#status').waitFor({ state: 'visible' });

    const readings = [];
    for (const sample of samples) {
      await page.locator('#duration').selectOption('30');
      await page.locator('#audio-file').setInputFiles(
        resolve(repoRoot, 'MP3', sample.file),
      );
      await waitForResult(page);
      const status = await page.locator('#status').textContent();
      const text = await page.locator('#result').textContent();
      readings.push({
        file: sample.file,
        expectedBpm: sample.bpm,
        expectedKey: sample.key,
        status,
        result: text ? JSON.parse(text) : null,
      });
      await page.locator('#audio-file').setInputFiles([]);
    }

    const memoryStart = memoryValues.length;
    await page.locator('#duration').selectOption('300');
    await page.locator('#audio-file').setInputFiles(
      resolve(repoRoot, 'MP3', samples[1].file),
    );
    await waitForResult(page);
    const memoryStatus = await page.locator('#status').textContent();
    const memoryResultText = await page.locator('#result').textContent();
    const memoryWindow = memoryValues.slice(memoryStart);

    console.log(JSON.stringify({
      candidate: candidate.name,
      readings,
      fiveMinuteRun: {
        file: samples[1].file,
        status: memoryStatus,
        result: memoryResultText ? JSON.parse(memoryResultText) : null,
        peakBrowserProcessTreeMB: memoryWindow.length
          ? Math.max(...memoryWindow) / (1024 * 1024)
          : null,
        memorySamples: memoryWindow.length,
      },
      logs,
    }, null, 2));
  } finally {
    await browser.close();
    await samplerExit;
  }
}
