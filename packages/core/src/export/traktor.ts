import { computeExportPositions } from './positions.js';

export interface TraktorTrack {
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

export interface TraktorSet {
  setId: string;
  name: string;
  tracks: TraktorTrack[];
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
 * Export a set to Traktor NML format
 * 
 * Format specification based on Traktor NML documentation:
 * https://www.native-instruments.com/en/support/knowledge-base/show/1145/
 */
export function exportTraktor(set: TraktorSet): string {
  const lines: string[] = [];
  
  // XML declaration
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  
  // Root element
  lines.push('<NML>');
  
  // COLLECTION with all tracks
  lines.push(`  <COLLECTION ENTRIES="${set.tracks.length}">`);
  
  for (const track of set.tracks) {
    const trackLengthSeconds = 240; // Default 4 minutes
    
    // Extract directory and filename from filePath
    // Handle paths like "/music/track1.mp3" -> dir="/music/", file="track1.mp3"
    const lastSlashIndex = track.filePath.lastIndexOf('/');
    const dirPath = lastSlashIndex >= 0 ? track.filePath.substring(0, lastSlashIndex + 1) : '/';
    const fileName = lastSlashIndex >= 0 ? track.filePath.substring(lastSlashIndex + 1) : track.filePath;
    
    lines.push(`    <ENTRY MODIFIED_DATE="2026-11-29" TRACK_ID="${escapeXml(track.trackId)}" ` +
      `TITLE="${escapeXml(track.title)}" ARTIST="${escapeXml(track.artist)}" ` +
      `COMPOSER="" GENRE="" LABEL="" REMIXER="" ` +
      `BPM="${track.bpm}" KEY="${escapeXml(track.key)}" ` +
      `PLAYTIME="${trackLengthSeconds}" IMPORT_DATE="2026-11-29" ` +
      `FILE_SIZE="10485760" VOLUME="0.0" ` +
      `>`);
    
    // LOCATION with DIR and FILE
    lines.push(`      <LOCATION DIR="${escapeXml(dirPath)}" FILE="${escapeXml(fileName)}" VOLUME="0.0" />`);
    
    // TEMPO with beat grid
    lines.push(`      <TEMPO BPM="${track.bpm}" BEATGRID_START="${set.t0Seconds.toFixed(3)}" />`);
    
    // CUE_V2 for each cue point
    for (const cue of track.cuePoints) {
      const cueTime = beatToSeconds(cue.beat, track.bpm, set.t0Seconds);
      lines.push(`      <CUE_V2 NAME="${escapeXml(cue.name)}" TYPE="CUE" START="${cueTime.toFixed(3)}" LEN="0.000" HOTCUE="0" COLOR="#FF0000" />`);
    }
    
    // GRID element for beat grid
    lines.push(`      <GRID BPM="${track.bpm}" START="${set.t0Seconds.toFixed(3)}" />`);
    
    lines.push('    </ENTRY>');
  }
  
  lines.push('  </COLLECTION>');
  
  // PLAYLISTS with the set as a folder
  lines.push('  <PLAYLISTS>');
  lines.push(`    <NODE TYPE="FOLDER" NAME="${escapeXml(set.name)}" UUID="${escapeXml(set.setId)}" ` +
    `ENTRIES="${set.tracks.length}" DATE="2026-11-29">`);
  
  for (const track of set.tracks) {
    lines.push(`      <PLAYLIST_ENTRY TRACK_ID="${escapeXml(track.trackId)}" />`);
  }
  
  lines.push('    </NODE>');
  lines.push('  </PLAYLISTS>');
  
  lines.push('</NML>');
  
  return lines.join('\n');
}