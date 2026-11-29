// OTOMIX §4.9 · Pre-Kick Offset Overlay Component (P08-T05-S01-M02)
//
// Renders pre-kick offset markers on the timeline.

import React from 'react';

export interface PreKickOffset {
  readonly bar: number;
  readonly offsetMs: number;
  readonly confidence: number;
}

export interface PreKickOverlayProps {
  readonly preKickOffsets: readonly PreKickOffset[];
  readonly trackDuration: number; // bars
  readonly trackWidth: number; // pixels
  readonly barWidth: number; // pixels per bar
  readonly color: string;
  readonly markerSize: number;
}

function PreKickMarker({
  offset,
  index,
  barWidth,
  color,
  markerSize
}: {
  readonly offset: PreKickOffset;
  readonly index: number;
  readonly barWidth: number;
  readonly color: string;
  readonly markerSize: number;
}): React.ReactElement {
  const left = offset.bar * barWidth;
  // High confidence (>= 0.9) gets full opacity, others get confidence-based opacity
  const opacity = offset.confidence >= 0.9 ? 1 : Math.max(0.2, Math.min(1, offset.confidence));
  // Add border for confidence-based styling
  const borderWidth = offset.confidence >= 0.9 ? '2px' : '1px';

  return (
    <div
      className="prekick-marker"
      data-testid={`prekick-marker-${index}`}
      style={{
        left: `${left}px`,
        width: `${markerSize}px`,
        height: `${markerSize}px`,
        backgroundColor: color,
        opacity,
        border: `${borderWidth} solid ${color}`,
        borderRadius: '50%'
      }}
      title={`${offset.offsetMs}ms`}
    />
  );
}

export function PreKickOverlay({
  preKickOffsets,
  trackDuration,
  trackWidth,
  barWidth,
  color,
  markerSize
}: PreKickOverlayProps): React.ReactElement {
  // Filter out offsets beyond track duration
  const validOffsets = preKickOffsets.filter(offset => offset.bar < trackDuration);

  return (
    <div
      className="prekick-overlay-container"
      data-testid="prekick-overlay-container"
      style={{ width: `${trackWidth}px` }}
    >
      {validOffsets.map((offset, index) => (
        <PreKickMarker
          key={index}
          offset={offset}
          index={index}
          barWidth={barWidth}
          color={color}
          markerSize={markerSize}
        />
      ))}
    </div>
  );
}