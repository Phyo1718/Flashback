// Shapes check results for AI callers (Rovo agent, MCP clients). Pure, unit-tested from test/toolResult.test.js.
// Rules decide, AI explains: the output carries the verdict and evidence; the model only puts it into words.

export const RULES_NOTE =
  'Verdict and findings come from fixed, deterministic rules over Jira and Confluence data. Do not add, drop or soften findings; explain them and cite the evidence.';

const VERDICT_TEXT = { blocked: 'Blocked', care: 'Ship with care', ready: 'Ready to ship' };

/** One sentence, same wording as the issue panel. */
export function headline(r) {
  const open = r.findings.filter((f) => !f.acknowledged);
  const must = open.filter((f) => f.level === 'must').length;
  const should = open.length - must;
  const accepted = r.findings.length - open.length;
  if (r.verdict === 'blocked') return `${must} must-fix${should ? ` and ${should} to review` : ''} before this can ship`;
  if (r.verdict === 'care') return `${should} thing${should > 1 ? 's' : ''} the team already knows about this area`;
  return accepted ? `Ready, with ${accepted} accepted risk${accepted > 1 ? 's' : ''} on record` : 'Ready to ship';
}

/** Integrity of stored acceptances: tampered/forged ones are listed so the AI reports them instead of trusting them. */
export function integrityOut(r) {
  const i = r.integrity;
  if (!i) return undefined;
  if (i.status === 'off') return { status: 'off', warning: 'Ledger key not configured: stored acceptances are not verified.' };
  if (!i.ignored?.length) return { status: 'ok' };
  return {
    status: 'tampered',
    warning: `${i.ignored.length} stored acceptance${i.ignored.length > 1 ? 's' : ''} failed verification and ${i.ignored.length > 1 ? 'were' : 'was'} ignored by the verdict. Tell the user.`,
    ignored: i.ignored.map((x) => ({ finding: x.title ?? x.findingId, problem: x.status, note: x.note, claimedBy: x.byName })),
  };
}

const evidenceText = (e) => `${e.type} ${e.key}${e.label && e.label !== e.key ? ` "${e.label}"` : ''}`;

function findingOut(f, i, full = false) {
  return {
    number: i + 1,
    id: f.id,
    level: f.level === 'must' ? 'must-fix' : 'review',
    title: f.title,
    detail: f.detail,
    ...(f.quotes?.length ? { lessons: f.quotes } : {}),
    ...(f.approvedBy ? { lessonsApprovedBy: { name: f.approvedBy.byName, at: f.approvedBy.at } } : {}),
    evidence: (f.evidence ?? []).map(evidenceText),
    ...(f.escalatedBy ? { raisedToMustFixBecause: f.escalatedBy } : {}),
    accepted: f.acknowledged ? { by: f.acknowledged.byName, reason: f.acknowledged.reason, at: f.acknowledged.at } : null,
    ...(f.ackIgnored ? { acceptanceIgnored: f.ackIgnored.note } : {}),
    canAcceptRisk: !!f.canAcknowledge,
    oneClickFix: f.fix?.label ?? null,
    ...(full ? { evidenceLinks: (f.evidence ?? []).filter((e) => e.url).map((e) => ({ key: e.key, url: e.url })) } : {}),
  };
}

/** Compact result of check-change. */
export function checkOut(r) {
  if (r.incident) return { issueKey: r.issueKey, kind: 'incident', message: `${r.issueKey} is an incident, not a change. Use replay-incident to see whether Precedent would have flagged the change that caused it.` };
  if (r.noArea) return { issueKey: r.issueKey, verdict: 'ready', message: 'This change has no area (component), so there is nothing to compare it against. Set a component to get a real check.' };
  return {
    issueKey: r.issueKey,
    summary: r.issue?.summary,
    status: r.issue?.status,
    area: r.map?.area?.name ?? null,
    verdict: VERDICT_TEXT[r.verdict] ?? r.verdict,
    headline: headline(r),
    findings: r.findings.map((f, i) => findingOut(f, i)),
    integrity: integrityOut(r),
    searched: r.searched,
    rules: RULES_NOTE,
  };
}

