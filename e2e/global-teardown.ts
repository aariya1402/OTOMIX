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
          process.kill(proc.pid, 'SIGTERM');
          await new Promise(r => setTimeout(r, 1000));
        }
      } catch (e) {
        log('Failed to kill ' + proc.name + ': ' + e);
      }
    }
  }

  // Also kill any remaining processes on our ports
  const ports = [8080, 5173, 8443, 4173];
  for (const port of ports) {
    try {
      const { execSync } = require('child_process');
      const output = execSync('netstat -ano | findstr :' + port, { encoding: 'utf-8', stdio: 'pipe' });
      const lines = output.trim().split('\n');
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        const pid = parts[parts.length - 1];
        if (pid && !isNaN(parseInt(pid))) {
          log('Killing process on port ' + port + ' (PID: ' + pid + ')');
          process.kill(parseInt(pid), 'SIGTERM');
        }
      }
    } catch {
      // No process on this port
    }
  }

  // Stop Docker containers
  try {
    log('Stopping Docker containers...');
    const { execSync } = require('child_process');
    execSync('docker stop otomix-postgres otomix-redis', { stdio: 'inherit' });
  } catch (e) {
    log('Docker stop failed: ' + e);
  }

  log('=== E2E Global Teardown Complete ===');
}

export default globalTeardown;
