import React, { useEffect, useRef, useState } from 'react';
import { router } from '@forge/bridge';
import { call } from '../api.js';
import { Verdict } from '../components/Verdict.jsx';
import { RiskTrend } from '../components/RiskTrend.jsx';
import { Scorecard } from '../components/Scorecard.jsx';
import { Scrubber } from '../components/Scrubber.jsx';
import { Receipts } from '../components/Receipts.jsx';
import { FamilyTree } from '../components/FamilyTree.jsx';

// Release Radar (project page): open changes by risk, the project's ledger, and Hindsight replay.
const TABS = [
  { id: 'hindsight', label: 'Flashback' },
  { id: 'loop', label: 'Learning loop' },
  { id: 'changes', label: 'Changes by risk' },
  { id: 'ledger', label: 'Ledger' },
  { id: 'accuracy', label: 'Accuracy' },
];

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const open = (key) => router.navigate(`/browse/${key}`);
const IssueLink = ({ k }) => (
  <button className="link issue-key" onClick={() => open(k)}>
    {k}
  </button>
);

/** Loads a resolver once, as soon as `active` is true; `reload(payload)` re-fetches. */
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

function Status({ state, what, onRetry }) {
  if (state.error)
    return (
      <div className="notice error" role="alert">
        Couldn't load {what}. Jira may be slow or briefly unavailable.{' '}
        {onRetry && <button className="link" onClick={() => onRetry()}>Try again</button>}
        <details className="small error-detail"><summary>Details</summary>{state.error}</details>
      </div>
    );
  if (!state.data) return <div className="muted small">Loading {what}…</div>;
  return null;
}

