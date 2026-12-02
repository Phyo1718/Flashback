import { runCheck } from './service.js';
import { gatherContext, searchJql, jqlQuote, SYNTH } from './data/gather.js';
import { jira, route } from './data/http.js';
import { getConfig, getReplayCache, setReplayCache, verifiedLedger } from './store.js';
import { LEDGER_PROP } from './engine/ledger.js';
import { replayIncident, summariseReplays } from './engine/replay.js';
import { byRisk, changeRow, ledgerForProject, replayRow } from './engine/radar.js';
import { asOf } from './engine/context.js';
import { checkChange } from './engine/checkChange.js';
import { buildTrend, lastRelease } from './engine/trend.js';

// Release Radar (project page): every open change by risk, the project's ledger, and Hindsight replay.
// All of it goes through the same runCheck/checkChange as the issue panel.

const MAX_CHANGES = 15; // ~6–8 REST calls per check, run in parallel: stays well inside the 25 s resolver limit
const MAX_SHIPS = 25; // risk trend: most recently resolved changes; recorded ones cost no extra calls

export async function radarChanges(projectKey) {
  const jql = `project = ${jqlQuote(projectKey)} AND statusCategory != Done AND issuetype not in subTaskIssueTypes() AND (labels is EMPTY OR labels != "precedent-stale") ORDER BY updated DESC`;
  const issues = await searchJql(jql, ['summary'], [], MAX_CHANGES);
  const rows = await Promise.all(
    issues.map((i) =>
      runCheck(i.key)
        .then((r) => (r.incident ? null : changeRow(r)))
        .catch((e) => ({ key: i.key, summary: i.fields?.summary, verdict: null, mustCount: 0, openCount: 0, error: e.message })),
    ),
  );
  return { changes: byRisk(rows.filter(Boolean)), limit: MAX_CHANGES };
}

/** Every ledger in the project via the indexed lastTs (jira:entityProperty). Runs asUser: only browsable issues. */
export async function radarLedger(projectKey) {
  const jql = `project = ${jqlQuote(projectKey)} AND precedentLedgerTs > 0 ORDER BY updated DESC`;
  const issues = await searchJql(jql, ['summary'], [LEDGER_PROP], 100);
  const entries = issues.flatMap((i) => verifiedLedger(i.key, i.properties?.[LEDGER_PROP]).entries).sort((a, b) => (a.at < b.at ? 1 : -1));
  return ledgerForProject(entries, projectKey).slice(0, 200);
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
  const issues = await searchJql(`(${incidentJql || 'labels = incident'}) ORDER BY created ASC`, ['summary', 'issuelinks'], [SYNTH], 100);
  const out = [];
  for (const i of issues) {
    const causes = causesOf(i).filter((k) => k.startsWith(`${projectKey}-`));
    if (causes.length) out.push({ incidentKey: i.key, changeKey: causes[0] });
  }
  return out;
}

/** Hindsight for one incident (Rovo / MCP): would Precedent have flagged the change that caused it? */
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
 * Risk trend points: the verdict each shipped change had when it shipped. A signed release entry in the ledger is the
 * real verdict ("recorded"); otherwise re-check the change as of its release date ("reconstructed", like Hindsight).
 */
async function shippedPoints(projectKey, ctxOf) {
  const jql = `project = ${jqlQuote(projectKey)} AND statusCategory = Done AND issuetype not in subTaskIssueTypes() AND (labels is EMPTY OR labels != "precedent-stale") ORDER BY resolutiondate DESC`;
  const issues = await searchJql(jql, ['summary', 'resolutiondate'], [SYNTH, LEDGER_PROP], MAX_SHIPS);
  const points = await Promise.all(
    issues.map(async (i) => {
      const summary = i.fields?.summary ?? null;
      const recorded = lastRelease(verifiedLedger(i.key, i.properties?.[LEDGER_PROP]).entries);
      if (recorded) return { key: i.key, summary, releasedAt: recorded.at, verdict: recorded.verdict, source: 'recorded' };
      const releasedAt = i.properties?.[SYNTH]?.releasedAt ?? i.fields?.resolutiondate;
      if (!releasedAt) return null;
      const ctx = await ctxOf(i.key).catch(() => null);
      if (!ctx) return null;
      return { key: i.key, summary, releasedAt, verdict: checkChange(asOf(ctx, releasedAt)).verdict, source: 'reconstructed' };
    }),
  );
  return points.filter(Boolean);
}

/** Hindsight: for each incident caused by a change here, would Precedent have flagged that change when it shipped? */
export async function radarReplay(projectKey, { refresh = false } = {}) {
  if (!refresh) {
    const cached = await getReplayCache(projectKey);
    if (cached?.trend) return cached; // caches from before M11 have no trend: rebuild once
  }
  // one gatherContext per change, shared by the replay and the trend
  const ctxs = new Map();
  const ctxOf = (key) => {
    if (!ctxs.has(key)) ctxs.set(key, gatherContext(key));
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
  const result = { at: new Date().toISOString(), caught, total, replays, skipped, trend };
  await setReplayCache(projectKey, result);
  return result;
}
