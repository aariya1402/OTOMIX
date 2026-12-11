export const DEFAULT_BPM_TOLERANCE = 0.10;

export interface UserFacingConfig {
  entryBeat: number;
  exitBeat: number;
  bpmTolerance: number;
  targetEnergy: number;
  profileId: string;
}

export interface EqBandConfig {
  frequency: number;
  gainDb: number;
  q: number;
}

export interface EqProfile {
  low: EqBandConfig;
  mid: EqBandConfig;
  high: EqBandConfig;
}

export interface CompressorBandConfig {
  frequency: number; // Hz crossover point
}

export interface CompressorProfile {
  thresholdDb: number;
  ratio: number;
  attackBeats: number;
  releaseBeats: number;
  kneeDb: number;
  makeupGainDb: number;
  lowCrossover: CompressorBandConfig;
  highCrossover: CompressorBandConfig;
}

export type BpmCurveType = 'linear' | 'exponential' | 'cosine';
export type ChopGrid = '1/8' | '1/16' | '1/32';

export interface ChopPatternConfig {
  enabled: boolean;
  grid: ChopGrid;
  windowBeats: number;
  density: 2 | 3 | 4;
  applyTo: 'both';
}

export interface TransitionProfile {
  id: string;
  name: string;
  windowBars: number;
  bpmCurve: BpmCurveType;
  eqProfile: EqProfile;
  compressor: CompressorProfile;
  effects: string[];
}

export interface AdminTuningConfig {
  enableLiveEffects: boolean;
  chopGrid: ChopGrid;
  chopPattern?: ChopPatternConfig;
  crossfadeBeats: number;
  rateMin: number;
  rateMax: number;
  swingThreshold: number;
}

export interface DspEngineConfig {
  adminConfig: AdminTuningConfig;
  userConfig: UserFacingConfig;
  transitionProfile: TransitionProfile;
}
