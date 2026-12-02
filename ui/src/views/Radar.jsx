import React, { useEffect, useRef, useState } from 'react';
import { router } from '@forge/bridge';
import { call } from '../api.js';
import { Verdict } from '../components/Verdict.jsx';
import { RiskTrend } from '../components/RiskTrend.jsx';
import { Scorecard } from '../components/Scorecard.jsx';

// Release Radar (project page): open changes by risk, the project's ledger, and Hindsight replay.
const TABS = [
  { id: 'changes', label: 'Changes by risk' },
  { id: 'ledger', label: 'Ledger' },
  { id: 'hindsight', label: 'Hindsight' },
];

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const open = (key) => router.navigate(`/browse/${key}`);
const IssueLink = ({ k }) => (
  <button className="link issue-key" onClick={() => open(k)}>
    {k}
  </button>
);

/** Loads a resolver once per tab visit; `reload(payload)` re-fetches. */
function useResolver(name, active) {
  const [state, setState] = useState({ data: null, error: null, loading: false });
  const loaded = useRef(false);
  const load = (payload) => {
    setState((s) => ({ ...s, loading: true, error: null }));
    call(name, payload)
      .then((data) => setState({ data, error: null, loading: false }))
      .catch((e) => setState((s) => ({ ...s, error: e.message, loading: false })));
  };
  useEffect(() => {
    if (active && !loaded.current) {
      loaded.current = true;
      load();
    }
  }, [active]);
  return [state, load];
}

function Status({ state, what }) {
  if (state.error) return <div className="notice error">Couldn't load {what}: {state.error}</div>;
  if (!state.data) return <div className="muted small">Loading {what}…</div>;
  return null;
}

function Changes({ state }) {
  if (!state.data) return <Status state={state} what="changes" />;
  const { changes, limit } = state.data;
  if (!changes.length) return <p className="muted">No open changes in this project.</p>;
  const blocked = changes.filter((c) => c.verdict === 'blocked').length;
  return (
    <>
      <p className="muted small">
        {changes.length} open change{changes.length > 1 ? 's' : ''}
        {blocked ? `, ${blocked} blocked` : ''}. Riskiest first{changes.length >= limit ? ` (most recently updated ${limit} shown)` : ''}.
      </p>
      <ul className="radar-list">
        {changes.map((c) => (
          <li key={c.key} className="radar-row">
            <span className="radar-verdict">{c.error ? <span className="chip">Error</span> : <Verdict verdict={c.verdict} compact />}</span>
            <span className="radar-main">
              <span className="radar-title">
                <IssueLink k={c.key} /> {c.summary}
              </span>
              <span className="muted small">
                {c.error
                  ? c.error
                  : c.noArea
                    ? 'No area (component) set, so nothing to compare against.'
                    : c.top
                      ? `${c.top.level === 'must' ? 'Must fix' : 'Review'}: ${c.top.title}`
                      : 'Nothing the team already knows about this area.'}
                {c.acceptedCount ? ` · ${c.acceptedCount} accepted risk${c.acceptedCount > 1 ? 's' : ''}` : ''}
              </span>
            </span>
            {c.area && <span className="chip">{c.area}</span>}
          </li>
        ))}
      </ul>
    </>
  );
}

const KIND = { ack: 'Accepted risk', fix: 'Fixed', release: 'Released', lessons: 'Lessons', integrity: 'Tampered' };
const INTEGRITY = { tampered: 'Changed outside Precedent', unsigned: 'Unsigned' };

const days = (n) => `${n} day${n === 1 ? '' : 's'}`;

/** M13: what happened after an accepted risk shipped (incidents in the same area within 30 days of release). */
function Outcome({ o }) {
  if (!o.followedBy.length) return <span className="small muted">Shipped {fmtDate(o.releasedAt)}: no incident in this area within 30 days.</span>;
  return (
    <span className="small">
      <span className="chip chip-bit">Then</span>{' '}
      {o.followedBy.map((i, n) => (
        <React.Fragment key={i.key}>
          {n > 0 && '; '}
          <IssueLink k={i.key} /> {days(i.daysAfter)} after release{i.causedByThisChange ? ', caused by this change' : ' (same area, not linked as cause)'}
        </React.Fragment>
      ))}
    </span>
  );
}

