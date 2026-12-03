import { analyzeFullBuffer } from 'realtime-bpm-analyzer';
import { attachAnalyzer } from './ui.js';

attachAnalyzer(async (audioBuffer) => {
  const reading = await analyzeFullBuffer(audioBuffer);
  if (!reading) return null;

  return {
    bpm: reading.bpm,
    confidence: reading.confidence,
    candidates: reading.candidates,
  };
});
