// OTOMIX Item 6 · Analysis config fingerprint.
//
// packages/core/src/config/analysis-config.json carries no version field, so the version is a
// stable FNV-1a fingerprint of its canonical JSON. A persisted track analysed under another
// fingerprint is marked "re-analysis recommended" (never deleted, never re-analysed silently).
import { getAnalysisConfig } from '@otomix/core';

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function fingerprintAnalysisConfig(config: unknown): string {
  let hash = 0x811c9dc5;
  const text = canonicalJson(config);
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `cfg-${hash.toString(16).padStart(8, '0')}`;
}

export function currentAnalysisConfigVersion(): string {
  return fingerprintAnalysisConfig(getAnalysisConfig());
}
