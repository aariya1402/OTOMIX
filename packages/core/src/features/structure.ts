// OTOMIX §4.9 · Owner decision D6 (2026-11-12)
import { BEATS_PER_BAR } from '../constants/grid.js';

export type StructureKind =
  | 'intro'
  | 'outro'
  | 'verse'
  | 'chorus'
  | 'drop'
  | 'break'
  | 'bridge'
  | 'buildup';

export interface StructureAudioInput {
  readonly pcm: Float32Array;
  readonly sampleRate: number;
  readonly bpm: number;
  readonly beatOffsetSeconds?: number;
}

export interface StructureSection {
  /** Inclusive start beat (1-based, like all OTOMIX beat indices). */
  readonly startBeat: number;
  /** Exclusive end beat. */
  readonly endBeat: number;
  readonly confidence: number;
}

export interface TrackStructure {
  readonly intro: readonly StructureSection[];
  readonly outro: readonly StructureSection[];
  readonly verse: readonly StructureSection[];
  readonly chorus: readonly StructureSection[];
  readonly drop: readonly StructureSection[];
  readonly break: readonly StructureSection[];
  readonly bridge: readonly StructureSection[];
  readonly buildup: readonly StructureSection[];
  readonly confidence: Readonly<Record<StructureKind, number>>;
}

const MAD_NORMAL_SCALE = 1.4826;
const NOISE_REJECTION_SIGMAS = 5;
const CHANGE_POINT_SIGMAS = 3;
const LOW_ENERGY_SIGMAS = 2;
const MIN_SECTION_CONFIDENCE = 0.6;
const BOUNDARY_WINDOW_BARS = 2;
const SECTION_PHRASE_BARS = 4;
const MIN_LOW_ENERGY_BARS = 2;
const EMPTY_SECTION_ARRAY: readonly StructureSection[] = Object.freeze([]);
const EMPTY_CONFIDENCE: Readonly<Record<StructureKind, number>> = Object.freeze({
  intro: 0,
  outro: 0,
  verse: 0,
  chorus: 0,
  drop: 0,
  break: 0,
  bridge: 0,
  buildup: 0,
});

function emptyStructure(): TrackStructure {
  return {
    intro: EMPTY_SECTION_ARRAY,
    outro: EMPTY_SECTION_ARRAY,
    verse: EMPTY_SECTION_ARRAY,
    chorus: EMPTY_SECTION_ARRAY,
    drop: EMPTY_SECTION_ARRAY,
    break: EMPTY_SECTION_ARRAY,
    bridge: EMPTY_SECTION_ARRAY,
    buildup: EMPTY_SECTION_ARRAY,
    confidence: EMPTY_CONFIDENCE,
  };
}

function median(values: Float64Array): number {
  const sorted = values.slice();
  sorted.sort();
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : sorted[middle] ?? 0;
}

function medianAbsoluteDeviation(values: Float64Array, center: number): number {
  const deviations = new Float64Array(values.length);
  for (let index = 0; index < values.length; index++) {
    deviations[index] = Math.abs(values[index]! - center);
  }
  return median(deviations);
}

function sectionConfidence(effect: number, threshold: number): number {
  if (!(effect > threshold)) return 0;
  return Math.min(1, effect / (effect + threshold));
}

