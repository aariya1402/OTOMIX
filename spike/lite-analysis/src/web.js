import { guess } from 'web-audio-beat-detector';
import { attachAnalyzer } from './ui.js';

attachAnalyzer(async (audioBuffer) => {
  const reading = await guess(audioBuffer, { minTempo: 90, maxTempo: 180 });
  return {
    bpm: reading.bpm,
    tempo: reading.tempo,
    offset: reading.offset,
  };
});
