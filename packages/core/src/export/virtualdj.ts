import { computeExportPositions } from './positions.js';

export interface VirtualDJTrack {
  trackId: string;
  title: string;
  artist: string;
  bpm: number;
  key: string;
  cuePoints: Array<{
    beat: number;
    name: string;
    type: 'cue' | 'loop' | 'fade';
  }>;
  filePath: string;
}

export interface VirtualDJSet {
  setId: string;
  name: string;
  tracks: VirtualDJTrack[];
  t0Seconds: number;
}

/**
 * Escape special XML characters
 */
function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"')
    .replace(/'/g, '&apos;');
}

/**
 * Convert beat position to seconds using Attack Grid t(i) formula
 * t(i) = T0 + (i - 1) * (60 / BPM)
 */
function beatToSeconds(beat: number, bpm: number, t0Seconds: number): number {
  const beatDuration = 60 / bpm;
  return t0Seconds + (beat - 1) * beatDuration;
}

/**
 * Export a set to VirtualDJ database XML format
 * 
 * Format specification based on VirtualDJ database documentation:
 * https://www.virtualdj.com/wiki/Database.html
 */
export function exportVirtualDJ(set: VirtualDJSet): string {
  const lines: string[] = [];
  
  // XML declaration
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  
  // Root element
  lines.push('<VirtualDJ_Database Version="1.0">');
  
  // SONGS with all tracks
  lines.push('  <Songs>');
  
  for (const track of set.tracks) {
    const trackLengthSeconds = 240; // Default 4 minutes
    
    lines.push(`    <Song FilePath="${escapeXml(track.filePath)}" ` +
      `Title="${escapeXml(track.title)}" Artist="${escapeXml(track.artist)}" ` +
      `Remixer="" Genre="" Group="" Label="" Composer="" ` +
      `Bpm="${track.bpm}" Key="${escapeXml(track.key)}" ` +
      `Length="${trackLengthSeconds}" ` +
      `FileSize="10485760" ` +
      `BitRate="320" SampleRate="44100" ` +
      `DateAdded="2026-11-29" ` +
      `PlayCount="0" ` +
      `>`);
    
    // POI for each cue point
    for (const cue of track.cuePoints) {
      const cueTime = beatToSeconds(cue.beat, track.bpm, set.t0Seconds);
      lines.push(`      <POI Name="${escapeXml(cue.name)}" Type="cue" Pos="${cueTime.toFixed(3)}" Num="-1" />`);
    }
    
    // BeatGrid
    lines.push(`      <BeatGrid Bpm="${track.bpm}" Start="${set.t0Seconds.toFixed(3)}" />`);
    
    lines.push('    </Song>');
  }
  
  lines.push('  </Songs>');
  
  // PLAYLISTS with the set as a playlist
  lines.push('  <Playlists>');
  lines.push(`    <Playlist Name="${escapeXml(set.name)}" UUID="${escapeXml(set.setId)}" ` +
    `Entries="${set.tracks.length}" Date="2026-11-29">`);
  
  for (const track of set.tracks) {
    lines.push(`      <Song FilePath="${escapeXml(track.filePath)}" />`);
  }
  
  lines.push('    </Playlist>');
  lines.push('  </Playlists>');
  
  lines.push('</VirtualDJ_Database>');
  
  return lines.join('\n');
}