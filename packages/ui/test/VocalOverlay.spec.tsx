// OTOMIX §4.9 · Vocal Overlay Component Tests (P08-T05-S01-M01)

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { VocalOverlay } from '../src/components/VocalOverlay';

describe('VocalOverlay (P08-T05-S01-M01)', () => {
  const mockVocalRegions = [
    { start: 0, end: 8, confidence: 0.9 },
    { start: 16, end: 24, confidence: 0.85 },
    { start: 40, end: 48, confidence: 0.7 }
  ];

  const mockProps = {
    vocalRegions: mockVocalRegions,
    trackDuration: 64, // bars
    trackWidth: 800, // pixels
    barWidth: 12.5, // pixels per bar
    color: 'rgba(255, 0, 0, 0.3)',
    showLabels: true
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders vocal region overlays as colored rectangles', () => {
    render(<VocalOverlay {...mockProps} />);

    const overlays = screen.getAllByTestId('vocal-overlay');
    expect(overlays).toHaveLength(3);
  });

  it('positions overlays correctly based on bar positions', () => {
    render(<VocalOverlay {...mockProps} />);

    const firstOverlay = screen.getByTestId('vocal-overlay-0');
    expect(firstOverlay).toHaveStyle({
      left: '0px', // start at bar 0
      width: '100px' // 8 bars * 12.5px
    });

    const secondOverlay = screen.getByTestId('vocal-overlay-1');
    expect(secondOverlay).toHaveStyle({
      left: '200px', // start at bar 16
      width: '100px' // 8 bars * 12.5px
    });
  });

  it('applies correct color and opacity', () => {
    render(<VocalOverlay {...mockProps} />);

    const overlay = screen.getByTestId('vocal-overlay-0');
    expect(overlay).toHaveStyle({
      backgroundColor: 'rgba(255, 0, 0, 0.3)'
    });
  });

  it('shows labels when showLabels is true', () => {
    render(<VocalOverlay {...mockProps} />);

    expect(screen.getByTestId('vocal-label-0')).toHaveTextContent('Vocal');
    expect(screen.getByTestId('vocal-label-1')).toHaveTextContent('Vocal');
    expect(screen.getByTestId('vocal-label-2')).toHaveTextContent('Vocal');
  });

  it('hides labels when showLabels is false', () => {
    render(<VocalOverlay {...mockProps} showLabels={false} />);

    expect(screen.queryByTestId('vocal-label-0')).not.toBeInTheDocument();
  });

  it('handles empty vocal regions', () => {
    render(<VocalOverlay {...mockProps} vocalRegions={[]} />);

    expect(screen.queryByTestId('vocal-overlay-0')).not.toBeInTheDocument();
  });

  it('handles single vocal region', () => {
    render(<VocalOverlay {...mockProps} vocalRegions={[{ start: 10, end: 20, confidence: 0.9 }]} />);

    const overlay = screen.getByTestId('vocal-overlay-0');
    expect(overlay).toHaveStyle({
      left: '125px', // 10 bars * 12.5px
      width: '125px' // 10 bars * 12.5px
    });
  });

  it('applies confidence-based opacity', () => {
    render(<VocalOverlay {...mockProps} />);

    const overlays = screen.getAllByTestId('vocal-overlay');
    // First region confidence 0.9 -> higher opacity
    // Third region confidence 0.7 -> lower opacity
    const opacity0 = parseFloat(overlays[0].style.opacity);
    const opacity2 = parseFloat(overlays[2].style.opacity);
    expect(opacity0).toBeGreaterThan(opacity2);
  });

  it('renders within track bounds', () => {
    render(<VocalOverlay {...mockProps} />);

    const container = screen.getByTestId('vocal-overlay-container');
    expect(container).toHaveStyle({ width: '800px' });
  });

  it('handles regions extending beyond track duration', () => {
    const longRegions = [{ start: 60, end: 80, confidence: 0.9 }]; // Beyond 64 bars
    render(<VocalOverlay {...mockProps} vocalRegions={longRegions} />);

    const overlay = screen.getByTestId('vocal-overlay-0');
    // Should be clamped to track duration
    expect(overlay).toHaveStyle({
      left: '750px', // 60 * 12.5
      width: '50px' // clamped to 4 bars (64-60)
    });
  });
});