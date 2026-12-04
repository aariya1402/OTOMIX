import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const defaultConfig = JSON.parse(
  readFileSync(join(__dirname, 'analysis-config.json'), 'utf-8')
);

export interface EnergyConfig {
  weights: Record<string, number>;
  maxValues: Record<string, number>;
  stars: { bands: Array<{ min: number; stars: number }> };
}

export interface MixabilityConfig {
  weights: Record<string, number>;
  kickDriftToleranceBeats: number;
}

export interface CompatibilityConfig {
  weights: Record<string, number>;
}

export interface TempoConfig {
  k: number;
  maxIterations: number;
  epsilon: number;
  peakStrengthThreshold: number;
  peakToleranceBpm: number;
  bpmDynamicThresholdBpm?: number;
}

export interface AnalysisConfig {
  timeouts: {
    extractionAlertMs: number;
  };
  normalization: {
    forceMono: boolean;
    targetSampleRate: number;
  };
  energy: EnergyConfig;
  mixability: MixabilityConfig;
  camelot: {
    strictMode: boolean;
  };
  grid: {
    lockToleranceBeats: number;
  };
  compatibility: CompatibilityConfig;
  tempo: TempoConfig;
  transition: {
    defaultWindowBars: number;
  };
}

/**
 * Returns the active AnalysisConfig.
 * In a future phase (P06), this will fetch from the Admin Dashboard API.
 * For now, it returns the default JSON config.
 */
export function getAnalysisConfig(): AnalysisConfig {
  return defaultConfig as AnalysisConfig;
}
