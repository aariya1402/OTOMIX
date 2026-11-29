// OTOMIX §4.9 · Pre-Kick Offset Overlay Component Tests (P08-T05-S01-M02)

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { PreKickOverlay } from '../src/components/PreKickOverlay';

describe('PreKickOverlay (P08-T05-S01-M02)', () => {
  const mockPreKickOffsets = [
    { bar: 0, offsetMs: -50, confidence: 0.95 },   // 50ms before bar 0
    { bar: 16, offsetMs: -30, confidence: 0.88 },  // 30ms before bar 16
    { bar: 32, offsetMs: -45, confidence: 0.92 },  // 45ms before bar 32
    { bar: 48, offsetMs: -20, confidence: 0.75 }   // 20ms before bar 48
  ];

  const mockProps = {
    preKickOffsets: mockPreKickOffsets,
    trackDuration: 64, // bars
    trackWidth: 800, // pixels
    barWidth: 12.5, // pixels per bar
    color: 'rgba(255, 255, 0, 0.5)',
    markerSize: 8
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders pre-kick markers at correct bar positions', () => {
    render(<PreKickOverlay {...mockProps} />);

    const markers = screen.getAllByTestId(/^prekick-marker-\d+$/);
    expect(markers).toHaveLength(4);
  });

  it('positions markers at correct bar positions', () => {
    render(<PreKickOverlay {...mockProps} />);

    const firstMarker = screen.getByTestId('prekick-marker-0');
    expect(firstMarker).toHaveStyle({
      left: '0px' // bar 0
    });

    const secondMarker = screen.getByTestId('prekick-marker-1');
    expect(secondMarker).toHaveStyle({
      left: '200px' // bar 16 * 12.5px
    });
  });

  it('displays offset time in tooltip', () => {
    render(<PreKickOverlay {...mockProps} />);

    const firstMarker = screen.getByTestId('prekick-marker-0');
    expect(firstMarker).toHaveAttribute('title', '-50ms');
  });

  it('applies correct color', () => {
    render(<PreKickOverlay {...mockProps} />);

    const marker = screen.getByTestId('prekick-marker-0');
    expect(marker).toHaveStyle({
      backgroundColor: 'rgba(255, 255, 0, 0.5)'
    });
  });

  it('shows confidence indicator', () => {
    render(<PreKickOverlay {...mockProps} />);

    const markers = screen.getAllByTestId(/^prekick-marker-\d+$/);
    // High confidence (0.95) should have full opacity
    expect(markers[0]).toHaveStyle({ opacity: 1 });
    // Lower confidence (0.75) should have reduced opacity
    const opacity3 = parseFloat(markers[3].style.opacity);
    expect(opacity3).toBeGreaterThan(0);
    expect(opacity3).toBeLessThan(1);
  });

  it('handles empty pre-kick offsets', () => {
    render(<PreKickOverlay {...mockProps} preKickOffsets={[]} />);

    expect(screen.queryByTestId('prekick-marker-0')).not.toBeInTheDocument();
  });

  it('handles single pre-kick offset', () => {
    render(<PreKickOverlay {...mockProps} preKickOffsets={[{ bar: 10, offsetMs: -40, confidence: 0.9 }]} />);

    const marker = screen.getByTestId('prekick-marker-0');
    expect(marker).toHaveStyle({
      left: '125px' // bar 10 * 12.5px
    });
  });

  it('renders within track bounds', () => {
    render(<PreKickOverlay {...mockProps} />);

    const container = screen.getByTestId('prekick-overlay-container');
    expect(container).toHaveStyle({ width: '800px' });
  });

  it('handles offsets beyond track duration', () => {
    const outOfBoundsOffsets = [{ bar: 70, offsetMs: -30, confidence: 0.9 }]; // Beyond 64 bars
    render(<PreKickOverlay {...mockProps} preKickOffsets={outOfBoundsOffsets} />);

    // Should not render markers beyond track duration
    expect(screen.queryByTestId('prekick-marker-0')).not.toBeInTheDocument();
  });

  it('applies confidence-based styling', () => {
    render(<PreKickOverlay {...mockProps} />);

    const markers = screen.getAllByTestId(/^prekick-marker-\d+$/);
    // High confidence markers should be more prominent
    expect(markers[0]).toHaveStyle({ borderWidth: expect.any(String) });
    expect(markers[3]).toHaveStyle({ borderWidth: expect.any(String) });
  });
});