/** Find a finding by id, list number ("2"), check id, or part of its title. */
export function findFinding(findings, ref) {
  const q = String(ref ?? '').trim().toLowerCase();
  if (!q) return null;
  const n = /^\d+$/.test(q) ? Number(q) : null;
  return (
    findings.find((f) => f.id.toLowerCase() === q) ??
    (n && findings[n - 1]) ??
    findings.find((f) => f.checkId === q) ??
    findings.find((f) => f.title.toLowerCase().includes(q)) ??
    null
  );
}

/** explain-finding: one finding in full, or all of them when no reference is given. */
export function explainOut(r, ref) {
  const base = checkOut(r);
  if (!r.findings?.length) return base;
  if (!ref) return { ...base, findings: r.findings.map((f, i) => findingOut(f, i, true)) };
  const f = findFinding(r.findings, ref);
  if (!f) return { issueKey: r.issueKey, error: `No finding matches "${ref}".`, available: r.findings.map((x, i) => `${i + 1}. ${x.title}`) };
  return {
    issueKey: r.issueKey,
    verdict: base.verdict,
    finding: findingOut(f, r.findings.indexOf(f), true),
    howToClear: f.acknowledged
      ? 'Already accepted; it no longer blocks.'
      : f.ackIgnored
        ? `A stored acceptance exists but was ignored (${f.ackIgnored.note}). Fix it, or accept the risk again in the Precedent issue panel.`
        : f.canAcknowledge
        ? `Apply the fix${f.fix ? ` ("${f.fix.label}")` : ''} in the Precedent issue panel, or accept the risk with a written reason.`
        : `Must-fix: it cannot be accepted. ${f.fix ? `Apply the fix ("${f.fix.label}") in the Precedent issue panel.` : 'Resolve the underlying issue (e.g. wait for the incident to close).'}`,
    rules: RULES_NOTE,
  };
}

const keyList = (rows) => rows.map((r) => r.key);

/** evaluate-project (M13): the Hindsight scorecard in a shape an AI can quote without recomputing anything. */
export function evaluationOut(projectKey, replay) {
  const e = replay?.evaluation;
  if (!e) return { projectKey, error: `No scorecard for ${projectKey} yet.` };
  const m = e.matrix;
  return {
    projectKey,
    summary: e.text,
    demoData: !!e.summary.synthetic,
    scope: `Last ${e.summary.ships} shipped changes (most recent ${e.summary.limit ?? e.summary.ships} looked at).`,
    definitions: 'Flagged = verdict "Ship with care" or "Blocked" when the change shipped (recorded release verdict, else re-checked as of the release date). Recall counts incidents; precision counts flagged releases.',
    recall: e.recall,
    precision: e.precision,
    confusionMatrix: {
      flaggedAndCausedIncident: keyList(m.tp),
      flaggedNoIncident: keyList(m.fp),
      notFlaggedButCausedIncident: keyList(m.fn),
      notFlaggedNoIncident: m.tn.length,
    },
    perCheck: e.checks.map((c) => ({ check: c.name, fired: c.fired, onChangesThatCausedIncidents: c.hits.length, precisionPct: c.precisionPct, onlyNoise: c.onlyNoise })),
    missed: e.missed.map((s) => ({ change: s.key, incidents: s.incidents.map((i) => i.key) })),
    acceptedRiskOutcomes: (e.outcomes ?? []).map((o) => ({
      change: o.changeKey,
      acceptedBy: o.ack.byName,
      risk: o.ack.title,
      reason: o.ack.reason,
      followedBy: o.followedBy.length
        ? o.followedBy.map((i) => `${i.key} ${i.daysAfter} day${i.daysAfter === 1 ? '' : 's'} after release${i.causedByThisChange ? ' (caused by this change)' : ' (same area, not linked as cause)'}`)
        : [`No incident in ${o.area ?? 'the area'} within ${e.outcomeDays ?? 30} days`],
    })),
    computedAt: replay.at,
    rules: 'These numbers come from fixed rules over Jira and Confluence data. Quote them; do not recompute or round differently. Say "on demo data" when demoData is true.',
  };
}
