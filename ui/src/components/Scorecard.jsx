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

function ShipList({ rows, IssueLink }) {
  if (!rows.length) return <p className="muted small">None.</p>;
  return (
    <ul className="score-list">
      {rows.map((s) => (
        <li key={s.key} className="small">
          <IssueLink k={s.key} /> {s.summary}{' '}
          <span className="muted" title={s.source === 'reconstructed' ? 'Verdict re-checked as of the release day' : 'Verdict recorded at release'}>
            · {VERDICT[s.verdict] ?? s.verdict}{s.source === 'reconstructed' ? '*' : ''}
          </span>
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
      {rows.some((s) => s.source === 'reconstructed') && <li className="muted small score-foot">* verdict re-checked as of the release day</li>}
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
        <caption className="sr-only">Shipped changes by whether Flashback flagged them and whether they caused an incident</caption>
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

/** Fixed column widths and the drill-down in its own full-width row, so expanding a check never moves the columns. */
function Checks({ checks, IssueLink }) {
  const [open, setOpen] = useState(null);
  if (!checks.length) return <p className="muted small">No check fired on these changes.</p>;
  return (
    <table className="score-checks">
      <colgroup>
        <col />
        <col className="num-col" />
        <col className="num-col" />
        <col className="num-col" />
      </colgroup>
      <thead>
        <tr>
          <th scope="col">Check</th>
          <th scope="col" className="num">Fired</th>
          <th scope="col" className="num">Led to incident</th>
          <th scope="col" className="num">Hit rate</th>
        </tr>
      </thead>
      {checks.map((c) => {
        const isOpen = open === c.checkId;
        return (
          <tbody key={c.checkId}>
            <tr>
              <th scope="row">
                <button className="disclosure" aria-expanded={isOpen} aria-controls={`chk-${c.checkId}`} onClick={() => setOpen(isOpen ? null : c.checkId)}>
                  <span className="disclosure-icon" aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
                  {c.name}
                </button>
              </th>
              <td className="num">{c.fired}</td>
              <td className="num">{c.hits.length}</td>
              <td className="num">{c.onlyNoise ? <span className="chip">Only noise</span> : `${c.precisionPct}%`}</td>
            </tr>
            {isOpen && (
              <tr id={`chk-${c.checkId}`} className="score-detail-row">
                <td colSpan={4}>
                  <span className="small block">Led to an incident</span>
                  <ShipList rows={c.hits} IssueLink={IssueLink} />
                  {c.noise.length > 0 && (
                    <>
                      <span className="small block">No incident followed</span>
                      <ShipList rows={c.noise} IssueLink={IssueLink} />
                    </>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        );
      })}
    </table>
  );
}


export function Scorecard({ evaluation, IssueLink, hindsight = null }) {
  const { matrix, recall, precision, checks, summary, text, outcomes } = evaluation;
  if (!summary.ships) return null;
  return (
    <section className="scorecard" aria-labelledby="score-title">
      <h3 id="score-title" className="trend-title">
        How accurate is Flashback here? {summary.synthetic && <span className="chip">On demo data</span>}
      </h3>
      <p className="small">{text}</p>
      <div className="score-tiles">
        <div className="score-tile">
          <span className="hindsight-num">{recall.total ? `${recall.caught}/${recall.total}` : 'n/a'}</span>
          <span className="small">
            <strong>Warned before {recall.caught} of {recall.total} incidents</strong>
            <span className="muted block">their cause shipped flagged by any check, hygiene included{recall.pct != null ? ` · recall ${recall.pct}%` : ''}</span>
          </span>
        </div>
        <div className="score-tile">
          <span className="hindsight-num">{precision.flagged ? `${precision.causedIncident}/${precision.flagged}` : 'n/a'}</span>
          <span className="small">
            <strong>{precision.causedIncident} of {precision.flagged} flags were followed by an incident</strong>
            <span className="muted block">flagged releases that went on to cause one{precision.pct != null ? ` · precision ${precision.pct}%` : ''}</span>
          </span>
        </div>
      </div>
      {hindsight && recall.total > 0 && hindsight.caught !== recall.caught && (
        <p className="muted small">
          Why not {hindsight.caught}/{hindsight.total} like on the Flashback tab? Replay counts only what past incidents taught; recall also counts hygiene checks like a missing rollback plan.
        </p>
      )}
      <p className="muted small">Select a cell to see the changes. A flag with no incident may mean the team was careful.</p>
      <Matrix matrix={matrix} IssueLink={IssueLink} />
      <h4 className="section-title">Which checks earned their keep</h4>
      <Checks checks={checks} IssueLink={IssueLink} />
      <p className="muted small">What happened after each accepted risk: see the risk receipts on the Ledger tab ({outcomes?.length ?? 0} on these changes).</p>
    </section>
  );
}
