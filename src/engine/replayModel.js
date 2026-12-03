// Release Radar replay model: everything radarReplay computes once the data is gathered. Pure (no Forge imports), so
// the Forge resolver (src/radar.js) and the judge sandbox (sandbox/) run exactly the same code.

import { asOf } from './context.js';
import { checkChange, DEFAULT_CONFIG } from './checkChange.js';
import { evaluate, acceptedOutcomes, OUTCOME_DAYS, whatIfWindows } from './eval.js';
import { buildTrend, lastRelease } from './trend.js';
import { buildTimeline, snapshotOf, learnedFromFindings } from './flashback.js';
import { replayIncident, summariseReplays } from './replay.js';
import { replayRow } from './radar.js';

/** Check ids that fire on an as-of context at each what-if window; levels and other settings stay as configured. */
export function whatIfGrid(ctxAt) {
  const config = { ...DEFAULT_CONFIG, ...ctxAt.config, levels: { ...DEFAULT_CONFIG.levels, ...ctxAt.config?.levels } };
  return Object.fromEntries(whatIfWindows(config.windowDays).map((w) => [w, [...new Set(checkChange({ ...ctxAt, config: { ...config, windowDays: w } }).findings.map((f) => f.checkId))]]));
}

/**
 * One shipped change with the verdict it had when it shipped. A signed release entry in the ledger is the real
 * verdict ("recorded"); otherwise the change is re-checked as of its release date ("reconstructed").
 * @param i { key, summary, releasedAt, entries (verified ledger, newest first), ctx (gathered, or null), synthetic }
 */
export function shipPoint({ key, summary = null, releasedAt, entries = [], ctx = null, synthetic = false }) {
  const recorded = lastRelease(entries);
  if (!releasedAt || (!ctx && !recorded)) return null;
  const ctxAt = ctx ? asOf(ctx, releasedAt) : null;
  const past = ctxAt ? checkChange(ctxAt) : null;
  return {
    key,
    summary,
    releasedAt,
    verdict: recorded?.verdict ?? past.verdict,
    source: recorded ? 'recorded' : 'reconstructed',
    checks: recorded?.checks ?? past?.findings.map((f) => f.checkId) ?? [],
    area: ctx?.area?.name ?? null,
    ackEntries: entries.filter((e) => e.kind === 'ack'),
    areaIncidents: (ctx?.incidents ?? []).map(({ key: k, summary: s, occurredAt, causedBy, serious }) => ({ key: k, summary: s, occurredAt, causedBy: causedBy ?? [], serious: !!serious })),
    // R2 time scrubber: the as-of map + findings, only where there is something to show (keeps the cache small)
    snapshot: past?.findings.length ? snapshotOf(ctxAt, past) : null,
    // R4 family tree: which past incidents this change was flagged because of
    learnedFrom: past ? learnedFromFindings(past.findings) : [],
    // R4 what-if: which checks fire as of the release day at each recent-incident window (ids only, small)
    fired: ctxAt ? whatIfGrid(ctxAt) : null,
    synthetic,
  };
}

/** Replay rows for incidents caused by a change here. `ctxOf(key)` and `releasedAtOf(key)` are already resolved. */
export function replayRows(pairs, ctxOf, releasedAtOf) {
  const skipped = [];
  const rows = [];
  for (const p of pairs) {
    const ctx = ctxOf(p.changeKey);
    const releasedAt = releasedAtOf(p.changeKey);
    const incident = ctx?.incidents.find((i) => i.key === p.incidentKey);
    if (!ctx?.area || !incident) skipped.push({ ...p, reason: 'Incident and change are not in the same area' });
    else if (!releasedAt) skipped.push({ ...p, reason: 'Change has no release date' });
    else rows.push(replayRow(replayIncident(ctx, incident, releasedAt)));
  }
  return { replays: rows.sort((a, b) => (a.incident.occurredAt < b.incident.occurredAt ? -1 : 1)), skipped };
}

/** Everything the scorecard's what-if slider needs to recompute in the browser. */
export function whatIfData(ships, pairs, synthetic, config = {}, limit = null) {
  const windowDays = config.windowDays ?? DEFAULT_CONFIG.windowDays;
  const levels = { ...DEFAULT_CONFIG.levels, ...config.levels };
  const withGrid = ships.filter((s) => s.fired);
  return {
    windows: whatIfWindows(windowDays),
    defaultWindow: windowDays,
    levels,
    synthetic,
    limit,
    ships: withGrid.map(({ key, summary, releasedAt, fired }) => ({ key, summary, releasedAt, fired })),
    causes: pairs.filter((p) => withGrid.some((s) => s.key === p.changeKey)).map(({ incidentKey, changeKey }) => ({ incidentKey, changeKey })),
  };
}

/** The Radar replay result: Hindsight rows, risk trend, scorecard (+ outcomes, what-if) and the Flashback timeline. */
export function assembleReplay({ pairs, ships, replays, skipped = [], config = {}, limit = null, now = new Date().toISOString() }) {
  const { caught, total } = summariseReplays(replays);
  const incidents = replays.map((r) => ({ key: r.incident.key, summary: r.incident.summary, occurredAt: r.incident.occurredAt, changeKey: r.change.key }));
  const trend = buildTrend(ships, incidents, { now });
  const synthetic = ships.some((s) => s.synthetic) || pairs.some((p) => p.synthetic);
  const evaluation = { ...evaluate(ships, pairs, { synthetic, limit }), outcomes: acceptedOutcomes(ships), outcomeDays: OUTCOME_DAYS, whatIf: whatIfData(ships, pairs, synthetic, config, limit) };
  const timeline = buildTimeline(ships, replays, { now });
  return { at: now, caught, total, replays, skipped, trend, evaluation, timeline };
}
