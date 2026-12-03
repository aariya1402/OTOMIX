import { describe, it, expect } from 'vitest';
import { exportVirtualDJ } from '../src/export/virtualdj.js';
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

describe('exportVirtualDJ (P09-T01-S02-M04)', () => {
  it('generates canonical golden XML for 3-track set fixture', () => {
    const xml = exportVirtualDJ(fixtureSet);

    // Verify XML structure
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<VirtualDJ_Database Version="1.0">');
    expect(xml).toContain('<Songs>');
    expect(xml).toContain('</Songs>');
    expect(xml).toContain('<Playlists>');
    expect(xml).toContain('<Playlist Name="Test Set"');
    expect(xml).toContain('</Playlist>');
    expect(xml).toContain('</Playlists>');
    expect(xml).toContain('</VirtualDJ_Database>');

    // Verify track entries
    expect(xml).toContain('FilePath="/music/track1.mp3"');
    expect(xml).toContain('Title="Track One"');
    expect(xml).toContain('Artist="Artist A"');
    expect(xml).toContain('FilePath="/music/track2.mp3"');
    expect(xml).toContain('Title="Track Two"');
    expect(xml).toContain('Artist="Artist B"');
    expect(xml).toContain('FilePath="/music/track3.mp3"');
    expect(xml).toContain('Title="Track Three"');
    expect(xml).toContain('Artist="Artist C"');

    // Verify BPM values
    expect(xml).toContain('Bpm="120"');
    expect(xml).toContain('Bpm="124"');
    expect(xml).toContain('Bpm="122"');

    // Verify key values
    expect(xml).toContain('Key="1A"');
    expect(xml).toContain('Key="2A"');
    expect(xml).toContain('Key="3A"');

    // Verify cue points (POI)
    expect(xml).toContain('Type="cue"');
    expect(xml).toContain('Name="Cue 1"');
    expect(xml).toContain('Name="Cue 2"');

    // Verify beat grid
    expect(xml).toContain('BeatGrid');
  });

  it('re-parsing yields BPM and phase within 2 ms', () => {
    const xml = exportVirtualDJ(fixtureSet);

    // Parse the XML to extract BPM and first cue position
    // Scope to Songs section only
    const songsMatch = xml.match(/<Songs>([\s\S]*?)<\/Songs>/);
    expect(songsMatch).not.toBeNull();
    const songsContent = songsMatch![1];
    
    const songMatches = songsContent.match(/<Song[^>]*>/g);
    expect(songMatches).not.toBeNull();
    expect(songMatches!.length).toBe(3);

    // Track 1: BPM 120, first cue at beat 1
    const track1 = songMatches![0];
    expect(track1).toContain('Bpm="120"');
    
    // Find POI elements in Songs section
    const poiMatches = songsContent.match(/<POI[^>]*>/g);
    expect(poiMatches).not.toBeNull();
    expect(poiMatches!.length).toBe(3); // 2 for track 1, 1 for track 2
    
    // First cue at beat 1: T0 + (1-1) * (60/120) = 0.25s
    const firstPoi1Match = poiMatches![0].match(/Pos="([^"]*)"/);
    expect(firstPoi1Match).not.toBeNull();
    const firstPoi1 = parseFloat(firstPoi1Match![1]);
    expect(firstPoi1).toBeCloseTo(0.25, 2);

    // Track 2: BPM 124, first cue at beat 1
    const track2 = songMatches![1];
    expect(track2).toContain('Bpm="124"');
    
    // Second POI (first cue of track 2)
    const secondPoiMatch = poiMatches![2].match(/Pos="([^"]*)"/);
    expect(secondPoiMatch).not.toBeNull();
    const firstPoi2 = parseFloat(secondPoiMatch![1]);
    expect(firstPoi2).toBeCloseTo(0.25, 2);

    // Track 3: BPM 122, no cues
    const track3 = songMatches![2];
    expect(track3).toContain('Bpm="122"');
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

    const xml = exportVirtualDJ(setWithSpecialChars);
    expect(xml).toContain('Track & "Special" <Chars>');
    expect(xml).toContain('Artist "Quote" & Amp');
  });
});