import Meyda from 'meyda';
import { attachAnalyzer } from './ui.js';

const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const majorProfile = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const minorProfile = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const majorCamelot = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
const minorCamelot = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];
const frameSize = 4096;
const hopSize = 2048;

function correlation(values, profile) {
  const valueMean = values.reduce((total, value) => total + value, 0) / values.length;
  const profileMean = profile.reduce((total, value) => total + value, 0) / profile.length;
  let covariance = 0;
  let valueVariance = 0;
  let profileVariance = 0;

  for (let index = 0; index < values.length; index += 1) {
    const centeredValue = values[index] - valueMean;
    const centeredProfile = profile[index] - profileMean;
    covariance += centeredValue * centeredProfile;
    valueVariance += centeredValue ** 2;
    profileVariance += centeredProfile ** 2;
  }

  return covariance / Math.sqrt(valueVariance * profileVariance);
}

function detectKey(chroma) {
  let best = { correlation: Number.NEGATIVE_INFINITY };

  for (let tonic = 0; tonic < notes.length; tonic += 1) {
    for (const [scale, profile, wheel] of [
      ['major', majorProfile, majorCamelot],
      ['minor', minorProfile, minorCamelot],
    ]) {
      const rotatedProfile = notes.map((_, pitchClass) =>
        profile[(pitchClass - tonic + notes.length) % notes.length],
      );
      const score = correlation(chroma, rotatedProfile);

      if (score > best.correlation) {
        best = {
          key: notes[tonic],
          scale,
          camelotKey: `${wheel[tonic]}${scale === 'minor' ? 'A' : 'B'}`,
          correlation: score,
        };
      }
    }
  }

  return best;
}

function extractKey(audioBuffer) {
  Meyda.bufferSize = frameSize;
  Meyda.sampleRate = audioBuffer.sampleRate;
  Meyda.chromaBands = 12;
  Meyda.windowingFunction = 'hanning';

  const channels = Array.from(
    { length: audioBuffer.numberOfChannels },
    (_, channel) => audioBuffer.getChannelData(channel),
  );
  const frame = new Float32Array(frameSize);
  const chroma = new Array(12).fill(0);
  let frameCount = 0;

  for (let offset = 0; offset + frameSize <= audioBuffer.length; offset += hopSize) {
    for (let index = 0; index < frameSize; index += 1) {
      let sample = 0;
      for (const channel of channels) sample += channel[offset + index];
      frame[index] = sample / channels.length;
    }

    const frameChroma = Meyda.extract('chroma', frame);
    if (!Array.isArray(frameChroma)) throw new Error('Meyda did not return chroma features');
    for (let pitchClass = 0; pitchClass < chroma.length; pitchClass += 1) {
      chroma[pitchClass] += frameChroma[pitchClass];
    }
    frameCount += 1;
  }

  if (frameCount === 0) throw new Error('Audio excerpt is shorter than one chroma frame');
  return { ...detectKey(chroma), frames: frameCount };
}

attachAnalyzer(async (audioBuffer) => extractKey(audioBuffer));