function Ledger({ state }) {
  if (!state.data) return <Status state={state} what="the ledger" />;
  if (!state.data.length) return <p className="muted">Nothing recorded yet. Fixes, accepted risks and releases from the issue panel appear here.</p>;
  return (
    <>
      <p className="muted small">Every fix, accepted risk, release and approved lesson recorded by Precedent in this project, newest first. Precedent only appends, and signs every entry: anything edited outside Precedent is flagged. Accepted risks show any incident in the same area within 30 days of release.</p>
      <ul className="radar-list">
        {state.data.map((e, i) => (
          <li key={`${e.issueKey}-${e.at}-${i}`} className={`radar-row ${e.integrity === 'tampered' ? 'row-tampered' : ''}`}>
            <span className={`chip ledger-kind ledger-${e.kind}`}>{KIND[e.kind] ?? e.kind}</span>
            <span className="radar-main">
              <span className="radar-title">
                <IssueLink k={e.issueKey} /> {e.kind === 'release' ? `released while ${e.verdict === 'blocked' ? 'blocked' : e.verdict === 'care' ? 'flagged' : 'clear'}` : e.title}
              </span>
              {e.reason && <span className="small">“{e.reason}”</span>}
              {e.outcome && <Outcome o={e.outcome} />}
              <span className="muted small">
                {e.byName ?? 'Unknown'}
                {e.via ? ` via ${e.via}` : ''} · {fmtDate(e.at)}
              </span>
              {INTEGRITY[e.integrity] && (
                <span className={`small integrity-${e.integrity}`} title={e.integrityNote}>
                  {e.integrity === 'tampered' ? '⚠ ' : ''}{e.integrityNote ?? INTEGRITY[e.integrity]}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Hindsight({ state, onRerun }) {
  if (!state.data) return <Status state={state} what="the replay" />;
  const { caught, total, replays, skipped, at, trend, evaluation } = state.data;
  const trendEl = (
    <>
      {trend?.weeks?.length ? <RiskTrend trend={trend} /> : null}
      {evaluation ? <Scorecard evaluation={evaluation} IssueLink={IssueLink} /> : null}
    </>
  );
  if (!total)
    return (
      <>
        {trendEl}
        <p className="muted">No incidents are linked to changes in this project yet, so there is nothing to replay.</p>
      </>
    );
  return (
    <>
      {trendEl}
      <div className="hindsight-score">
        <span className="hindsight-num">
          {caught}/{total}
        </span>
        <span>
          <strong>Precedent would have flagged {caught} of {total} incident-causing changes</strong>
          <span className="muted small block">
            Each change is re-checked using only what was known the day it shipped: earlier incidents, postmortems and runbooks. Generic hygiene (rollback plan, owner) doesn't count.
          </span>
        </span>
      </div>
      <ul className="radar-list">
        {replays.map((r) => (
          <li key={r.incident.key} className={`replay ${r.caught ? 'replay-caught' : 'replay-missed'}`}>
            <div className="replay-head">
              <span className={`chip ${r.caught ? 'chip-caught' : 'chip-missed'}`}>{r.caught ? 'Would have flagged' : 'Missed'}</span>
              <span className="radar-title">
                <IssueLink k={r.incident.key} /> {r.incident.summary}
              </span>
            </div>
            <p className="muted small replay-sub">
              Caused by <IssueLink k={r.change.key} /> “{r.change.summary}”, shipped {fmtDate(r.change.releasedAt)}.
            </p>
            {r.caught ? (
              r.fired.map((f) => (
                <div key={f.title} className="replay-finding">
                  <span className="small">
                    <strong>{f.title}</strong> {f.detail}
                  </span>
                  {f.quotes.length > 0 && (
                    <ul className="quotes">
                      {f.quotes.map((q) => (
                        <li key={q}>“{q}”</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))
            ) : (
              <p className="small replay-finding">{r.missReason}</p>
            )}
            {r.approximations.length > 0 && (
              <details className="small muted">
                <summary>How this was reconstructed</summary>
                <ul>
                  {r.approximations.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </details>
            )}
          </li>
        ))}
      </ul>
      {skipped?.length > 0 && (
        <p className="muted small">
          Not replayed: {skipped.map((s) => `${s.incidentKey} (${s.reason.toLowerCase()})`).join(', ')}.
        </p>
      )}
      <div className="actions">
        <span className="muted small">Replayed {fmtDate(at)}.</span>
        <button className="btn btn-subtle" onClick={onRerun} disabled={state.loading}>
          {state.loading ? 'Replaying…' : 'Re-run replay'}
        </button>
      </div>
    </>
  );
}

export default function Radar() {
  const [tab, setTab] = useState('changes');
  const tabRefs = useRef({});
  const [changes] = useResolver('radarChanges', tab === 'changes');
  const [ledger] = useResolver('radarLedger', tab === 'ledger');
  const [replay, reloadReplay] = useResolver('radarReplay', tab === 'hindsight');

  const onKey = (e) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const next = e.key === 'ArrowRight' ? (i + 1) % TABS.length : e.key === 'ArrowLeft' ? (i - 1 + TABS.length) % TABS.length : null;
    if (next === null) return;
    setTab(TABS[next].id);
    tabRefs.current[TABS[next].id]?.focus();
  };

  return (
    <div className="pc radar">
      {/* Jira already renders the page title ("Release Radar"); no second heading */}
      <p className="muted small radar-intro">What the team already knows about every change in flight, who accepted which risk, and how Precedent would have done on past incidents.</p>
      <div role="tablist" aria-label="Release Radar" className="tabs" onKeyDown={onKey}>
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => (tabRefs.current[t.id] = el)}
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className={`tab ${tab === t.id ? 'tab-active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <section role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="radar-panel">
        {tab === 'changes' && <Changes state={changes} />}
        {tab === 'ledger' && <Ledger state={ledger} />}
        {tab === 'hindsight' && <Hindsight state={replay} onRerun={() => reloadReplay({ refresh: true })} />}
      </section>
    </div>
  );
}
