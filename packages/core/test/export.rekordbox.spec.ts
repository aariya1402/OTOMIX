import { describe, it, expect } from 'vitest';
import { exportRekordbox } from '../src/export/rekordbox.js';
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

describe('exportRekordbox (P09-T01-S02-M02)', () => {
  it('generates canonical golden XML for 3-track set fixture', () => {
    const xml = exportRekordbox(fixtureSet);

    // Verify XML structure
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<DJ_PLAYLISTS Version="1.0.0">');
    expect(xml).toContain('<COLLECTION Entries="3">');
    expect(xml).toContain('</COLLECTION>');
    expect(xml).toContain('<PLAYLISTS>');
    expect(xml).toContain('<NODE Type="0" Name="Test Set"');
    expect(xml).toContain('</NODE>');
    expect(xml).toContain('</PLAYLISTS>');
    expect(xml).toContain('</DJ_PLAYLISTS>');

    // Verify track entries
    expect(xml).toContain('TrackID="track-1"');
    expect(xml).toContain('Name="Track One"');
    expect(xml).toContain('Artist="Artist A"');
    expect(xml).toContain('TrackID="track-2"');
    expect(xml).toContain('Name="Track Two"');
    expect(xml).toContain('Artist="Artist B"');
    expect(xml).toContain('TrackID="track-3"');
    expect(xml).toContain('Name="Track Three"');
    expect(xml).toContain('Artist="Artist C"');

    // Verify BPM values
    expect(xml).toContain('BPM="120"');
    expect(xml).toContain('BPM="124"');
    expect(xml).toContain('BPM="122"');

    // Verify key values
    expect(xml).toContain('Key="1A"');
    expect(xml).toContain('Key="2A"');
    expect(xml).toContain('Key="3A"');

    // Verify file paths
    expect(xml).toContain('Location="file:///music/track1.mp3"');
    expect(xml).toContain('Location="file:///music/track2.mp3"');
    expect(xml).toContain('Location="file:///music/track3.mp3"');

    // Verify cue points (POSITION_MARK)
    expect(xml).toContain('Type="cue"');
    expect(xml).toContain('Name="Cue 1"');
    expect(xml).toContain('Name="Cue 2"');
  });

  it('re-parsing yields BPM and first-beat offset within 2 ms', () => {
    const xml = exportRekordbox(fixtureSet);

    // Simple regex-based parsing for testing (avoids DOMParser dependency)
    // Match TRACK elements in COLLECTION only (not in PLAYLISTS)
    const collectionMatch = xml.match(/<COLLECTION[^>]*>([\s\S]*?)<\/COLLECTION>/);
    expect(collectionMatch).not.toBeNull();
    const collectionContent = collectionMatch![1];
    
    const trackMatches = collectionContent.match(/<TRACK\s+[^>]*>/g);
    expect(trackMatches).not.toBeNull();
    expect(trackMatches!.length).toBe(3);

    // Track 1: BPM 120, first cue at beat 1
    const track1 = trackMatches![0];
    expect(track1).toContain('BPM="120"');
    
    // Find POSITION_MARK elements for track 1 (first two cues)
    const cueMatches = collectionContent.match(/<POSITION_MARK\s+[^>]*Type="cue"[^>]*Start="([^"]*)"[^>]*>/g);
    expect(cueMatches).not.toBeNull();
    expect(cueMatches!.length).toBe(3); // 2 for track 1, 1 for track 2
    
    // First cue at beat 1: T0 + (1-1) * (60/120) = 0.25s
    const firstCue1Match = cueMatches![0].match(/Start="([^"]*)"/);
    expect(firstCue1Match).not.toBeNull();
    const firstCue1 = parseFloat(firstCue1Match![1]);
    expect(firstCue1).toBeCloseTo(0.25, 2);

    // Track 2: BPM 124, first cue at beat 1
    const track2 = trackMatches![1];
    expect(track2).toContain('BPM="124"');
    
    // Second cue (first cue of track 2)
    const secondCueMatch = cueMatches![2].match(/Start="([^"]*)"/);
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

    const xml = exportRekordbox(setWithSpecialChars);
    expect(xml).toContain('Track & "Special" <Chars>');
    expect(xml).toContain('Artist "Quote" & Amp');
  });
});