import React from 'react';
import { router } from '@forge/bridge';
import { fmtDate } from '../format.js';

// Shown on an incident that is linked to the change that caused it: the accountability moment.
// "PAY-40 was checked before release. Maya accepted 'Runbook out of date': 'walked through it'."

const VERDICT_WORD = { blocked: 'Blocked', care: 'Ship with care', ready: 'Ready' };

export default function IncidentHistory({ items }) {
  if (!items?.length) return null;
  return (
    <section className="history" aria-label="What Precedent recorded before this shipped">
      <h3 className="section-title">Before this shipped</h3>
      {items.map((h) => (
        <div key={h.key} className="history-item">
          <div className="history-head">
            <button className="link" onClick={() => router.open(`/browse/${h.key}`)}>{h.key}</button>
            {h.summary && <span className="muted"> {h.summary}</span>}
          </div>
          <ol className="timeline">
            <li>
              <span className="tl-date">{fmtDate(h.firstCheckedAt)}</span>Checked by Precedent before release
            </li>
            {h.fixed.map((f, i) => (
              <li key={`f${i}`}>
                <span className="tl-date">{fmtDate(f.at)}</span>
                <strong>{f.byName}</strong> fixed “{f.title}”{f.detail ? ` (${f.detail})` : ''}
              </li>
            ))}
            {h.accepted.map((a, i) => (
              <li key={`a${i}`} className="tl-accepted">
                <span className="tl-date">{fmtDate(a.at)}</span>
                <strong>{a.byName}</strong> accepted the risk “{a.title}”: <q>{a.reason}</q>
                {a.integrity === 'tampered' && <span className="small integrity-tampered"> ⚠ changed outside Precedent</span>}
              </li>
            ))}
            {h.release && (
              <li>
                <span className="tl-date">{fmtDate(h.release.at)}</span>
                Released by <strong>{h.release.byName}</strong> with verdict {VERDICT_WORD[h.release.verdict] ?? h.release.verdict}
              </li>
            )}
          </ol>
        </div>
      ))}
    </section>
  );
}

const days = (n) => `${n} day${n === 1 ? '' : 's'}`;

/**
 * M13: risks accepted on changes in this incident's area that shipped in the 30 days before it.
 * "Maya accepted 'Area broke before' on PAY-41, released 4 days before this incident."
 */
export function RiskBefore({ items }) {
  if (!items?.length) return null;
  return (
    <section className={`history ${items.some((r) => r.causedThisIncident) ? 'risk-before' : 'risk-near'}`} aria-label="Risks accepted in this area before this incident">
      <h3 className="section-title">Risk accepted before this incident</h3>
      <p className="muted small">Changes in this area that shipped in the 30 days before it with a risk accepted. Same area isn't proof of cause: only a “caused by” link is.</p>
      <ol className="timeline">
        {items.map((r) => (
          <li key={`${r.changeKey}-${r.ack.findingId}-${r.ack.at}`} className="tl-accepted">
            <strong>{r.ack.byName}</strong> accepted “{r.ack.title}” on{' '}
            <button className="link" onClick={() => router.open(`/browse/${r.changeKey}`)}>{r.changeKey}</button>
            {r.summary ? ` ${r.summary}` : ''}
            {r.ack.via ? <span className="muted"> (via {r.ack.via})</span> : null}
            {r.ack.reason && <>: <q>{r.ack.reason}</q></>}
            <span className="block small">
              Released {fmtDate(r.releasedAt)}, {days(r.daysBefore)} before this incident
              {r.causedThisIncident ? <strong>; linked as its cause</strong> : '; not linked as its cause'}.
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
