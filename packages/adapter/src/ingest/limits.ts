// OTOMIX Â§5.2 Â· Mother Â§1 Â· GAP-014
// Local (on-device) size/duration guard. Uses Blob.size synchronously and the
// declared duration from <audio> metadata (or a caller-supplied number).
// GAP-014: local implementation is independent of the cloud wrapper.

import { checkLimits, mergeLimits, DEFAULT_LIMITS } from '@otomix/core';
import type { LimitsConfig } from '@otomix/core';

// Stricter limits for browser processing to prevent OOM crashes
const LOCAL_LIMITS: LimitsConfig = {
  maxBytes: 30 * 1024 * 1024, // 30 MB
  maxDurationSec: 10 * 60, // 10 minutes
};

export type WarnSink = (record: {
  event: string;
  outcome: string;
  durationMs: number;
  reason: 'SIZE' | 'DURATION';
  limit: number;
  actual: number;
}) => void;

export interface LocalLimitResult {
  ok: boolean;
  reason?: 'SIZE' | 'DURATION';
  limit?: number;
  actual?: number;
}

export function checkLimitsForLocal(
  blob: Blob,
  durationSec: number,
  config?: Partial<LimitsConfig>,
  warn?: WarnSink
): LocalLimitResult {
  // Merge user config with LOCAL_LIMITS (not DEFAULT_LIMITS)
  const merged = mergeLimits({ ...LOCAL_LIMITS, ...config });
  const r = checkLimits(blob.size, durationSec, merged);
  if (!r.ok) {
    const record = {
      event: 'ingest.limit_exceeded',
      outcome: 'failure',
      durationMs: 0,
      reason: r.reason,
      limit: r.limit,
      actual: r.actual,
    };
    if (warn) {
      warn(record);
    } else if (typeof console !== 'undefined' && console.warn) {
      console.warn(record);
    }
    return { ok: false, reason: r.reason, limit: r.limit, actual: r.actual };
  }
  return { ok: true };
}

export { LOCAL_LIMITS };
