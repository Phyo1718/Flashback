import React, { useState } from 'react';
import { fmtDate } from '../format.js';

// Hindsight scorecard (M13): confusion matrix over recently shipped changes, recall, precision, which checks earned
// their keep, and what happened after each accepted risk. All numbers come from engine/eval.js; this only renders.

const VERDICT = { ready: 'Ready', care: 'Ship with care', blocked: 'Blocked' };
const CELLS = {
  tp: { label: 'Flagged, then caused an incident', short: 'Caught' },
  fn: { label: 'Not flagged, but caused an incident', short: 'Missed' },
  fp: { label: 'Flagged, no incident followed', short: 'False alarm (or prevented)' },
  tn: { label: 'Not flagged, no incident', short: 'Quiet' },
};
const days = (n) => `${n} day${n === 1 ? '' : 's'}`;

function ShipList({ rows, IssueLink }) {
  if (!rows.length) return <p className="muted small">None.</p>;
  return (
    <ul className="score-list">
      {rows.map((s) => (
        <li key={s.key} className="small">
          <IssueLink k={s.key} /> {s.summary} <span className="muted">· {VERDICT[s.verdict] ?? s.verdict} at ship{s.source === 'reconstructed' ? ' (reconstructed)' : ''}</span>
          {s.incidents?.length > 0 && (
            <>
              {' '}→ {s.incidents.map((i, n) => (
                <React.Fragment key={i.key}>
                  {n > 0 && ', '}
                  <IssueLink k={i.key} />
                </React.Fragment>
              ))}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function Matrix({ matrix, IssueLink }) {
  const [open, setOpen] = useState(null);
  const cell = (id) => (
    <td className={`score-cell score-${id}`}>
      <button className="score-cell-btn" aria-expanded={open === id} aria-controls="score-drill" onClick={() => setOpen(open === id ? null : id)}>
        <span className="score-count">{matrix[id].length}</span>
        <span className="small">{CELLS[id].short}</span>
      </button>
    </td>
  );
  return (
    <>
      <table className="score-matrix">
        <caption className="sr-only">Shipped changes by whether Precedent flagged them and whether they caused an incident</caption>
        <thead>
          <tr>
            <td />
            <th scope="col">Caused an incident</th>
            <th scope="col">No incident</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Flagged at ship</th>
            {cell('tp')}
            {cell('fp')}
          </tr>
          <tr>
            <th scope="row">Ready at ship</th>
            {cell('fn')}
            {cell('tn')}
          </tr>
        </tbody>
      </table>
      <div id="score-drill" aria-live="polite">
        {open && (
          <div className="score-drill">
            <strong className="small">{CELLS[open].label}</strong>
            <ShipList rows={matrix[open]} IssueLink={IssueLink} />
          </div>
        )}
      </div>
    </>
  );
}

function Checks({ checks, IssueLink }) {
  if (!checks.length) return <p className="muted small">No check fired on these changes.</p>;
  return (
    <table className="score-checks trend-table">
      <thead>
        <tr>
          <th scope="col">Check</th>
          <th scope="col">Fired on</th>
          <th scope="col">Then caused an incident</th>
          <th scope="col">Hit rate</th>
        </tr>
      </thead>
      <tbody>
        {checks.map((c) => (
          <tr key={c.checkId}>
            <th scope="row">
              <details>
                <summary>{c.name}</summary>
                <span className="small block">Went on to cause an incident:</span>
                <ShipList rows={c.hits} IssueLink={IssueLink} />
                <span className="small block">No incident followed:</span>
                <ShipList rows={c.noise} IssueLink={IssueLink} />
              </details>
            </th>
            <td>{c.fired}</td>
            <td>{c.hits.length}</td>
            <td>{c.onlyNoise ? <span className="chip">Only noise so far</span> : `${c.precisionPct}%`}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Outcomes({ outcomes, outcomeDays, IssueLink }) {
  if (!outcomes?.length) return <p className="muted small">No risk was accepted on these changes.</p>;
  return (
    <ul className="radar-list">
      {outcomes.map((o) => (
        <li key={`${o.changeKey}-${o.ack.findingId}-${o.ack.at}`} className={`replay ${o.followedBy.some((i) => i.causedByThisChange) ? 'outcome-bit' : o.followedBy.length ? 'outcome-near' : ''}`}>
          <span className="small">
            <strong>{o.ack.byName}</strong> accepted “{o.ack.title}” on <IssueLink k={o.changeKey} /> {o.summary}
            {o.ack.via ? <span className="muted"> (via {o.ack.via})</span> : null}
          </span>
          {o.ack.reason && <span className="small">“{o.ack.reason}”</span>}
          <span className="small">
            Shipped {fmtDate(o.releasedAt)} →{' '}
            {o.followedBy.length ? (
              o.followedBy.map((i, n) => (
                <React.Fragment key={i.key}>
                  {n > 0 && '; '}
                  <IssueLink k={i.key} /> {days(i.daysAfter)} later{' '}
                  <span className={i.causedByThisChange ? 'chip chip-bit' : 'chip'}>{i.causedByThisChange ? 'caused by this change' : 'same area, not linked as cause'}</span>
                </React.Fragment>
              ))
            ) : (
              <span className="muted">no incident in {o.area ?? 'the area'} within {days(outcomeDays)}</span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Scorecard({ evaluation, IssueLink }) {
  const { matrix, recall, precision, checks, summary, text, outcomes, outcomeDays = 30 } = evaluation;
  if (!summary.ships) return null;
  return (
    <section className="scorecard" aria-labelledby="score-title">
      <h3 id="score-title" className="trend-title">
        How accurate is Precedent here? {summary.synthetic && <span className="chip">On demo data</span>}
      </h3>
      <p className="small">{text}</p>
      <div className="score-tiles">
        <div className="score-tile">
          <span className="hindsight-num">{recall.total ? `${recall.caught}/${recall.total}` : 'n/a'}</span>
          <span className="small">
            <strong>Recall{recall.pct != null ? ` ${recall.pct}%` : ''}</strong>
            <span className="muted block">incidents whose cause was flagged when it shipped</span>
          </span>
        </div>
        <div className="score-tile">
          <span className="hindsight-num">{precision.flagged ? `${precision.causedIncident}/${precision.flagged}` : 'n/a'}</span>
          <span className="small">
            <strong>Precision{precision.pct != null ? ` ${precision.pct}%` : ''}</strong>
            <span className="muted block">flagged releases that went on to cause an incident</span>
          </span>
        </div>
      </div>
      <p className="muted small">
        A flag with no incident isn't always noise: the team may have been careful because of it. Select a cell to see the changes.
      </p>
      <Matrix matrix={matrix} IssueLink={IssueLink} />
      <h4 className="section-title">Which checks earned their keep</h4>
      <Checks checks={checks} IssueLink={IssueLink} />
      <h4 className="section-title">Accepted risks and what happened next</h4>
      <p className="muted small">Each accepted risk, with any incident in the same area within {days(outcomeDays)} of release. Same area is a warning sign, not proof: only a “caused by” link says cause.</p>
      <Outcomes outcomes={outcomes} outcomeDays={outcomeDays} IssueLink={IssueLink} />
    </section>
  );
}