export function detectStructure(audio: StructureAudioInput): TrackStructure {
  if (!(audio?.pcm instanceof Float32Array) || audio.pcm.length === 0) {
    throw new TypeError('Structure input must contain non-empty Float32 PCM');
  }
  if (!Number.isSafeInteger(audio.sampleRate) || audio.sampleRate <= 0) {
    throw new RangeError('sampleRate must be a positive integer');
  }
  if (!Number.isFinite(audio.bpm) || audio.bpm <= 0) {
    throw new RangeError('bpm must be finite and positive');
  }
  const beatOffsetSeconds = audio.beatOffsetSeconds ?? 0;
  if (!Number.isFinite(beatOffsetSeconds) || beatOffsetSeconds < 0) {
    throw new RangeError('beatOffsetSeconds must be finite and non-negative');
  }

  const pcm = audio.pcm;
  const samplesPerBeat = (audio.sampleRate * 60) / audio.bpm;
  const samplesPerBar = samplesPerBeat * BEATS_PER_BAR;
  if (!Number.isFinite(samplesPerBar) || samplesPerBar < 1) {
    throw new RangeError('BPM and sampleRate do not produce a valid bar length');
  }
  for (let index = 0; index < pcm.length; index++) {
    if (!Number.isFinite(pcm[index]!)) throw new RangeError(`PCM sample ${index} is not finite`);
  }
  const offsetSamples = Math.round(beatOffsetSeconds * audio.sampleRate);
  if (offsetSamples >= pcm.length) throw new RangeError('beatOffsetSeconds falls outside the PCM buffer');
  const barCount = Math.floor((pcm.length - offsetSamples) / samplesPerBar);
  if (barCount < 2) return emptyStructure();

  const energyByBar = new Float64Array(barCount);
  const onsetByBar = new Float64Array(barCount);
  let totalSquares = 0;

  for (let bar = 0; bar < barCount; bar++) {
    const start = Math.floor(offsetSamples + bar * samplesPerBar);
    const end = Math.min(pcm.length, Math.floor(offsetSamples + (bar + 1) * samplesPerBar));
    let squares = 0;
    let onsetFlux = 0;
    let previousMagnitude = start > 0 ? Math.abs(pcm[start - 1]!) : 0;

    for (let index = start; index < end; index++) {
      const sample = pcm[index]!;
      squares += sample * sample;
      const magnitude = Math.abs(sample);
      if (magnitude > previousMagnitude) onsetFlux += magnitude - previousMagnitude;
      previousMagnitude = magnitude;
    }

    const sampleCount = end - start;
    energyByBar[bar] = sampleCount > 0 ? Math.sqrt(squares / sampleCount) : 0;
    onsetByBar[bar] = sampleCount > 0 ? onsetFlux / sampleCount : 0;
    totalSquares += squares;
  }

  if (totalSquares === 0) return emptyStructure();

  const medianEnergy = median(energyByBar);
  const medianOnset = median(onsetByBar);
  if (medianEnergy === 0) return emptyStructure();

  const energyMad = medianAbsoluteDeviation(energyByBar, medianEnergy);
  const onsetMad = medianAbsoluteDeviation(onsetByBar, medianOnset);
  const samplesPerBarForNoise = Math.max(1, samplesPerBar);
  const statisticalNoiseFloor = NOISE_REJECTION_SIGMAS / Math.sqrt(samplesPerBarForNoise);
  const energyVariation = (MAD_NORMAL_SCALE * energyMad) / medianEnergy;
  const onsetVariation = medianOnset > 0 ? (MAD_NORMAL_SCALE * onsetMad) / medianOnset : 0;
  if (energyVariation <= statisticalNoiseFloor && onsetVariation <= statisticalNoiseFloor) {
    return emptyStructure();
  }

  const sections: Record<StructureKind, StructureSection[]> = {
    intro: [],
    outro: [],
    verse: [],
    chorus: [],
    drop: [],
    break: [],
    bridge: [],
    buildup: [],
  };
  const confidence: Record<StructureKind, number> = {
    intro: 0,
    outro: 0,
    verse: 0,
    chorus: 0,
    drop: 0,
    break: 0,
    bridge: 0,
    buildup: 0,
  };
  const addSection = (kind: StructureKind, startBar: number, endBar: number, score: number): void => {
    if (!Number.isFinite(score) || endBar <= startBar || score < MIN_SECTION_CONFIDENCE) return;
    const sectionConfidenceValue = Math.min(1, score);
    sections[kind].push({
      startBeat: startBar * BEATS_PER_BAR + 1,
      endBeat: endBar * BEATS_PER_BAR + 1,
      confidence: sectionConfidenceValue,
    });
    confidence[kind] = Math.max(confidence[kind], sectionConfidenceValue);
  };

  const energyThreshold = Math.max(
    CHANGE_POINT_SIGMAS * energyMad,
    medianEnergy * statisticalNoiseFloor * NOISE_REJECTION_SIGMAS,
  );
  const lowEnergyThreshold = medianEnergy - Math.max(
    LOW_ENERGY_SIGMAS * energyMad,
    medianEnergy * statisticalNoiseFloor * NOISE_REJECTION_SIGMAS,
  );
  const lowRuns: Array<{ start: number; end: number; meanEnergy: number }> = [];
  let lowRunStart = -1;
  let lowRunEnergy = 0;

  for (let bar = 0; bar <= barCount; bar++) {
    const isLow = bar < barCount && energyByBar[bar]! < lowEnergyThreshold;
    if (isLow) {
      if (lowRunStart < 0) {
        lowRunStart = bar;
        lowRunEnergy = 0;
      }
      lowRunEnergy += energyByBar[bar]!;
      continue;
    }
    if (lowRunStart < 0) continue;

    const lowRunEnd = bar;
    const lowRunLength = lowRunEnd - lowRunStart;
    const meanLowEnergy = lowRunEnergy / lowRunLength;
    const contrast = (medianEnergy - meanLowEnergy) / medianEnergy;
    const runConfidence = sectionConfidence(
      contrast,
      statisticalNoiseFloor * NOISE_REJECTION_SIGMAS,
    );
    if (lowRunLength >= MIN_LOW_ENERGY_BARS && runConfidence >= MIN_SECTION_CONFIDENCE) {
      const kind: StructureKind = lowRunStart === 0
        ? 'intro'
        : lowRunEnd === barCount
          ? 'outro'
          : 'break';
      addSection(kind, lowRunStart, lowRunEnd, runConfidence);
      lowRuns.push({
        start: lowRunStart,
        end: lowRunEnd,
        meanEnergy: meanLowEnergy,
      });
    }
    lowRunStart = -1;
  }

  let lastDropEnd = -1;
  for (let boundary = 2; boundary < barCount - 2; boundary++) {
    const beforeEnergy = (
      energyByBar[boundary - BOUNDARY_WINDOW_BARS]!
      + energyByBar[boundary - 1]!
    ) / BOUNDARY_WINDOW_BARS;
    const afterEnergy = (
      energyByBar[boundary]!
      + energyByBar[boundary + 1]!
    ) / BOUNDARY_WINDOW_BARS;
    const energyRise = afterEnergy - beforeEnergy;
    if (energyRise <= energyThreshold || boundary < lastDropEnd) continue;

    const onsetThreshold = Math.max(
      CHANGE_POINT_SIGMAS * onsetMad,
      medianOnset * statisticalNoiseFloor * NOISE_REJECTION_SIGMAS,
    );
    const beforeOnset = (
      onsetByBar[boundary - BOUNDARY_WINDOW_BARS]!
      + onsetByBar[boundary - 1]!
    ) / BOUNDARY_WINDOW_BARS;
    const afterOnset = (
      onsetByBar[boundary]!
      + onsetByBar[boundary + 1]!
    ) / BOUNDARY_WINDOW_BARS;
    const onsetRise = Math.max(0, afterOnset - beforeOnset);
    const onsetEvidence = onsetThreshold > 0 ? onsetRise / onsetThreshold : 0;
    const evidence = Math.max(energyRise / energyThreshold, onsetEvidence);
    const dropConfidence = evidence / (evidence + 1);
    if (dropConfidence < MIN_SECTION_CONFIDENCE) continue;

    const dropEnd = Math.min(barCount, boundary + SECTION_PHRASE_BARS);
    addSection('drop', boundary, dropEnd, dropConfidence);
    lastDropEnd = dropEnd;

    const buildupStart = Math.max(0, boundary - SECTION_PHRASE_BARS);
    const buildupRise = energyByBar[boundary - 1]! - energyByBar[buildupStart]!;
    if (buildupRise > energyThreshold) {
      addSection('buildup', buildupStart, boundary, sectionConfidence(buildupRise, energyThreshold));
    }
  }

  for (let index = 0; index < lowRuns.length; index++) {
    const run = lowRuns[index]!;
    if (run.start === 0 || run.end === barCount) continue;
    const afterEnd = Math.min(barCount, run.end + BOUNDARY_WINDOW_BARS);
    let afterEnergy = 0;
    for (let bar = run.end; bar < afterEnd; bar++) afterEnergy += energyByBar[bar]!;
    if (afterEnd === run.end) continue;
    afterEnergy /= afterEnd - run.end;
    const rise = afterEnergy - run.meanEnergy;
    if (rise > energyThreshold) {
      const end = index + 1 < lowRuns.length ? lowRuns[index + 1]!.start : barCount;
      addSection('drop', run.end, Math.max(run.end + 1, end), sectionConfidence(rise, energyThreshold));
    }
  }

  let hasSections = false;
  for (const kind of Object.keys(sections) as StructureKind[]) {
    if (sections[kind].length > 0) hasSections = true;
  }
  if (!hasSections) return emptyStructure();

  // Verse, chorus, and bridge require recurrence evidence not provided by local energy/onset changes.
  return {
    intro: sections.intro,
    outro: sections.outro,
    verse: sections.verse,
    chorus: sections.chorus,
    drop: sections.drop,
    break: sections.break,
    bridge: sections.bridge,
    buildup: sections.buildup,
    confidence,
  };
}
