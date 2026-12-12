import { spawnSync } from 'child_process';
import { readFileSync, existsSync, writeFileSync } from 'fs';
import { resolve } from 'path';

const ARTIFACTS_DIR = resolve(__dirname, '../.playwright-temp');
const LOG_FILE = resolve(ARTIFACTS_DIR, 'e2e-run.log');
const PROCESS_FILE = resolve(ARTIFACTS_DIR, 'e2e-processes.json');

function log(message: string) {
  const timestamp = new Date().toISOString();
  const line = '[' + timestamp + '] ' + message;
  console.log(line);
  writeFileSync(LOG_FILE, line + '\n', { flag: 'a' });
}

async function globalTeardown() {
  log('=== E2E Global Teardown Started ===');

  if (existsSync(PROCESS_FILE)) {
    const processes = JSON.parse(readFileSync(PROCESS_FILE, 'utf-8'));
    for (const proc of processes) {
      try {
        if (proc.pid) {
          log('Killing ' + proc.name + ' (PID: ' + proc.pid + ')...');
          try {
            process.kill(proc.pid, 'SIGTERM');
          } catch {}
          await new Promise(r => setTimeout(r, 1000));
        }
      } catch (e) {
        log('Failed to kill ' + proc.name + ': ' + e);
      }
    }
  }

  log('Removing E2E fixture tracks from PostgreSQL...');
  const cleanup = spawnSync(
    'docker',
    [
      'exec',
      'otomix-postgres',
      'psql',
      '-X',
      '-U',
      'postgres',
      '-d',
      'otomix',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      "BEGIN; DELETE FROM public.features WHERE title = '5s-48khz-stereo.flac'; DELETE FROM public.tracks WHERE title = '5s-48khz-stereo.flac'; COMMIT;",
    ],
    { encoding: 'utf8' }
  );
  if (cleanup.error) throw cleanup.error;
  if (cleanup.status !== 0) {
    throw new Error(`PostgreSQL fixture cleanup failed: ${cleanup.stderr || `exit code ${cleanup.status}`}`);
  }
  log(cleanup.stdout.trim());

  log('=== E2E Global Teardown Complete ===');
}

export default globalTeardown;
