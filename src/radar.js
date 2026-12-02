import { runCheck } from './service.js';
import { gatherContext, searchJql, jqlQuote, SYNTH } from './data/gather.js';
import { jira, route } from './data/http.js';
import { getConfig, getLedger, getReplayCache, setReplayCache } from './store.js';
import { replayIncident, summariseReplays } from './engine/replay.js';
import { byRisk, changeRow, ledgerForProject, replayRow } from './engine/radar.js';

// Release Radar (project page): every open change by risk, the project's ledger, and Hindsight replay.
// All of it goes through the same runCheck/checkChange as the issue panel.

const MAX_CHANGES = 15; // ~6–8 REST calls per check, run in parallel: stays well inside the 25 s resolver limit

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

export async function radarLedger(projectKey) {
  return ledgerForProject(await getLedger(), projectKey).slice(0, 200);
}

/** When the change shipped: the labelled synthetic date on demo data, else Jira's resolution date. */
async function releasedAtOf(key) {
  const res = await jira.get(route`/rest/api/3/issue/${key}?fields=resolutiondate&properties=${SYNTH}`);
  return res.properties?.[SYNTH]?.releasedAt ?? res.fields?.resolutiondate ?? null;
}

/** Incidents whose cause (issue link or labelled synthetic property) is a change in this project. */
async function causedIncidents(projectKey) {
  const { incidentJql } = await getConfig();
  const issues = await searchJql(`(${incidentJql || 'labels = incident'}) ORDER BY created ASC`, ['summary', 'issuelinks'], [SYNTH], 100);
  const out = [];
  for (const i of issues) {
    const linked = (i.fields.issuelinks ?? []).filter((l) => /caus/i.test(l.type?.name ?? '')).map((l) => (l.inwardIssue ?? l.outwardIssue)?.key);
    const causes = [...new Set([...linked, ...(i.properties?.[SYNTH]?.causedBy ?? [])])].filter((k) => k?.startsWith(`${projectKey}-`));
    if (causes.length) out.push({ incidentKey: i.key, changeKey: causes[0] });
  }
  return out;
}

/** Hindsight: for each incident caused by a change here, would Precedent have flagged that change when it shipped? */
export async function radarReplay(projectKey, { refresh = false } = {}) {
  if (!refresh) {
    const cached = await getReplayCache(projectKey);
    if (cached) return cached;
  }
  const pairs = await causedIncidents(projectKey);
  const skipped = [];
  const rows = await Promise.all(
    [...new Set(pairs.map((p) => p.changeKey))].map(async (changeKey) => {
      const [ctx, releasedAt] = await Promise.all([gatherContext(changeKey), releasedAtOf(changeKey)]);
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
  const result = { at: new Date().toISOString(), caught, total, replays, skipped };
  await setReplayCache(projectKey, result);
  return result;
}
