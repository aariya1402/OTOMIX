// Placeholder export
export const adapter = { name: '@otomix/adapter' };

export { sniffForLocal } from './ingest/sniff.js';
export type { SniffResult, WarnSink } from './ingest/sniff.js';

export { checkLimitsForLocal } from './ingest/limits.js';

export { confineForLocal } from './ingest/confine.js';

export { extractTagsForLocal } from './ingest/tags.js';
export type { TagsResult } from './ingest/tags.js';

// Essentia analysis engine (P12-T01-S01-M01)
export { getEssentia, analyzeWithEssentia } from './essentia-engine.js';
export type { EssentiaRawOutput } from './essentia-engine.js';