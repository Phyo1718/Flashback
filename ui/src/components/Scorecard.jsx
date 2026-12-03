import React, { useMemo, useState } from 'react';
import { whatIf } from '../../../src/engine/eval.js';
import { CHECK_META } from '../../../src/engine/checks.js';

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

const signed = (n) => (n > 0 ? `+${n}` : `${n}`);

function Delta({ now, base, unit = '', neutral = false }) {
  if (now == null || base == null || now === base) return null;
  return <span className={`wi-delta ${neutral ? '' : now > base ? 'up' : 'down'}`}>{signed(now - base)}{unit} vs. today’s settings</span>;
}

/**
 * R4 what-if: move the recent-incident window, switch checks off, and recall/precision recompute in the browser from
 * the checks each change fired as of its release day (engine/eval.js whatIf). No fetch.
 */
function WhatIf({ data }) {
  const windows = data.windows;
  const defIdx = Math.max(0, windows.indexOf(data.defaultWindow));
  const [idx, setIdx] = useState(defIdx);
  const [off, setOff] = useState([]);
  const base = useMemo(() => whatIf(data, { windowDays: data.defaultWindow }), [data]);
  const now = useMemo(() => whatIf(data, { windowDays: windows[idx], off }), [data, idx, off]);
  const fired = useMemo(() => new Set(data.ships.flatMap((s) => Object.values(s.fired ?? {}).flat())), [data]);
  const checkIds = Object.keys(CHECK_META).filter((id) => fired.has(id) && data.levels[id] !== 'off');
  const toggle = (id) => setOff((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));
  const changed = idx !== defIdx || off.length > 0;
  const { recall, precision, matrix } = now;
  return (
    <section className="wi" aria-labelledby="wi-title">
      <h4 id="wi-title" className="section-title">What if we tuned it?</h4>
      <p className="muted small">Try other settings on the same {data.ships.length} shipped changes. Verdicts are re-checked as of each release day.</p>
      <div className="wi-grid">
        <div className="wi-controls">
          <label htmlFor="wi-window" className="small wi-label">
            An incident counts as recent for <strong>{windows[idx]} days</strong>
            {windows[idx] === data.defaultWindow && <span className="muted"> (today’s setting)</span>}
          </label>
          <input
            id="wi-window"
            type="range"
            min="0"
            max={windows.length - 1}
            step="1"
            value={idx}
            onChange={(e) => setIdx(Number(e.target.value))}
            aria-valuetext={`${windows[idx]} days`}
           
          />
          <div className="wi-stops small muted" aria-hidden="true">
            {windows.map((w) => <span key={w}>{w}</span>)}
          </div>
          <fieldset className="wi-checks">
            <legend className="small wi-label">Checks switched on</legend>
            {checkIds.map((id) => (
              <label key={id} className="small wi-check">
                <input type="checkbox" checked={!off.includes(id)} onChange={() => toggle(id)} /> {CHECK_META[id].name}
              </label>
            ))}
          </fieldset>
          {changed && (
            <button className="btn btn-subtle" onClick={() => { setIdx(defIdx); setOff([]); }}>
              Back to today’s settings
            </button>
          )}
        </div>
        <div className="wi-out" aria-live="polite">
          <div className="score-tile">
            <span className="hindsight-num">{recall.total ? `${recall.caught}/${recall.total}` : 'n/a'}</span>
            <span className="small">
              <strong>incidents warned about</strong>
              <span className="block muted">recall {recall.pct ?? 'n/a'}{recall.pct != null ? '%' : ''}</span>
              <Delta now={recall.caught} base={base.recall.caught} />
            </span>
          </div>
          <div className="score-tile">
            <span className="hindsight-num">{precision.flagged ? `${precision.causedIncident}/${precision.flagged}` : '0'}</span>
            <span className="small">
              <strong>flags followed by an incident</strong>
              <span className="block muted">precision {precision.pct ?? 'n/a'}{precision.pct != null ? '%' : ''}</span>
              <Delta now={precision.flagged} base={base.precision.flagged} unit=" flags" neutral />
            </span>
          </div>
          <p className="small wi-says">
            {matrix.fn.length
              ? `Missed: ${matrix.fn.map((s) => s.key).join(', ')}. `
              : 'Nothing missed. '}
            {matrix.fp.length ? `${matrix.fp.length} flag${matrix.fp.length === 1 ? '' : 's'} with no incident after.` : 'No flag without an incident.'}
          </p>
        </div>
      </div>
    </section>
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
      {evaluation.whatIf?.ships?.length > 0 && <WhatIf data={evaluation.whatIf} />}
      <p className="muted small">What happened after each accepted risk: see the risk receipts on the Ledger tab ({outcomes?.length ?? 0} on these changes).</p>
    </section>
  );
}
