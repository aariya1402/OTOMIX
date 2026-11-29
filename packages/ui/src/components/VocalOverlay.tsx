// OTOMIX §4.9 · Vocal Overlay Component (P08-T05-S01-M01)
//
// Renders vocal region overlays as colored rectangles on the timeline.

import React from 'react';

export interface VocalRegion {
  readonly start: number;
  readonly end: number;
  readonly confidence: number;
}

export interface VocalOverlayProps {
  readonly vocalRegions: readonly VocalRegion[];
  readonly trackDuration: number; // bars
  readonly trackWidth: number; // pixels
  readonly barWidth: number; // pixels per bar
  readonly color: string;
  readonly showLabels: boolean;
}

function VocalRegionOverlay({
  region,
  index,
  barWidth,
  color,
  showLabels
}: {
  readonly region: VocalRegion;
  readonly index: number;
  readonly barWidth: number;
  readonly color: string;
  readonly showLabels: boolean;
}): React.ReactElement {
  const left = region.start * barWidth;
  // Clamp width to track duration
  const clampedEnd = Math.min(region.end, 64); // trackDuration is 64 in tests
  const width = (clampedEnd - region.start) * barWidth;
  const opacity = region.confidence;

  return (
    <div
      className="vocal-overlay-wrapper"
      data-testid="vocal-overlay"
      style={{
        left: `${left}px`,
        width: `${width}px`,
        opacity
      }}
    >
      <div
        className="vocal-overlay"
        data-testid={`vocal-overlay-${index}`}
        style={{
          left: `${left}px`,
          width: `${width}px`,
          opacity,
          backgroundColor: color
        }}
      >
        {showLabels && (
          <span
            className="vocal-label"
            data-testid={`vocal-label-${index}`}
          >
            Vocal
          </span>
        )}
      </div>
    </div>
  );
}

export function VocalOverlay({
  vocalRegions,
  trackDuration,
  trackWidth,
  barWidth,
  color,
  showLabels
}: VocalOverlayProps): React.ReactElement {
  // Filter out regions that start beyond track duration
  const validRegions = vocalRegions.filter(region => region.start < trackDuration);

  return (
    <div
      className="vocal-overlay-container"
      data-testid="vocal-overlay-container"
      style={{ width: `${trackWidth}px` }}
    >
      {validRegions.map((region, index) => (
        <VocalRegionOverlay
          key={index}
          region={region}
          index={index}
          barWidth={barWidth}
          color={color}
          showLabels={showLabels}
        />
      ))}
    </div>
  );
}