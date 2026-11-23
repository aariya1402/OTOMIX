// @rt-safe
import { DENORMAL_THRESHOLD } from './denormal.js';
import { isCrossfadeValid } from '../chop/crossfade-bound.js';
import type { AdminTuningConfig } from '../config/transition-config.js';
import type { TransitionPlan } from '../transition/types.js';

/**
 * Beat-scheduled equal-power crossfade with alternating chop cells.
 * The schedule is built when a transition plan loads, never in process().
 */
export class OtomixWorkletProcessor {
  private readonly adminConfig: AdminTuningConfig;
  private gainSchedule = new Float32Array(0);
  private transitionStartSample = 0;
  private transitionSampleCount = 0;
  private denormalFlushActive = false;

  constructor(adminConfig: AdminTuningConfig) {
    this.adminConfig = adminConfig;
  }

  public loadTransitionPlan(plan: TransitionPlan, sampleRate: number): void {
    const chopGrid = this.adminConfig.chopGrid;
    if (chopGrid !== 8 && chopGrid !== 16 && chopGrid !== 32) {
      throw new RangeError('chopGrid must be 8, 16, or 32');
    }
    if (!isCrossfadeValid(this.adminConfig.crossfadeBeats, chopGrid) || this.adminConfig.crossfadeBeats <= 0) {
      throw new RangeError('crossfadeBeats is invalid for the configured chopGrid');
    }
    if (!Number.isSafeInteger(sampleRate) || sampleRate <= 0) {
      throw new RangeError('sampleRate must be a positive integer');
    }
    if (
      !Number.isFinite(plan.mappedBpm) || plan.mappedBpm <= 0
      || !Number.isFinite(plan.windowBeats) || plan.windowBeats <= 0
      || !Number.isFinite(plan.alignToSeconds)
    ) {
      throw new RangeError('Transition plan contains invalid schedule values');
    }

    const samplesPerBeat = (sampleRate * 60) / plan.mappedBpm;
    const sampleCount = Math.ceil(plan.windowBeats * samplesPerBeat);
    const scheduleLength = sampleCount * 2;
    const transitionStartSample = Math.round(plan.alignToSeconds * sampleRate);
    if (!Number.isSafeInteger(sampleCount) || sampleCount <= 0 || !Number.isSafeInteger(scheduleLength)) {
      throw new RangeError('Transition schedule is too large');
    }
    if (!Number.isSafeInteger(transitionStartSample)) {
      throw new RangeError('Transition start sample is invalid');
    }

    const schedule = new Float32Array(scheduleLength);
    const chopFadeFraction = this.adminConfig.crossfadeBeats * chopGrid;
    const progressDenominator = sampleCount > 1 ? sampleCount - 1 : 1;
    for (let sample = 0; sample < sampleCount; sample++) {
      const progress = sample / progressDenominator;
      const beatPosition = sample / samplesPerBeat;
      const gridPosition = beatPosition * chopGrid;
      const gridCell = Math.floor(gridPosition);
      const cellPhase = gridPosition - gridCell;
      let chopMix = gridCell % 2 === 0 ? 0 : 1;
      if (cellPhase > 1 - chopFadeFraction) {
        const cellFade = (cellPhase - (1 - chopFadeFraction)) / chopFadeFraction;
        chopMix = gridCell % 2 === 0 ? cellFade : 1 - cellFade;
      }

      const chopStrength = 2 * Math.min(progress, 1 - progress);
      const mix = progress + (chopMix - progress) * chopStrength;
      const scheduleOffset = sample * 2;
      schedule[scheduleOffset] = Math.cos((Math.PI * mix) / 2);
      schedule[scheduleOffset + 1] = Math.sin((Math.PI * mix) / 2);
    }

    this.gainSchedule = schedule;
    this.transitionStartSample = transitionStartSample;
    this.transitionSampleCount = sampleCount;
    this.denormalFlushActive = true;
  }

  public process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    samplePosition: number,
  ): boolean {
    const output = outputs[0] && outputs[0][0];
    if (!output) return true;

    const outgoing = inputs[0] && inputs[0][0];
    const incoming = inputs[1] && inputs[1][0];
    const schedule = this.gainSchedule;
    const scheduleCount = this.transitionSampleCount;
    const scheduleStart = this.transitionStartSample;
    const flushDenormals = this.denormalFlushActive
      && samplePosition <= scheduleStart + scheduleCount
      && samplePosition + output.length >= scheduleStart;

    for (let sample = 0; sample < output.length; sample++) {
      const scheduleIndex = samplePosition + sample - scheduleStart;
      let value: number;
      if (scheduleIndex >= 0 && scheduleIndex < scheduleCount) {
        const scheduleOffset = scheduleIndex * 2;
        const outgoingSample = outgoing && sample < outgoing.length ? outgoing[sample] : 0;
        const incomingSample = incoming && sample < incoming.length ? incoming[sample] : 0;
        value = outgoingSample * schedule[scheduleOffset] + incomingSample * schedule[scheduleOffset + 1];
      } else {
        value = outgoing && sample < outgoing.length ? outgoing[sample] : 0;
      }
      if (flushDenormals && Math.abs(value) < DENORMAL_THRESHOLD) value = 0;
      output[sample] = value;
    }

    return true;
  }
}