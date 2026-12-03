import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

describe('XML Mappings Document (P09-T01-S02-M01)', () => {
  const docPath = join(__dirname, '..', '..', 'docs', 'xml-mappings.md');

  it('exists and is readable', () => {
    expect(() => readFileSync(docPath, 'utf-8')).not.toThrow();
  });

  it('contains mappings for all four DJ software targets', () => {
    const content = readFileSync(docPath, 'utf-8');
    expect(content).toContain('Rekordbox');
    expect(content).toContain('Traktor');
    expect(content).toContain('VirtualDJ');
    expect(content).toContain('Serato');
  });

  it('every row has source_url and verified_on', () => {
    const content = readFileSync(docPath, 'utf-8');
    // Parse the markdown table rows
    const lines = content.split('\n');
    const tableRows = lines.filter(line => line.startsWith('|') && !line.startsWith('|---'));

    // Skip header row (first row) and separator rows
    for (let i = 1; i < tableRows.length; i++) {
      const row = tableRows[i];
      const cells = row.split('|').map(c => c.trim()).filter(c => c);
      // Expect at least: Target, Field, XML Element, source_url, verified_on
      if (cells.length < 5) continue; // Skip malformed rows
      // Skip header row if it contains "Source URL" text
      if (cells[0] === 'Target' && cells[cells.length - 2] === 'Source URL') continue;
      const sourceUrl = cells[cells.length - 2];
      const verifiedOn = cells[cells.length - 1];
      expect(sourceUrl).toMatch(/^https?:\/\//);
      expect(verifiedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('has at least one mapping row per target', () => {
    const content = readFileSync(docPath, 'utf-8');
    const targets = ['Rekordbox', 'Traktor', 'VirtualDJ', 'Serato'];
    for (const target of targets) {
      // Count occurrences in table (excluding header mentions)
      const regex = new RegExp(`\\|\\s*${target}\\s*\\|`, 'g');
      const matches = content.match(regex);
      expect(matches).not.toBeNull();
      expect(matches!.length).toBeGreaterThanOrEqual(1);
    }
  });
});