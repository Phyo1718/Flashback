import { runCheck } from './service.js';
import { gatherContext, searchJql, jqlQuote, SYNTH, findIncidents } from './data/gather.js';
import { jira, route } from './data/http.js';
import { getConfig, getReplayCache, setReplayCache, verifiedLedger } from './store.js';
import { LEDGER_PROP } from './engine/ledger.js';
import { replayIncident, summariseReplays } from './engine/replay.js';
import { byRisk, changeRow, ledgerForProject, replayRow } from './engine/radar.js';
import { asOf } from './engine/context.js';
import { checkChange, DEFAULT_CONFIG } from './engine/checkChange.js';
import { buildTrend, lastRelease } from './engine/trend.js';
import { evaluate, acceptedOutcomes, releaseDateOf, OUTCOME_DAYS, whatIfWindows } from './engine/eval.js';
import { NOT_STALE_JQL } from './engine/labels.js';
import { buildTimeline, snapshotOf, fitResult, learnedFromFindings } from './engine/flashback.js';

// Release Radar (project page): every open change by risk, the project's ledger, and Hindsight replay.
// All of it goes through the same runCheck/checkChange as the issue panel.

const MAX_CHANGES = 15; // ~6–8 REST calls per check, run in parallel: stays well inside the 25 s resolver limit
const MAX_SHIPS = 25; // risk trend: most recently resolved changes; recorded ones cost no extra calls

export async function radarChanges(projectKey) {
  const jql = `project = ${jqlQuote(projectKey)} AND statusCategory != Done AND issuetype not in subTaskIssueTypes() AND ${NOT_STALE_JQL} ORDER BY updated DESC`;
  const issues = await searchJql(jql, ['summary'], [], MAX_CHANGES);
  const cache = new Map(); // shared area lookups across the batch
  const rows = await Promise.all(
    issues.map((i) =>
      runCheck(i.key, { cache })
        .then((r) => (r.incident ? null : changeRow(r)))
        .catch((e) => ({ key: i.key, summary: i.fields?.summary, verdict: null, mustCount: 0, openCount: 0, error: e.message })),
    ),
  );
  return { changes: byRisk(rows.filter(Boolean)), limit: MAX_CHANGES };
}

/**
 * Every ledger in the project via the indexed lastTs (jira:entityProperty). Runs asUser: only browsable issues.
 * Accepted risks on shipped changes carry their outcome (M13): incidents in the same area within 30 days of release.
 */
export async function radarLedger(projectKey) {
  const jql = `project = ${jqlQuote(projectKey)} AND precedentLedgerTs > 0 ORDER BY updated DESC`;
  const issues = await searchJql(jql, ['summary', 'resolutiondate', 'components', 'labels', 'status'], [LEDGER_PROP, SYNTH], 100);
  const perIssue = issues.map((i) => ({ issue: i, entries: verifiedLedger(i.key, i.properties?.[LEDGER_PROP]).entries }));
  const outcomes = await ledgerOutcomes(perIssue).catch((e) => (console.warn('ledger outcomes failed', e.message), new Map()));
  const entries = perIssue
    .flatMap(({ issue, entries: es }) => es.map((e) => ({ ...e, issueSummary: issue.fields?.summary ?? null })))
    .map((e) => (e.kind === 'ack' && outcomes.has(outcomeKey(e)) ? { ...e, outcome: outcomes.get(outcomeKey(e)) } : e))
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  return ledgerForProject(entries, projectKey).slice(0, 200);
}

const outcomeKey = (e) => `${e.issueKey}|${e.findingId}|${e.at}`;
const areaOfFields = (f) => f?.components?.[0]?.name ?? f?.labels?.find((l) => l.startsWith('area:'))?.slice(5) ?? null;

/** For acks on shipped changes: one incident search per area, then the pure join from engine/eval.js. */
async function ledgerOutcomes(perIssue) {
  const shipped = perIssue
    .filter(({ issue: i, entries }) => entries.some((e) => e.kind === 'ack') && (i.fields?.status?.statusCategory?.key === 'done' || lastRelease(entries)))
    .map(({ issue: i, entries }) => ({
      key: i.key,
      summary: i.fields?.summary ?? null,
      area: areaOfFields(i.fields),
      releasedAt: releaseDateOf({ recordedAt: lastRelease(entries)?.at, synthReleasedAt: i.properties?.[SYNTH]?.releasedAt, resolutiondate: i.fields?.resolutiondate }),
      ackEntries: entries.filter((e) => e.kind === 'ack'),
    }))
    .filter((c) => c.area && c.releasedAt);
  if (!shipped.length) return new Map();
  const config = await getConfig();
  const areas = [...new Set(shipped.map((c) => c.area))];
  const found = new Map(await Promise.all(areas.map(async (a) => [a, await findIncidents({ name: a }, config)])));
  const out = new Map();
  for (const r of acceptedOutcomes(shipped.map((c) => ({ ...c, areaIncidents: found.get(c.area) ?? [] })))) {
    out.set(outcomeKey({ issueKey: r.changeKey, ...r.ack }), { releasedAt: r.releasedAt, followedBy: r.followedBy });
  }
  return out;
}

