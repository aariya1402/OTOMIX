import { readdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));

async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(path));
    else files.push(path);
  }

  return files;
}

const candidates = process.argv.slice(2);
for (const candidate of (candidates.length ? candidates : ['web', 'realtime'])) {
  const outDir = resolve(root, 'dist', candidate);
  await build({
    configFile: false,
    root,
    base: './',
    build: {
      outDir,
      emptyOutDir: true,
      rollupOptions: {
        input: resolve(root, `${candidate}.html`),
      },
    },
  });

  const files = await listFiles(outDir);
  const sizes = await Promise.all(files.map(async (path) => ({
    path: path.slice(outDir.length + 1),
    bytes: (await stat(path)).size,
  })));
  const jsBytes = sizes
    .filter(({ path }) => path.endsWith('.js'))
    .reduce((total, file) => total + file.bytes, 0);
  const totalBytes = sizes.reduce((total, file) => total + file.bytes, 0);

  console.log(JSON.stringify({ candidate, jsBytes, totalBytes, files: sizes }, null, 2));
}
