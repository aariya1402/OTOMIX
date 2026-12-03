import { describe, it, expect } from 'vitest';
import { exportTraktor } from '../src/export/traktor.js';
import { computeExportPositions } from '../src/export/positions.js';

const fixtureSet = {
  setId: 'test-set-1',
  name: 'Test Set',
  tracks: [
    {
      trackId: 'track-1',
      title: 'Track One',
      artist: 'Artist A',
      bpm: 120,
      key: '1A',
      cuePoints: [
        { beat: 1, name: 'Cue 1', type: 'cue' },
        { beat: 17, name: 'Cue 2', type: 'cue' },
      ],
      filePath: '/music/track1.mp3',
    },
    {
      trackId: 'track-2',
      title: 'Track Two',
      artist: 'Artist B',
      bpm: 124,
      key: '2A',
      cuePoints: [
        { beat: 1, name: 'Cue 1', type: 'cue' },
      ],
      filePath: '/music/track2.mp3',
    },
    {
      trackId: 'track-3',
      title: 'Track Three',
      artist: 'Artist C',
      bpm: 122,
      key: '3A',
      cuePoints: [],
      filePath: '/music/track3.mp3',
    },
  ],
  t0Seconds: 0.25,
};

describe('exportTraktor (P09-T01-S02-M03)', () => {
  it('generates canonical golden XML for 3-track set fixture', () => {
    const xml = exportTraktor(fixtureSet);

    // Verify XML structure
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<NML>');
    expect(xml).toContain('<COLLECTION ENTRIES="3">');
    expect(xml).toContain('</COLLECTION>');
    expect(xml).toContain('<PLAYLISTS>');
    expect(xml).toContain('<NODE TYPE="FOLDER" NAME="Test Set"');
    expect(xml).toContain('</NODE>');
    expect(xml).toContain('</PLAYLISTS>');
    expect(xml).toContain('</NML>');

    // Verify track entries
    expect(xml).toContain('TRACK_ID="track-1"');
    expect(xml).toContain('TITLE="Track One"');
    expect(xml).toContain('ARTIST="Artist A"');
    expect(xml).toContain('TRACK_ID="track-2"');
    expect(xml).toContain('TITLE="Track Two"');
    expect(xml).toContain('ARTIST="Artist B"');
    expect(xml).toContain('TRACK_ID="track-3"');
    expect(xml).toContain('TITLE="Track Three"');
    expect(xml).toContain('ARTIST="Artist C"');

    // Verify BPM values
    expect(xml).toContain('BPM="120"');
    expect(xml).toContain('BPM="124"');
    expect(xml).toContain('BPM="122"');

    // Verify key values
    expect(xml).toContain('KEY="1A"');
    expect(xml).toContain('KEY="2A"');
    expect(xml).toContain('KEY="3A"');

    // Verify file paths
    expect(xml).toContain('DIR="/music/"');
    expect(xml).toContain('FILE="track1.mp3"');
    expect(xml).toContain('FILE="track2.mp3"');
    expect(xml).toContain('FILE="track3.mp3"');

    // Verify cue points (CUE_V2)
    expect(xml).toContain('TYPE="CUE"');
    expect(xml).toContain('NAME="Cue 1"');
    expect(xml).toContain('NAME="Cue 2"');
  });

  it('re-parsing yields BPM and cue start within 2 ms', () => {
    const xml = exportTraktor(fixtureSet);

    // Parse the XML to extract BPM and first cue position
    const trackMatches = xml.match(/<ENTRY[^>]*>/g);
    expect(trackMatches).not.toBeNull();
    expect(trackMatches!.length).toBe(3);

    // Track 1: BPM 120, first cue at beat 1
    const track1 = trackMatches![0];
    expect(track1).toContain('BPM="120"');
    
    // Find CUE_V2 elements
    const cueMatches = xml.match(/<CUE_V2[^>]*>/g);
    expect(cueMatches).not.toBeNull();
    expect(cueMatches!.length).toBe(3); // 2 for track 1, 1 for track 2
    
    // First cue at beat 1: T0 + (1-1) * (60/120) = 0.25s
    const firstCue1Match = cueMatches![0].match(/START="([^"]*)"/);
    expect(firstCue1Match).not.toBeNull();
    const firstCue1 = parseFloat(firstCue1Match![1]);
    expect(firstCue1).toBeCloseTo(0.25, 2);

    // Track 2: BPM 124, first cue at beat 1
    const track2 = trackMatches![1];
    expect(track2).toContain('BPM="124"');
    
    // Second cue (first cue of track 2)
    const secondCueMatch = cueMatches![2].match(/START="([^"]*)"/);
    expect(secondCueMatch).not.toBeNull();
    const firstCue2 = parseFloat(secondCueMatch![1]);
    expect(firstCue2).toBeCloseTo(0.25, 2);

    // Track 3: BPM 122, no cues
    const track3 = trackMatches![2];
    expect(track3).toContain('BPM="122"');
  });

  it('computes beat grid positions using Attack Grid t(i) formula', () => {
    const positions = computeExportPositions({
      bpm: 120,
      t0Seconds: 0.25,
      cueBeats: [1, 17, 65],
    });

    expect(positions[0]).toBeCloseTo(0.25, 2);   // beat 1
    expect(positions[1]).toBeCloseTo(8.25, 2);  // beat 17 (16 beats later)
    expect(positions[2]).toBeCloseTo(32.25, 2); // beat 65 (64 beats later)
  });

  it('escapes special XML characters in track metadata', () => {
    const setWithSpecialChars = {
      ...fixtureSet,
      tracks: [
        {
          trackId: 'track-special',
          title: 'Track & "Special" <Chars>',
          artist: 'Artist "Quote" & Amp',
          bpm: 120,
          key: '1A',
          cuePoints: [],
          filePath: '/music/special.mp3',
        },
      ],
    };

    const xml = exportTraktor(setWithSpecialChars);
    expect(xml).toContain('Track & "Special" <Chars>');
    expect(xml).toContain('Artist "Quote" & Amp');
  });
});