/** When the change shipped: the labelled synthetic date on demo data, else Jira's resolution date. */
async function releasedAtOf(key) {
  const res = await jira.get(route`/rest/api/3/issue/${key}?fields=resolutiondate&properties=${SYNTH}`);
  return res.properties?.[SYNTH]?.releasedAt ?? res.fields?.resolutiondate ?? null;
}

/** Changes an incident was caused by: "caus…" issue links plus the labelled synthetic property. */
function causesOf(issue) {
  const linked = (issue.fields?.issuelinks ?? []).filter((l) => /caus/i.test(l.type?.name ?? '')).map((l) => (l.inwardIssue ?? l.outwardIssue)?.key);
  return [...new Set([...linked, ...(issue.properties?.[SYNTH]?.causedBy ?? [])])].filter(Boolean);
}

/** Incidents whose cause is a change in this project. */
async function causedIncidents(projectKey) {
  const { incidentJql } = await getConfig();
  const issues = await searchJql(`(${incidentJql || 'labels = incident'}) ORDER BY created ASC`, ['summary', 'issuelinks', 'created'], [SYNTH], 100);
  const out = [];
  for (const i of issues) {
    const causes = causesOf(i).filter((k) => k.startsWith(`${projectKey}-`));
    const synth = i.properties?.[SYNTH];
    if (causes.length) out.push({ incidentKey: i.key, changeKey: causes[0], summary: i.fields?.summary ?? null, occurredAt: synth?.occurredAt ?? i.fields?.created ?? null, synthetic: !!synth });
  }
  return out;
}

/** Hindsight for one incident (Rovo / MCP): would Flashback have flagged the change that caused it? */
export async function replayOne(incidentKey) {
  const issue = await jira.get(route`/rest/api/3/issue/${incidentKey}?fields=summary,issuelinks&properties=${SYNTH}`);
  const changeKey = causesOf(issue)[0];
  if (!changeKey) return { incidentKey, error: `${incidentKey} is not linked to the change that caused it ("is caused by"), so there is nothing to replay.` };
  const [ctx, releasedAt] = await Promise.all([gatherContext(changeKey), releasedAtOf(changeKey)]);
  const incident = ctx.incidents.find((i) => i.key === incidentKey);
  if (!ctx.area || !incident) return { incidentKey, changeKey, error: 'The incident and the change that caused it are not in the same area, so the replay has nothing to compare.' };
  if (!releasedAt) return { incidentKey, changeKey, error: `${changeKey} has no release date.` };
  return replayRow(replayIncident(ctx, incident, releasedAt));
}

/**
 * Every recently shipped change, with the verdict it had when it shipped. A signed release entry in the ledger is the
 * real verdict ("recorded"); otherwise re-check the change as of its release date ("reconstructed", like Hindsight).
 * Feeds the risk trend (M11) and the scorecard (M13): per-check data always comes from the as-of reconstruction,
 * because release entries from before M13 don't store findings.
 */
async function shippedPoints(projectKey, ctxOf) {
  const jql = `project = ${jqlQuote(projectKey)} AND statusCategory = Done AND issuetype not in subTaskIssueTypes() AND ${NOT_STALE_JQL} ORDER BY resolutiondate DESC`;
  const issues = await searchJql(jql, ['summary', 'resolutiondate'], [SYNTH, LEDGER_PROP], MAX_SHIPS);
  const points = await Promise.all(
    issues.map(async (i) => {
      const summary = i.fields?.summary ?? null;
      const entries = verifiedLedger(i.key, i.properties?.[LEDGER_PROP]).entries;
      const recorded = lastRelease(entries);
      const releasedAt = releaseDateOf({ recordedAt: recorded?.at, synthReleasedAt: i.properties?.[SYNTH]?.releasedAt, resolutiondate: i.fields?.resolutiondate });
      if (!releasedAt) return null;
      const ctx = await ctxOf(i.key).catch(() => null);
      if (!ctx && !recorded) return null;
      const ctxAt = ctx ? asOf(ctx, releasedAt) : null;
      const past = ctxAt ? checkChange(ctxAt) : null;
      return {
        key: i.key,
        summary,
        releasedAt,
        verdict: recorded?.verdict ?? past.verdict,
        source: recorded ? 'recorded' : 'reconstructed',
        checks: recorded?.checks ?? past?.findings.map((f) => f.checkId) ?? [],
        area: ctx?.area?.name ?? null,
        ackEntries: entries.filter((e) => e.kind === 'ack'),
        areaIncidents: (ctx?.incidents ?? []).map(({ key, summary: s, occurredAt, causedBy, serious }) => ({ key, summary: s, occurredAt, causedBy: causedBy ?? [], serious: !!serious })),
        // R2 time scrubber: the as-of map + findings, only where there is something to show (keeps the cache small)
        snapshot: past?.findings.length ? snapshotOf(ctxAt, past) : null,
        // R4 family tree: which past incidents this change was flagged because of
        learnedFrom: past ? learnedFromFindings(past.findings) : [],
        // R4 what-if: which checks fire as of the release day at each recent-incident window (ids only, small)
        fired: ctxAt ? whatIfGrid(ctxAt) : null,
        synthetic: !!i.properties?.[SYNTH],
      };
    }),
  );
  return points.filter(Boolean);
}

