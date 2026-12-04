import React, { useCallback, useEffect, useRef, useState } from 'react';
import { events, rovo, router, view } from '@forge/bridge';
import { call } from '../api.js';
import BlastMap from '../components/BlastMap.jsx';
import FindingCard from '../components/FindingCard.jsx';
import SeedRunner from '../components/SeedRunner.jsx';
import { Verdict, shippedCopy, verdictCopy } from '../components/Verdict.jsx';
import IncidentHistory, { RiskBefore } from '../components/IncidentHistory.jsx';
import LessonsWriter from '../components/LessonsWriter.jsx';
import { fmtDate } from '../format.js';
import { askPrompt, filterCounts, findingStatus, findingsForNode, matchesFilter, nodesForFinding } from '../mapLinks.js';

const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * Release Radar is a project page; Jira files app pages under "More". Link to it from the panel so it's one click
 * from the change. The path comes from this extension's own ids (localId = ari:…:extension/{appId}/{envId}/…).
 */
export function radarPath(context, issueKey) {
  const m = String(context?.localId ?? '').match(/extension\/([0-9a-f-]{36})\/([0-9a-f-]{36})\//);
  const project = String(issueKey ?? '').split('-')[0];
  return m && project ? `/jira/software/projects/${project}/apps/${m[1]}/${m[2]}` : null;
}

export default function Panel({ context }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null); // finding id or 'release'
  const [notice, setNotice] = useState(null);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [showMap, setShowMap] = useState(true);
  // Map ↔ findings link: a selected/hovered node highlights its findings; a hovered finding lights its nodes.
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState(null);
  const [hoverNode, setHoverNode] = useState(null);
  const [rovoOn, setRovoOn] = useState(false);
  useEffect(() => {
    // Hide "Ask Flashback why" where Rovo isn't available (not licensed, or turned off for the site).
    rovo.isEnabled().then(setRovoOn, () => setRovoOn(false));
  }, []);
  const [hoverFinding, setHoverFinding] = useState(null);
  const cardRefs = useRef({});

  const load = useCallback(async () => {
    try {
      setError(null);
      setResult(await call('getCheck'));
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    load();
    // Re-check when the issue changes in Jira (e.g. a watcher or subtask added elsewhere).
    const sub = events.on('JIRA_ISSUE_CHANGED', load);
    return () => sub.then((s) => s.unsubscribe());
  }, [load]);

  const act = async (id, fn) => {
    setBusy(id);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      // Plain words first, a way to retry, the raw message only on request.
      setNotice({ tone: 'error', text: "Couldn't save that. Jira may be slow or briefly unavailable.", detail: e.message, retry: () => act(id, fn) });
    } finally {
      setBusy(null);
    }
  };

  // Jira's own issue view (subtask list, linked issues) doesn't see our REST writes; ask it to reload.
  const refreshIssueView = () => setTimeout(() => Promise.resolve().then(() => view.refresh()).catch(() => {}), 1500);
  const onFix = (f) =>
    act(f.id, async () => {
      const { fixed, ...r } = await call('fixFinding', { findingId: f.id });
      setResult(r);
      setNotice({ tone: 'success', text: `${fixed}. Recorded in the risk ledger.` });
      if (f.fix.type === 'create-subtask' || f.fix.type === 'link-issues') refreshIssueView();
    });
  const onAck = (f, reason) =>
    act(f.id, async () => {
      setResult(await call('acknowledgeFinding', { findingId: f.id, reason }));
      setNotice({ tone: 'success', text: `Risk accepted: “${f.title}”. Recorded in the signed ledger with your name and reason.` });
    });
  const onRelease = () =>
    act('release', async () => {
      const r = await call('markReleased');
      setResult(r.result);
      setNotice(r.released ? { tone: 'success', text: `Moved to ${r.status}. Recorded in the risk ledger.` } : { tone: 'error', text: "Couldn't mark it as released.", detail: r.reason });
      // Jira's own status pill doesn't know we transitioned the issue; ask the issue view to reload.
      if (r.released) refreshIssueView();
    });

  if (error)
    return (
      <div className="pc">
        <div className="notice error" role="alert">
          Flashback couldn't check this change. Jira may be slow or briefly unavailable. <button className="link" onClick={load}>Try again</button>
          <details className="small error-detail"><summary>Details</summary>{error}</details>
        </div>
      </div>
    );
  if (!result) return <Skeleton />;
  // Same findings, explained in conversation by the Flashback Rovo agent (rules decide, AI explains).
  const onAsk = (prompt) =>
    rovo.open({ type: 'forge', agentName: 'Flashback', agentKey: 'flashback-agent', prompt }).catch((e) => setNotice({ tone: 'error', text: `Couldn't open Rovo: ${e.message}` }));

  if (result.incident) {
    const onLessonsSaved = (r) => {
      setResult(r.result);
      setNotice({ tone: 'success', text: `Saved ${r.items.length} lesson${r.items.length === 1 ? '' : 's'} to “${r.page.title}”. The next change in ${r.area} will be checked against them.` });
    };
    return (
      <div className="pc">
        {notice && <Notice n={notice} />}
        {result.lessons && <LessonsWriter key={result.lessons.page?.id ?? 'new'} incidentKey={result.issueKey} lessons={result.lessons} rovoOn={rovoOn} onAsk={onAsk} onSaved={onLessonsSaved} />}
        <RiskBefore items={result.riskBefore} />
        {result.history?.length ? (
          <IncidentHistory items={result.history} />
        ) : (
          <div className="empty">
            <div className="empty-title">No Flashback record for the cause yet</div>
            <p className="muted">Link this incident to the change that caused it ("is caused by"). If Flashback checked that change, you'll see who accepted which risk, and why.</p>
          </div>
        )}
      </div>
    );
  }
  if (result.noArea) return <>{result.history?.length > 0 && <div className="pc"><IncidentHistory items={result.history} /></div>}<NoArea onSeeded={load} /></>;

  const shown = result.findings.filter((f) => matchesFilter(findingStatus(f), filter));
  const open = shown.filter((f) => !f.acknowledged);
  const accepted = shown.filter((f) => f.acknowledged);
  const focusNode = hoverNode ?? selected;
  const focusIds = focusNode ? findingsForNode(focusNode, result.findings).map((f) => f.id) : [];
  // A node with no findings shouldn't grey out the whole list.
  const linked = focusIds.length ? new Set(focusIds) : null;
  const hidden = result.findings.length - shown.length;
  const mark = (f) => (linked ? (linked.has(f.id) ? 'linked' : 'unlinked') : '');

  const selectNode = (id, { tour = false } = {}) => {
    setSelected(id);
    if (!id) return;
    if (tour) {
      // During the tour keep the map in view; the linked findings are highlighted, not scrolled to.
      if (!matchesFilter(findingStatus(findingsForNode(id, result.findings)[0] ?? {}), filter)) setFilter('all');
      return;
    }
    // Scroll to the first linked finding; switch the filter back to All if it would be hidden.
    const first = findingsForNode(id, result.findings)[0];
    if (!first) return;
    if (!matchesFilter(findingStatus(first), filter)) setFilter('all');
    setTimeout(() => cardRefs.current[first.id]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
  };
  const lit = hoverFinding ? nodesForFinding(hoverFinding) : null;
  const done = result.issue.statusCategory === 'done';
  const s = result.searched;

  // Quiet when fine: one green line, nothing else to read.
  if (result.verdict === 'ready' && !result.findings.length) {
    return (
      <div className="pc">
        <IncidentHistory items={result.history} />
        <div className="quiet">
          <Verdict verdict="ready" compact />
          <span>Nothing in Jira, JSM or Confluence says this change is risky.</span>
          <span className="muted small">Checked {s.incidents} incidents, {s.pages} pages in {result.map.area.name}.</span>
        </div>
      </div>
    );
  }

  return (
    <div className="pc">
      <header className="head">
        <Verdict verdict={done ? 'shipped' : result.verdict} />
        <div className="head-text">
          <div className="head-title">{done ? shippedCopy(result) : verdictCopy(result)}</div>
          <div className="muted small">
            Searched {n(s.issues, 'issue')}, {n(s.incidents, 'incident')}, {n(s.pages, 'page')} and {n(s.people, 'person', 'people')} around <strong>{result.map.area.name}</strong>
          </div>
        </div>
        <div className="head-actions">
          {rovoOn && !done && askPrompt(result) && (
            <button className="btn btn-subtle btn-ask" onClick={() => onAsk(askPrompt(result))}>Ask Flashback why</button>
          )}
          <button className="link small" onClick={() => setShowMap((v) => !v)}>{showMap ? 'Hide map' : 'Show map'}</button>
        </div>
      </header>

      <IncidentHistory items={result.history} />

      {showMap && (
        <BlastMap
          result={result}
          filter={filter}
          onFilter={(id) => { setFilter(id); setSelected(null); }}
          counts={filterCounts(result.findings)}
          selected={selected}
          onSelect={selectNode}
          lit={lit}
          onHoverNode={setHoverNode}
        />
      )}

      {notice && <Notice n={notice} />}

      <IntegrityBanner integrity={result.integrity} />

      <section className="findings">
        {open.map((f) => (
          <FindingCard
            key={f.id}
            ref={(el) => (cardRefs.current[f.id] = el)}
            finding={f}
            mark={mark(f)}
            onHover={setHoverFinding}
            busy={busy === f.id}
            locked={!!busy}
            onFix={onFix}
            onAck={onAck}
          />
        ))}
        {hidden > 0 && (
          <p className="muted small">
            {n(hidden, 'finding')} hidden by the filter. <button className="link small" onClick={() => setFilter('all')}>Show all</button>
          </p>
        )}
      </section>

      {accepted.length > 0 && (
        <section className="accepted">
          <h3 className="section-title">Accepted risks</h3>
          {accepted.map((f) => (
            <div
              key={f.id}
              ref={(el) => (cardRefs.current[f.id] = el)}
              className={`accepted-row ${mark(f)}`}
              tabIndex={0}
              onMouseEnter={() => setHoverFinding(f)}
              onMouseLeave={() => setHoverFinding(null)}
              onFocus={() => setHoverFinding(f)}
              onBlur={() => setHoverFinding(null)}
            >
              <span className="dot accepted-dot" />
              <div>
                <div>{f.title}</div>
                <div className="muted small">
                  Accepted by <strong>{f.acknowledged.byName}</strong> on {fmtDate(f.acknowledged.at)}: “{f.acknowledged.reason}”
                </div>
              </div>
            </div>
          ))}
        </section>
      )}

      <footer className="foot">
        {done ? (
          <span className="muted small">This change is already {result.issue.status}.</span>
        ) : (
          <>
            {confirmRelease ? (
              <span className="release-confirm" role="group" aria-label="Confirm release">
                <span className="small">Move {result.issue.key} to Done and record the verdict in the ledger?</span>
                <button className="btn btn-primary" onClick={() => { setConfirmRelease(false); onRelease(); }}>Release</button>
                <button className="btn btn-subtle" onClick={() => setConfirmRelease(false)}>Cancel</button>
              </span>
            ) : (
              <button className="btn btn-primary" onClick={() => setConfirmRelease(true)} disabled={!!busy || result.verdict === 'blocked'}>
                {busy === 'release' ? 'Releasing…' : 'Mark as released…'}
              </button>
            )}
            {result.verdict === 'blocked' && <span className="small st-text-must">Fix or resolve the must-fix items first.</span>}
          </>
        )}
        <span className="muted small foot-note">Every fix and accepted risk is recorded with a name and a reason.</span>
        {radarPath(context, result.issue.key) && (
          <button className="link small foot-radar" onClick={() => router.navigate(radarPath(context, result.issue.key))}>
            Replay this project’s incident history in Release Radar →
          </button>
        )}
      </footer>
    </div>
  );
}

/** Stored acceptances that failed signature checks were left out of the verdict: say so, loudly. */
function IntegrityBanner({ integrity }) {
  if (integrity?.status === 'off') return <p className="muted small">Integrity checks are off: the ledger key isn't configured, so accepted risks aren't verified.</p>;
  if (!integrity?.ignored?.length) return null;
  const n = integrity.ignored.length;
  return (
    <div className="notice error integrity-banner" role="alert">
      <strong>{n} accepted risk{n > 1 ? 's were' : ' was'} changed outside Flashback.</strong> The verdict ignores {n > 1 ? 'them' : 'it'}.
      <ul className="integrity-list">
        {integrity.ignored.map((x) => (
          <li key={x.findingId}>
            “{x.title ?? x.findingId}”{x.byName ? `, claimed by ${x.byName}` : ''}: {x.status === 'unsigned' ? 'no Flashback signature' : 'edited after it was signed'}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="pc" aria-busy="true">
      <div className="head">
        <div className="sk sk-chip" />
        <div className="head-text"><div className="sk sk-line" /><div className="sk sk-line short" /></div>
      </div>
      <div className="muted small scanning">Flashing back through Jira, JSM and Confluence…</div>
    </div>
  );
}

function NoArea({ onSeeded }) {
  return (
    <div className="pc">
      <div className="empty">
        <div className="empty-title">This change isn't mapped to an area yet</div>
        <p className="muted">
          Flashback finds history by area: add a <strong>component</strong> to this issue, or a label like <code>area:checkout-api</code>. Admins can map whole projects in
          Flashback settings.
        </p>
        <details>
          <summary>New here? Load the demo scenario</summary>
          <p className="muted small">Creates Stagedoor, a fictional concert-ticketing team: two projects, incidents, runbooks and postmortems, all labelled as demo data.</p>
          <SeedRunner onDone={(s) => s.heroKey && router.navigate(`/browse/${s.heroKey}`)} />
        </details>
      </div>
    </div>
  );
}

function Notice({ n }) {
  return (
    <div className={`notice ${n.tone}`} role={n.tone === 'error' ? 'alert' : 'status'}>
      {n.text}
      {n.retry && <> <button className="link" onClick={n.retry}>Try again</button></>}
      {n.detail && <details className="small error-detail"><summary>Details</summary>{n.detail}</details>}
    </div>
  );
}
