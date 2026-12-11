import { readFileSync, existsSync, writeFileSync } from 'fs';
import { resolve } from 'path';

const LOG_FILE = resolve(__dirname, '../e2e-run.log');

function log(message: string) {
  const timestamp = new Date().toISOString();
  const line = '[' + timestamp + '] ' + message;
  console.log(line);
  writeFileSync(LOG_FILE, line + '\n', { flag: 'a' });
}

async function globalTeardown() {
  log('=== E2E Global Teardown Started ===');

  const processFile = resolve(__dirname, '../e2e-processes.json');
  if (existsSync(processFile)) {
    const processes = JSON.parse(readFileSync(processFile, 'utf-8'));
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

  log('=== E2E Global Teardown Complete ===');
}

export default globalTeardown;
