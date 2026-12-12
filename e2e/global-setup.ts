import { spawn, ChildProcess } from 'child_process';
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { Socket } from 'net';
import { resolve } from 'path';

interface ProcessInfo {
  name: string;
  process: ChildProcess;
  port?: number;
}

const processes: ProcessInfo[] = [];
const ARTIFACTS_DIR = resolve(__dirname, '../.playwright-temp');
const LOG_FILE = resolve(ARTIFACTS_DIR, 'e2e-run.log');
const PROCESS_FILE = resolve(ARTIFACTS_DIR, 'e2e-processes.json');

function log(message: string) {
  const timestamp = new Date().toISOString();
  const line = '[' + timestamp + '] ' + message;
  console.log(line);
  writeFileSync(LOG_FILE, line + '\n', { flag: 'a' });
}

function isPortListening(port: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new Socket();
    const finish = (listening: boolean) => {
      socket.destroy();
      resolve(listening);
    };
    socket.setTimeout(1000);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, host);
  });
}

function waitForPort(port: number, host = '127.0.0.1', timeoutMs = 60000): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const check = () => {
      const net = require('net');
      const socket = new net.Socket();
      socket.setTimeout(1000);
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('timeout', () => {
        socket.destroy();
        if (Date.now() > deadline) {
          reject(new Error('Timeout waiting for port ' + port));
        } else {
          setTimeout(check, 500);
        }
      });
      socket.once('error', (err) => {
        socket.destroy();
        if (Date.now() > deadline) {
          reject(new Error('Timeout waiting for port ' + port + ': ' + err.message));
        } else {
          setTimeout(check, 500);
        }
      });
      socket.connect(port, host);
    };
    check();
  });
}

async function startProcess(name: string, command: string, args: string[], cwd: string, port?: number, env?: Record<string, string>): Promise<void> {
  if (port && await isPortListening(port)) {
    log(name + ' is already listening on port ' + port + '; reusing it');
    return;
  }

  log('Starting ' + name + '...');
  const proc = spawn(command, args, {
    cwd,
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FORCE_COLOR: '1', ...env },
  });

  proc.stdout?.on('data', (data) => {
    const msg = data.toString().trim();
    if (msg) log('[' + name + '] ' + msg);
  });
  proc.stderr?.on('data', (data) => {
    const msg = data.toString().trim();
    if (msg) log('[' + name + ' ERROR] ' + msg);
  });
  proc.on('exit', (code) => {
    log(name + ' exited with code ' + code);
  });

  processes.push({ name, process: proc, port });

  if (port) {
    await waitForPort(port);
    log(name + ' is ready on port ' + port);
  }

}

async function globalSetup() {
  mkdirSync(ARTIFACTS_DIR, { recursive: true });
  // Clear log file
  writeFileSync(LOG_FILE, '');
  log('=== E2E Global Setup Started ===');

  const projectRoot = resolve(__dirname, '..');

  // Set DATABASE_URL for migrations (use superuser for migrations)
  const adminDbUrl = 'postgresql://postgres:postgres@localhost:5434/otomix';
  // Use non-superuser for Gateway
  const appDbUrl = 'postgresql://otomix_app:otomix_app@localhost:5434/otomix';
  const redisUrl = 'redis://127.0.0.1:6379';
  const gatewayEnv = {
    DATABASE_URL: appDbUrl,
    REDIS_URL: redisUrl,
    GATEWAY_TENANT_ID: 'otomix',
    GATEWAY_JWKS_URL: 'https://127.0.0.1:8443/.well-known/jwks.json',
    NODE_EXTRA_CA_CERTS: resolve(projectRoot, '.p09-tmp/jwks-assets/tls-cert.pem'),
    PORT: '8080',
  };

  // 1. Start Docker containers
  log('Starting Docker containers...');
  const dockerStart = spawn('docker', ['start', 'otomix-postgres', 'otomix-redis'], {
    cwd: projectRoot,
    shell: true,
  });
  await new Promise<void>((resolve, reject) => {
    dockerStart.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error('Docker start failed with code ' + code));
    });
  });
  log('Docker containers started, waiting for readiness...');
  await new Promise(r => setTimeout(r, 5000));

  // 2. Run migrations and seeds (use admin DB URL)
  log('Running database migrations...');
  const migrate = spawn('pnpm', ['--filter', '@otomix/db', 'migrate'], {
    cwd: projectRoot,
    shell: true,
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: adminDbUrl },
  });
  await new Promise<void>((resolve, reject) => {
    migrate.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error('Migration failed with code ' + code));
    });
  });

  log('Seeding database...');
  const seed = spawn('pnpm', ['--filter', '@otomix/db', 'seed'], {
    cwd: projectRoot,
    shell: true,
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: adminDbUrl },
  });
  await new Promise<void>((resolve, reject) => {
    seed.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error('Seed failed with code ' + code));
    });
  });

  // 3. Start JWKS server
  await startProcess(
    'JWKS',
    'node',
    ['.p09-tmp/jwks-https-server.mjs'],
    projectRoot,
    8443
  );

  const uiAlreadyRunning = await isPortListening(5173);
  if (!uiAlreadyRunning) {
    // 4. Generate dev token
    log('Generating dev token...');
    const tokenGen = spawn('node', ['scripts/generate-dev-token.mjs'], {
      cwd: resolve(projectRoot, 'packages/ui'),
      shell: true,
      stdio: 'inherit',
    });
    await new Promise<void>((resolve, reject) => {
      tokenGen.on('exit', (code) => {
        if (code === 0) resolve();
        else reject(new Error('Token generation failed with code ' + code));
      });
    });
  }

  // 5. Start Gateway
  await startProcess(
    'Gateway',
    'pnpm',
    ['--filter', '@otomix/gateway', 'dev'],
    projectRoot,
    8080,
    gatewayEnv
  );

  // 6. Start UI only when another process is not already serving it
  if (uiAlreadyRunning) {
    log('UI is already listening on port 5173; reusing it');
  } else {
    log('Starting UI...');
    const uiProc = spawn('pnpm', ['--filter', '@otomix/ui', 'dev'], {
      cwd: projectRoot,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '1' },
    });

    uiProc.stdout?.on('data', (data) => {
      const msg = data.toString().trim();
      if (msg) log('[UI] ' + msg);
    });
    uiProc.stderr?.on('data', (data) => {
      const msg = data.toString().trim();
      if (msg) log('[UI ERROR] ' + msg);
    });
    uiProc.on('exit', (code) => {
      log('UI exited with code ' + code);
    });

    processes.push({ name: 'UI', process: uiProc, port: 5173 });

    await new Promise(r => setTimeout(r, 15000));
    log('UI should be ready on port 5173');
  }

  // Store process info for teardown
  writeFileSync(
    PROCESS_FILE,
    JSON.stringify(processes.map(p => ({ name: p.name, pid: p.process.pid, port: p.port })))
  );

  log('=== E2E Global Setup Complete ===');
}

export default globalSetup;