function Changes({ state, onRetry }) {
  if (!state.data) return <Status state={state} what="changes" onRetry={onRetry} />;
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
const RELEASED_AS = { ready: 'Ready', care: 'Ship with care', blocked: 'Blocked' };
const INTEGRITY = { tampered: 'Changed outside Flashback', unsigned: 'Unsigned' };

const days = (n) => `${n} day${n === 1 ? '' : 's'}`;

/** M13: what happened after an accepted risk shipped (incidents in the same area within 30 days of release). */
function Outcome({ o }) {
  if (!o.followedBy.length) return <span className="small muted">Shipped {fmtDate(o.releasedAt)} · no incident within 30 days</span>;
  return (
    <span className="small">
      <span className="chip chip-bit">Then</span>{' '}
      {o.followedBy.map((i, n) => (
        <React.Fragment key={i.key}>
          {n > 0 && '; '}
          <IssueLink k={i.key} /> {days(i.daysAfter)} later{' '}
          <span className={i.causedByThisChange ? 'chip chip-bit' : 'chip'}>{i.causedByThisChange ? 'caused by this change' : 'same area'}</span>
        </React.Fragment>
      ))}
    </span>
  );
}

function Ledger({ state, onRetry }) {
  if (!state.data) return <Status state={state} what="the ledger" onRetry={onRetry} />;
  if (!state.data.length) return <p className="muted">Nothing recorded yet. Fixes, accepted risks and releases from the issue panel appear here.</p>;
  return (
    <>
      <Receipts entries={state.data} IssueLink={IssueLink} />
      <h3 className="section-title ledger-title">Full ledger</h3>
      <p className="muted small">Newest first. Every entry is signed; anything edited outside Flashback is flagged.</p>
      <ul className="radar-list">
        {state.data.map((e, i) => (
          <li key={`${e.issueKey}-${e.at}-${i}`} className={`radar-row ${e.integrity === 'tampered' ? 'row-tampered' : ''}`}>
            <span className={`chip ledger-kind ledger-${e.kind}`}>{KIND[e.kind] ?? e.kind}</span>
            <span className="radar-main">
              <span className="radar-title">
                <IssueLink k={e.issueKey} /> {e.kind === 'release' ? `released as ${RELEASED_AS[e.verdict] ?? e.verdict}` : e.title}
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

function Hindsight({ state, onRerun, openChanges }) {
  if (!state.data) return <Status state={state} what="the replay" onRetry={() => onRerun()} />;
  const { caught, total, replays, skipped, at, trend, evaluation, timeline } = state.data;
  const scrubber = timeline?.events?.length ? <Scrubber timeline={timeline} IssueLink={IssueLink} openChanges={openChanges} /> : null;
  const rerun = (
    <div className="actions">
      <span className="muted small">
        Replay saved {fmtDate(at)}, so this page opens fast. A release updates it; refresh after new incidents or lessons.
      </span>
      <button className="btn btn-subtle" onClick={onRerun} disabled={state.loading}>
        {state.loading ? 'Replaying…' : 'Refresh replay'}
      </button>
    </div>
  );
  const more = (
    <>
      {trend?.weeks?.length ? (
        <details className="trend-more">
          <summary>Risk at ship, week by week</summary>
          <RiskTrend trend={trend} />
        </details>
      ) : null}
    </>
  );
  if (!total)
    return (
      <>
        {scrubber}
        <p className="muted">No incidents are linked to changes in this project yet, so there is nothing to replay.</p>
        {more}
        {rerun}
      </>
    );
  return (
    <>
      {scrubber}
      <details className="trend-more">
        <summary>Each incident, case by case ({caught} of {total} warned)</summary>
        <p className="muted small">Counting only past incidents, postmortems and runbooks known on the day each change shipped.</p>
      <ul className="radar-list">
        {replays.map((r) => (
          <li key={r.incident.key} className={`replay ${r.caught ? 'replay-caught' : 'replay-missed'}`}>
            <div className="replay-head">
              <span className={`chip ${r.caught ? 'chip-caught' : 'chip-missed'}`}>{r.caught ? 'Would have flagged' : 'Missed'}</span>
              <span className="radar-title">
                <IssueLink k={r.incident.key} /> {r.incident.summary}
              </span>
            </div>
            <p className="small replay-sub">
              {r.caught ? <strong>{r.fired.map((f) => f.title).join(' · ')}</strong> : r.missReason}
            </p>
            <p className="muted small replay-sub">
              Caused by <IssueLink k={r.change.key} /> {r.change.summary} · shipped {fmtDate(r.change.releasedAt)}
            </p>
            {(r.caught || r.approximations.length > 0) && (
              <details className="small replay-more">
                <summary>Details</summary>
                {r.caught &&
                  r.fired.map((f) => (
                    <div key={f.title} className="replay-finding">
                      <span>{f.detail}</span>
                      {f.quotes.length > 0 && (
                        <ul className="quotes">
                          {f.quotes.map((q) => (
                            <li key={q}>“{q}”</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                {r.approximations.length > 0 && (
                  <>
                    <span className="muted block">How this was reconstructed:</span>
                    <ul className="muted">
                      {r.approximations.map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  </>
                )}
              </details>
            )}
          </li>
        ))}
      </ul>
      </details>
      {skipped?.length > 0 && (
        <p className="muted small">
          Not replayed: {skipped.map((s) => `${s.incidentKey} (${s.reason.toLowerCase()})`).join(', ')}.
        </p>
      )}
      {more}
      {rerun}
    </>
  );
}

/** R4: incident family tree from the cached replay timeline plus the open changes (no extra fetch). */
function LearningLoop({ state, openChanges, openPending, onRetry }) {
  if (!state.data) return <Status state={state} what="the learning loop" onRetry={onRetry} />;
  const { timeline } = state.data;
  if (!timeline?.events?.length) return <p className="muted">Nothing has shipped yet, so there is no history to trace.</p>;
  return (
    <FamilyTree timeline={timeline} openChanges={openChanges} openPending={openPending} IssueLink={IssueLink} onOpen={open} />
  );
}

/** How accurate Flashback is on this project (same cached replay as the Flashback tab). */
function Accuracy({ state, onRetry }) {
  if (!state.data) return <Status state={state} what="the scorecard" onRetry={onRetry} />;
  const { evaluation, caught, total } = state.data;
  if (!evaluation) return <p className="muted">No shipped changes to score yet.</p>;
  return <Scorecard evaluation={evaluation} IssueLink={IssueLink} hindsight={total ? { caught, total } : null} />;
}

export default function Radar() {
  const [tab, setTab] = useState('hindsight');
  const tabRefs = useRef({});
  // All three load in parallel on open, so switching tabs is instant instead of a fresh wait each time.
  const [changes, reloadChanges] = useResolver('radarChanges', true);
  const [ledger, reloadLedger] = useResolver('radarLedger', true);
  const [replay, reloadReplay] = useResolver('radarReplay', true);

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
      <p className="muted small radar-intro">Replay your incident history, then see every open change by risk and who accepted which risk.</p>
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
        {tab === 'changes' && <Changes state={changes} onRetry={reloadChanges} />}
        {tab === 'ledger' && <Ledger state={ledger} onRetry={reloadLedger} />}
        {tab === 'loop' && <LearningLoop state={replay} openChanges={changes.data?.changes ?? []} openPending={!changes.data && !changes.error} onRetry={() => reloadReplay({ refresh: true })} />}
        {tab === 'accuracy' && <Accuracy state={replay} onRetry={() => reloadReplay({ refresh: true })} />}
        {tab === 'hindsight' && <Hindsight state={replay} onRerun={() => reloadReplay({ refresh: true })} openChanges={changes.data?.changes ?? []} />}
      </section>
    </div>
  );
}
