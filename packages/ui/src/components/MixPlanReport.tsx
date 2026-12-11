import React from 'react';
import type { MixPlanReport as MixPlanReportData } from '../state/mixplan-selection';

export interface MixPlanReportProps {
  readonly report: MixPlanReportData;
  readonly onClose: () => void;
}

export function MixPlanReport({ report, onClose }: MixPlanReportProps): React.ReactElement {
  return (
    <div className="mixplan-report-backdrop">
      <section
        className="mixplan-report"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mixplan-report-title"
        data-testid="mixplan-report"
      >
        <h2 id="mixplan-report-title">MixPlan report</h2>
        <p className="mixplan-report-summary">Added {report.added.length} tracks to the mix.</p>
        <section aria-labelledby="mixplan-added-title">
          <h3 id="mixplan-added-title">Added tracks</h3>
          {report.added.length === 0 ? (
            <p>No tracks were added.</p>
          ) : (
            <ul>
              {report.added.map((track) => (
                <li key={track.trackId} data-testid={`mixplan-report-added-${track.trackId}`}>
                  <strong>{track.title}</strong> — {track.bpm.toFixed(1)} BPM — {track.camelotKey}
                </li>
              ))}
            </ul>
          )}
        </section>
        {report.skipped.length > 0 && (
          <section aria-labelledby="mixplan-skipped-title">
            <h3 id="mixplan-skipped-title">Skipped tracks</h3>
            {report.skipped.map((group) => (
              <div key={group.reason} className="mixplan-skip-group">
                <h4>{group.message} ({group.tracks.length})</h4>
                <ul>
                  {group.tracks.map((track) => (
                    <li key={track.trackId} data-testid={`mixplan-report-skipped-${track.trackId}`}>
                      <strong>{track.title}</strong> — {track.bpm.toFixed(1)} BPM — {track.camelotKey}
                      {track.qcIssueCodes && <span> (QC: {track.qcIssueCodes.join(', ')})</span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        )}
        <button type="button" className="mixplan-report-close" onClick={onClose}>Close</button>
      </section>
    </div>
  );
}
