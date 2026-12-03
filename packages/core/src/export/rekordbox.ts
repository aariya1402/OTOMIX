import { computeExportPositions } from './positions.js';

export interface RekordboxTrack {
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

export interface RekordboxSet {
  setId: string;
  name: string;
  tracks: RekordboxTrack[];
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
 * Export a set to Rekordbox XML format
 * 
 * Format specification based on Rekordbox export documentation:
 * https://rekordbox.com/manual/en/export/
 */
export function exportRekordbox(set: RekordboxSet): string {
  const lines: string[] = [];
  
  // XML declaration
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  
  // Root element
  lines.push('<DJ_PLAYLISTS Version="1.0.0">');
  
  // COLLECTION with all tracks
  lines.push(`  <COLLECTION Entries="${set.tracks.length}">`);
  
  for (const track of set.tracks) {
    const beatDuration = 60 / track.bpm;
    const trackLengthSeconds = 240; // Default 4 minutes, would come from track metadata
    
    lines.push(`    <TRACK TrackID="${escapeXml(track.trackId)}" Name="${escapeXml(track.title)}" Artist="${escapeXml(track.artist)}" ` +
      `Composer="" Genre="" Kind="MP3 File" Size="10485760" TotalTime="${trackLengthSeconds}" ` +
      `BPM="${track.bpm}" Key="${escapeXml(track.key)}" ` +
      `Location="file://${escapeXml(track.filePath)}" ` +
      `Rating="0" DateAdded="2026-11-29" BitRate="320" SampleRate="44100" ` +
      `Comments="" PlayCount="0" LastPlayed="" ` +
      `Remixer="" Label="" ` +
      `>`);
    
    // TEMPO element with beat grid info
    lines.push(`      <TEMPO Inizio="0.000" Bpm="${track.bpm}" BeatGridStart="${set.t0Seconds.toFixed(3)}" />`);
    
    // POSITION_MARK for each cue point
    for (const cue of track.cuePoints) {
      const cueTime = beatToSeconds(cue.beat, track.bpm, set.t0Seconds);
      lines.push(`      <POSITION_MARK Name="${escapeXml(cue.name)}" Type="${cue.type}" Start="${cueTime.toFixed(3)}" Num="-1" />`);
    }
    
    lines.push('    </TRACK>');
  }
  
  lines.push('  </COLLECTION>');
  
  // PLAYLISTS with the set as a playlist
  lines.push('  <PLAYLISTS>');
  lines.push(`    <NODE Type="0" Name="${escapeXml(set.name)}" KeyType="0" Entries="${set.tracks.length}" ` +
    `UUID="${escapeXml(set.setId)}">`);
  
  for (const track of set.tracks) {
    lines.push(`      <TRACK Key="${escapeXml(track.trackId)}" />`);
  }
  
  lines.push('    </NODE>');
  lines.push('  </PLAYLISTS>');
  
  lines.push('</DJ_PLAYLISTS>');
  
  return lines.join('\n');
}