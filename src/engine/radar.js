// Release Radar view logic. Pure (no Forge imports), unit-tested from test/radar.test.js.
import { learnedFromFindings } from './flashback.js';

const RANK = { blocked: 0, care: 1, ready: 2 };

/** Compact row for the "Changes by risk" list, from a runCheck() result. */
export function changeRow(r) {
  const open = (r.findings ?? []).filter((f) => !f.acknowledged);
  const must = open.filter((f) => f.level === 'must');
  const top = must[0] ?? open[0] ?? null;
  return {
    key: r.issueKey,
    summary: r.issue?.summary,
    status: r.issue?.status,
    verdict: r.verdict,
    area: r.map?.area?.name ?? null,
    noArea: !!r.noArea,
    mustCount: must.length,
    openCount: open.length,
    acceptedCount: (r.findings ?? []).length - open.length,
    top: top ? { title: top.title, level: top.level } : null,
    learnedFrom: learnedFromFindings(r.findings),
  };
}

/** Riskiest first: verdict, then open must-fix count, then open findings, then key order. */
export function byRisk(rows) {
  return [...rows].sort(
    (a, b) =>
      (RANK[a.verdict] ?? 3) - (RANK[b.verdict] ?? 3) ||
      b.mustCount - a.mustCount ||
      b.openCount - a.openCount ||
      String(a.key).localeCompare(String(b.key), undefined, { numeric: true }),
  );
}

/** Ledger entries that belong to issues in this project. Trailing '-' keeps PAY from matching PAYX. */
export const ledgerForProject = (entries, projectKey) =>
  entries.filter((e) => typeof e.issueKey === 'string' && e.issueKey.startsWith(`${projectKey}-`));

/** Compact replay row for the Hindsight tab: what fired (with quoted lessons) or an honest miss reason. */
export function replayRow(r) {
  return {
    incident: r.incident,
    change: r.change,
    caught: r.caught,
    verdict: r.verdict,
    fired: r.precedentFindings.map(({ checkId, title, detail, quotes }) => ({ checkId, title, detail, quotes: quotes ?? [] })),
    otherFindings: r.findings.filter((f) => !r.precedentFindings.includes(f)).map((f) => f.title),
    missReason: r.missReason,
    approximations: r.approximations,
  };
}
