// Evaluation scorecard (M13): how accurate is Flashback on this project, and what happened after risks were accepted?
// Pure (no Forge imports), unit-tested from test/eval.test.js.
//
// Unit of evaluation = one shipped change. "Flagged" = verdict care or blocked when it shipped (same rule as the risk
// trend): the recorded verdict from a signed release entry, else the as-of reconstruction. "Caused an incident" = an
// incident names it as its cause (issue link or labelled synthetic property). Per-check numbers use the findings the
// as-of reconstruction raised, because older release entries don't store findings.

import { CHECK_META } from './checks.js';
import { verdictOf } from './checkChange.js';

export const FLAGGED = new Set(['care', 'blocked']);
export const OUTCOME_DAYS = 30; // accepted risk → incident in the same area within this many days of release
const DAY = 864e5;

const pct = (k, n) => (n ? Math.round((100 * k) / n) : null);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const brief = (s) => ({ key: s.key, summary: s.summary ?? null, verdict: s.verdict, source: s.source });

/** When a change shipped: the signed release entry, else the labelled synthetic date, else Jira's resolution date. */
export function releaseDateOf({ recordedAt = null, synthReleasedAt = null, resolutiondate = null } = {}) {
  return recordedAt ?? synthReleasedAt ?? resolutiondate ?? null;
}

/** Acceptances the ledger can vouch for (tampered entries never count, same rule as acks and the trend). */
export const trustedAcks = (entries = []) => entries.filter((e) => e.kind === 'ack' && e.integrity !== 'tampered');

const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/** Incidents in the change's area that started after it shipped, within OUTCOME_DAYS. */
export function incidentsAfter(releasedAt, incidents = [], days = OUTCOME_DAYS) {
  if (!releasedAt) return [];
  const t0 = Date.parse(releasedAt);
  return incidents
    .filter((i) => i.occurredAt && Date.parse(i.occurredAt) > t0 && Date.parse(i.occurredAt) <= t0 + days * DAY)
    .sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : 1));
}

const ackOut = ({ findingId, title, level, reason, byName, at, via, integrity }) => ({ findingId, title, level, reason, byName, at, via: via ?? null, unsigned: integrity === 'unsigned' });

/**
 * Accepted-risk outcomes: every trusted acceptance on a shipped change, joined with incidents in the same area within
 * OUTCOME_DAYS after release. Same area within a window is correlation; `causedByThisChange` says when it is cause.
 * @param changes [{ key, summary, area, releasedAt, ackEntries[], areaIncidents[{ key, summary, occurredAt, causedBy[] }] }]
 */
export function acceptedOutcomes(changes = []) {
  const rows = [];
  for (const c of changes) {
    if (!c?.releasedAt) continue;
    const after = incidentsAfter(c.releasedAt, c.areaIncidents).map((i) => ({
      key: i.key,
      summary: i.summary ?? null,
      occurredAt: i.occurredAt,
      daysAfter: daysBetween(c.releasedAt, i.occurredAt),
      causedByThisChange: (i.causedBy ?? []).includes(c.key),
    }));
    // only risks accepted before the release have an outcome; accepting after it shipped judged nothing
    for (const a of trustedAcks(c.ackEntries).filter((x) => !x.at || x.at <= c.releasedAt)) {
      rows.push({ changeKey: c.key, summary: c.summary ?? null, area: c.area ?? null, releasedAt: c.releasedAt, ack: ackOut(a), followedBy: after });
    }
  }
  return rows.sort((a, b) => (a.releasedAt < b.releasedAt ? 1 : -1));
}

/**
 * Incident side of the same join: acceptances on changes in the incident's area that shipped in the OUTCOME_DAYS
 * before it. @param incident { key, occurredAt }  @param changes as for acceptedOutcomes
 */
export function acceptedBefore(incident, changes = []) {
  if (!incident?.occurredAt) return [];
  return acceptedOutcomes(changes)
    .filter((r) => r.followedBy.some((i) => i.key === incident.key))
    .map(({ followedBy, ...r }) => {
      const hit = followedBy.find((i) => i.key === incident.key);
      return { ...r, daysBefore: hit.daysAfter, causedThisIncident: hit.causedByThisChange };
    });
}

/**
 * @param ships  [{ key, summary, releasedAt, verdict, source, checks[] }]   one per change (latest first is fine)
 * @param causes [{ incidentKey, changeKey, summary?, occurredAt? }]         incidents and the change that caused them
 * @param opts   { synthetic, limit }  synthetic → numbers are labelled "on demo data"; limit = how many ships were looked at
 */
