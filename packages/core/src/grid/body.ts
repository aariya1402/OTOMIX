// OTOMIX §3.2 · Mother §2.2
import { CascadedButterworth } from '../dsp/butterworth.js';
import {
  BODY_CUTOFF_HZ,
  BODY_FILTER_ORDER,
  BODY_RMS_WINDOW_SAMPLES,
  BODY_SEARCH_WINDOW_SAMPLES,
  BODY_GROUP_DELAY_SAMPLES,
  SAMPLE_RATE,
} from '../constants/grid.js';

const SR = SAMPLE_RATE;
const RMS_WINDOW_SAMPLES = BODY_RMS_WINDOW_SAMPLES;
const SEARCH_WINDOW_SAMPLES = BODY_SEARCH_WINDOW_SAMPLES;
const GROUP_DELAY_SAMPLES = BODY_GROUP_DELAY_SAMPLES;

export function extractBodyGrid(
  pcm: Float32Array,
  sampleRate: number,
  attackOnsetSample = 0
): number | null {
  if (sampleRate !== SR) throw new Error(`Only ${SR / 1000} kHz supported`);
  if (pcm.length < RMS_WINDOW_SAMPLES) return null;
  if (!Number.isFinite(attackOnsetSample)) return null;

  const bodyFilter = new CascadedButterworth(BODY_FILTER_ORDER, BODY_CUTOFF_HZ, SR);
  const rmsBuffer = new Float32Array(RMS_WINDOW_SAMPLES);
  let rmsWriteIdx = 0;
  let rmsSumSq = 0;
  let rmsFilled = false;

  const searchStart = Math.max(Math.floor(attackOnsetSample), RMS_WINDOW_SAMPLES - 1);
  if (searchStart >= pcm.length) return null;
  const searchEnd = Math.min(searchStart + SEARCH_WINDOW_SAMPLES, pcm.length);
  const contextStart = Math.max(0, searchStart - RMS_WINDOW_SAMPLES + 1);

  let peakIdx = searchStart;
  let peakVal = -Infinity;

  for (let i = contextStart; i < searchEnd; i++) {
    const filtered = bodyFilter.process(pcm[i]);
    const squared = filtered * filtered;

    if (rmsFilled) rmsSumSq -= rmsBuffer[rmsWriteIdx];
    rmsBuffer[rmsWriteIdx] = squared;
    rmsSumSq += squared;
    rmsWriteIdx++;
    if (rmsWriteIdx >= RMS_WINDOW_SAMPLES) {
      rmsWriteIdx = 0;
      rmsFilled = true;
    }

    if (rmsFilled && i >= searchStart && i < searchEnd) {
      const rms = Math.sqrt(rmsSumSq / RMS_WINDOW_SAMPLES);
      if (rms > peakVal) {
        peakVal = rms;
        peakIdx = i;
      }
    }
  }

  if (peakVal <= 0) return null;
  const correctedPeakIdx = Math.max(0, peakIdx - GROUP_DELAY_SAMPLES);
  return correctedPeakIdx;
}