/** Everything the scorecard's what-if slider needs to recompute in the browser. */
function whatIfData(ships, pairs, synthetic, config = {}) {
  const windowDays = config.windowDays ?? DEFAULT_CONFIG.windowDays;
  const levels = { ...DEFAULT_CONFIG.levels, ...config.levels };
  const withGrid = ships.filter((s) => s.fired);
  return {
    windows: whatIfWindows(windowDays),
    defaultWindow: windowDays,
    levels,
    synthetic,
    limit: MAX_SHIPS,
    ships: withGrid.map(({ key, summary, releasedAt, fired }) => ({ key, summary, releasedAt, fired })),
    causes: pairs.filter((p) => withGrid.some((s) => s.key === p.changeKey)).map(({ incidentKey, changeKey }) => ({ incidentKey, changeKey })),
  };
}

/** Check ids that fire on an as-of context at each what-if window; levels and other settings stay as configured. */
function whatIfGrid(ctxAt) {
  const config = { ...DEFAULT_CONFIG, ...ctxAt.config, levels: { ...DEFAULT_CONFIG.levels, ...ctxAt.config?.levels } };
  return Object.fromEntries(whatIfWindows(config.windowDays).map((w) => [w, [...new Set(checkChange({ ...ctxAt, config: { ...config, windowDays: w } }).findings.map((f) => f.checkId))]]));
}

/** Hindsight: for each incident caused by a change here, would Flashback have flagged that change when it shipped? */
export async function radarReplay(projectKey, { refresh = false } = {}) {
  if (!refresh) {
    const cached = await getReplayCache(projectKey);
    if (cached?.evaluation?.whatIf && cached?.timeline) return cached; // older caches lack the scorecard / timeline / what-if: rebuild once
  }
  // one gatherContext per change, shared by the replay and the trend
  const ctxs = new Map();
  const cache = new Map();
  const ctxOf = (key) => {
    if (!ctxs.has(key)) ctxs.set(key, gatherContext(key, { cache }));
    return ctxs.get(key);
  };
  const [pairs, ships] = await Promise.all([causedIncidents(projectKey), shippedPoints(projectKey, ctxOf)]);
  const skipped = [];
  const rows = await Promise.all(
    [...new Set(pairs.map((p) => p.changeKey))].map(async (changeKey) => {
      const [ctx, releasedAt] = await Promise.all([ctxOf(changeKey), releasedAtOf(changeKey)]);
      return pairs
        .filter((p) => p.changeKey === changeKey)
        .map((p) => {
          const incident = ctx.incidents.find((i) => i.key === p.incidentKey);
          if (!ctx.area || !incident) return skipped.push({ ...p, reason: 'Incident and change are not in the same area' }) && null;
          if (!releasedAt) return skipped.push({ ...p, reason: 'Change has no release date' }) && null;
          return replayRow(replayIncident(ctx, incident, releasedAt));
        })
        .filter(Boolean);
    }),
  );
  const replays = rows.flat().sort((a, b) => (a.incident.occurredAt < b.incident.occurredAt ? -1 : 1));
  const { caught, total } = summariseReplays(replays);
  const incidents = replays.map((r) => ({ key: r.incident.key, summary: r.incident.summary, occurredAt: r.incident.occurredAt, changeKey: r.change.key }));
  const trend = buildTrend(ships, incidents, { now: new Date().toISOString() });
  const synthetic = ships.some((s) => s.synthetic) || pairs.some((p) => p.synthetic);
  const evaluation = { ...evaluate(ships, pairs, { synthetic, limit: MAX_SHIPS }), outcomes: acceptedOutcomes(ships), outcomeDays: OUTCOME_DAYS, whatIf: whatIfData(ships, pairs, synthetic, await getConfig()) };
  const timeline = buildTimeline(ships, replays, { now: new Date().toISOString() });
  const result = fitResult({ at: new Date().toISOString(), caught, total, replays, skipped, trend, evaluation, timeline });
  await setReplayCache(projectKey, result);
  return result;
}