export function evaluate(ships = [], causes = [], { synthetic = false, limit = null } = {}) {
  const byKey = new Map();
  for (const s of ships) if (s?.key && s.verdict && !byKey.has(s.key)) byKey.set(s.key, s);
  const list = [...byKey.values()];

  const inScope = causes.filter((c) => byKey.has(c.changeKey));
  const outOfScope = causes.filter((c) => !byKey.has(c.changeKey)).map((c) => c.incidentKey);
  const incidentsOf = new Map();
  for (const c of inScope) incidentsOf.set(c.changeKey, [...(incidentsOf.get(c.changeKey) ?? []), { key: c.incidentKey, summary: c.summary ?? null, occurredAt: c.occurredAt ?? null }]);

  const cell = { tp: [], fp: [], fn: [], tn: [] };
  for (const s of list) {
    const flagged = FLAGGED.has(s.verdict);
    const caused = incidentsOf.has(s.key);
    const row = { ...brief(s), incidents: incidentsOf.get(s.key) ?? [] };
    cell[flagged ? (caused ? 'tp' : 'fp') : caused ? 'fn' : 'tn'].push(row);
  }

  // recall per incident ("caught 4 of 5"), precision per flagged release
  const caughtIncidents = inScope.filter((c) => FLAGGED.has(byKey.get(c.changeKey).verdict));
  const flaggedCount = cell.tp.length + cell.fp.length;
  const recall = { caught: caughtIncidents.length, total: inScope.length, pct: pct(caughtIncidents.length, inScope.length) };
  const precision = { causedIncident: cell.tp.length, flagged: flaggedCount, pct: pct(cell.tp.length, flaggedCount) };

  // per check: on how many ships it fired, and how many of those went on to cause an incident
  const perCheck = new Map();
  for (const s of list) {
    for (const id of new Set(s.checks ?? [])) {
      const r = perCheck.get(id) ?? { checkId: id, name: CHECK_META[id]?.name ?? id, hits: [], noise: [] };
      (incidentsOf.has(s.key) ? r.hits : r.noise).push({ ...brief(s), incidents: incidentsOf.get(s.key) ?? [] });
      perCheck.set(id, r);
    }
  }
  const checks = [...perCheck.values()]
    .map((r) => ({ ...r, fired: r.hits.length + r.noise.length, precisionPct: pct(r.hits.length, r.hits.length + r.noise.length), onlyNoise: r.hits.length === 0 }))
    .sort((a, b) => b.hits.length - a.hits.length || b.fired - a.fired || a.checkId.localeCompare(b.checkId));

  const missed = cell.fn.map((s) => ({ ...s, checks: byKey.get(s.key).checks ?? [] }));
  const summary = { ships: list.length, limit, flagged: flaggedCount, recall, precision, outOfScope, synthetic, reconstructed: list.filter((s) => s.source === 'reconstructed').length };
  return { matrix: cell, recall, precision, checks, missed, summary, text: describe(summary) };
}

function describe(s) {
  if (!s.ships) return 'Nothing has shipped yet, so there is nothing to evaluate.';
  const scope = `the last ${plural(s.ships, 'shipped change')}${s.synthetic ? ' (demo data)' : ''}`;
  const parts = [];
  parts.push(s.recall.total ? `Caught ${s.recall.caught} of ${plural(s.recall.total, 'incident')} (recall ${s.recall.pct}%)` : 'No incident was caused by these changes, so recall is not measurable');
  parts.push(s.precision.flagged ? `of ${plural(s.precision.flagged, 'flagged release')}, ${s.precision.causedIncident} caused an incident (precision ${s.precision.pct}%)` : 'nothing was flagged');
  const tail = [];
  if (s.reconstructed) tail.push(`${s.reconstructed} verdict${s.reconstructed === 1 ? ' is' : 's are'} reconstructed as of the release date`);
  if (s.outOfScope.length) tail.push(`${plural(s.outOfScope.length, 'incident')} caused by older changes ${s.outOfScope.length === 1 ? 'is' : 'are'} outside this window`);
  return `On ${scope}: ${parts.join('; ')}.${tail.length ? ` ${tail.join('; ')}.` : ''}`;
}

/** "Recent incident" windows the what-if slider offers (days). The cache stores which checks fire at each one. */
export const WHAT_IF_WINDOWS = [30, 60, 90, 180, 365];
/** The slider's stops: the standard windows plus the project's own setting. */
export const whatIfWindows = (configured) => [...new Set([...WHAT_IF_WINDOWS, configured].filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);

/**
 * What-if (R4): recompute the scorecard with a different recent-incident window and some checks switched off, from
 * the checks each shipped change fired at each window (precomputed as of its release day). No fetch, no re-check.
 * Every verdict here is the as-of reconstruction, so a recorded release verdict is not used.
 * @param data { ships: [{ key, summary, releasedAt, fired: { [windowDays]: checkId[] } }], causes, levels, synthetic, limit }
 * @param opts { windowDays, off: checkId[] }
 */
export function whatIf(data, { windowDays, off = [] } = {}) {
  const skip = new Set(off);
  const ships = (data?.ships ?? []).map((s) => {
    const fired = s.fired?.[windowDays] ?? s.fired?.[data.defaultWindow] ?? [];
    return {
      key: s.key,
      summary: s.summary,
      releasedAt: s.releasedAt,
      source: 'reconstructed',
      verdict: verdictOf(fired, data.levels, off),
      checks: fired.filter((id) => !skip.has(id)),
    };
  });
  return evaluate(ships, data?.causes ?? [], { synthetic: !!data?.synthetic, limit: data?.limit ?? null });
}
