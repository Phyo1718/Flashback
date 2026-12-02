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
