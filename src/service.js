import { gatherContext, searchJql, jqlQuote, SYNTH } from './data/gather.js';
import { checkChange } from './engine/checkChange.js';
import { getVerifiedAcks, addAck, appendLedger, getLedger, clearReplayCache, verifiedLedger } from './store.js';
import { LEDGER_PROP } from './engine/ledger.js';
import { lastRelease } from './engine/trend.js';
import { acceptedBefore, releaseDateOf } from './engine/eval.js';
import { withIntegrity } from './engine/integrity.js';
import { applyFix, releaseIssue } from './fixes.js';
import { jira, route } from './data/http.js';
import { causingChangeKeys, summariseLedger, isIncident } from './engine/backlink.js';
import { incidentLessons } from './engine/learn.js';

// Service layer: the single entry point used by the issue panel, Release Radar, workflow validator,
// Rovo actions and MCP tools. Everything goes through runCheck → checkChange.

export const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;
export function assertIssueKey(key) {
  if (typeof key !== 'string' || !ISSUE_KEY_RE.test(key.trim().toUpperCase())) throw new Error('Invalid issue key');
  return key.trim().toUpperCase();
}

/** Compact view of the context for the blast map and explanations (no raw bodies). */
function mapData(ctx) {
  return {
    area: ctx.area,
    incidents: ctx.incidents.map(({ key, summary, serious, resolved, occurredAt, synthetic, status }) => ({ key, summary, serious, resolved, occurredAt, synthetic, status })),
    pages: ctx.pages.map(({ id, title, url, kind, lastReviewedAt, incidentKey }) => ({ id, title, url, kind, lastReviewedAt, incidentKey })),
    people: [ctx.area?.lead, ctx.issue.assignee].filter(Boolean),
    related: ctx.related ?? [],
    links: ctx.issue.links.map(({ key, summary, relation, statusCategory }) => ({ key, summary, relation, statusCategory })),
  };
}

/** On an incident: what Flashback recorded on the change(s) that caused it, before they shipped. */
async function incidentHistory(issue) {
  const keys = causingChangeKeys(issue.links).slice(0, 5);
  if (!keys.length) return [];
  const out = await Promise.all(
    keys.map(async (key) => summariseLedger(key, await getLedger(key), issue.links.find((l) => l.key === key)?.summary ?? null)),
  );
  return out.filter(Boolean);
}

/**
 * On an incident (M13): risks accepted on changes in the same area that shipped in the 30 days before it. Correlation,
 * not cause: the panel says which one caused it when the incident is linked. Only issues with a ledger are searched.
 */
async function riskBeforeIncident(ctx) {
  const self = ctx.incidents.find((i) => i.key === ctx.issue.key);
  if (!ctx.area || !self?.occurredAt) return [];
  const name = ctx.area.name;
  const jql = `(component = ${jqlQuote(name)} OR labels = ${jqlQuote(`area:${name}`)}) AND statusCategory = Done AND precedentLedgerTs > 0 ORDER BY updated DESC`;
  const issues = await searchJql(jql, ['summary', 'resolutiondate', 'labels', 'issuetype'], [SYNTH, LEDGER_PROP], 50);
  const changes = issues
    .filter((i) => !isIncident({ labels: i.fields?.labels, issueType: i.fields?.issuetype?.name }))
    .map((i) => {
      const entries = verifiedLedger(i.key, i.properties?.[LEDGER_PROP]).entries;
      return {
        key: i.key,
        summary: i.fields?.summary ?? null,
        area: name,
        releasedAt: releaseDateOf({ recordedAt: lastRelease(entries)?.at, synthReleasedAt: i.properties?.[SYNTH]?.releasedAt, resolutiondate: i.fields?.resolutiondate }),
        ackEntries: entries.filter((e) => e.kind === 'ack'),
        areaIncidents: [self],
      };
    });
  return acceptedBefore(self, changes);
}

export async function runCheck(issueKey, { cache } = {}) {
  // acks only need the key: fetch them alongside the context instead of after it
  const acksP = getVerifiedAcks(issueKey);
  acksP.catch(() => {}); // incidents/no-area return early without awaiting it
  const ctx = await gatherContext(issueKey, { cache });
  const history = await incidentHistory(ctx.issue).catch((e) => (console.warn('incident history failed', e.message), []));
  if (isIncident(ctx.issue)) {
    return {
      issueKey,
      incident: true,
      history,
      riskBefore: await riskBeforeIncident(ctx).catch((e) => (console.warn('accepted risk lookup failed', e.message), [])),
      lessons: incidentLessons(ctx), // M12: write the lessons once it's resolved
      issue: { key: ctx.issue.key, summary: ctx.issue.summary, status: ctx.issue.status },
      verdict: 'ready',
      findings: [],
      searched: ctx.searched,
      _ctx: ctx,
    };
  }
  if (!ctx.area) {
    return { issueKey, noArea: true, history, issue: { key: ctx.issue.key, summary: ctx.issue.summary, status: ctx.issue.status }, verdict: 'ready', findings: [], searched: ctx.searched };
  }
  // Only acks with a valid signature reach the verdict; the rest are shown as ignored, never silently dropped.
  const acks = await acksP;
  const result = withIntegrity(checkChange(ctx, acks.trusted), acks);
  return {
    issueKey,
    history,
    issue: { key: ctx.issue.key, summary: ctx.issue.summary, status: ctx.issue.status, statusCategory: ctx.issue.statusCategory },
    ...result,
    map: mapData(ctx),
    _ctx: ctx, // stripped before returning to clients
  };
}

export const publicResult = ({ _ctx, ...rest }) => rest;

export async function me(accountId) {
  try {
    // by accountId, not /myself: AI callers may run asApp (see rovo.js), where /myself would be the app
    const u = accountId ? await jira.get(route`/rest/api/3/user?accountId=${accountId}`) : await jira.get(route`/rest/api/3/myself`);
    return { accountId: u.accountId, displayName: u.displayName };
  } catch {
    return { accountId, displayName: 'Unknown user' };
  }
}

export async function fixFinding(issueKey, findingId, accountId) {
  const r = await runCheck(issueKey);
  const finding = r.findings?.find((f) => f.id === findingId);
  if (!finding) throw new Error('That finding no longer applies. Refresh to see the current state.');
  if (!finding.fix) throw new Error('This finding has no automatic fix');
  const done = await applyFix(r._ctx, finding);
  const user = await me(accountId);
  await appendLedger(issueKey, { kind: 'fix', findingId, title: finding.title, level: finding.level, detail: done, by: user.accountId, byName: user.displayName });
  return { ...publicResult(await runCheck(issueKey)), fixed: done }; // `fixed` feeds the panel's confirmation
}

export async function acknowledgeFinding(issueKey, findingId, reason, accountId, { via = null } = {}) {
  const text = String(reason ?? '').trim();
  if (text.length < 5) throw new Error('Please give a reason (at least 5 characters). It is recorded in the risk ledger.');
  if (text.length > 500) throw new Error('Reason is too long (max 500 characters).');
  const r = await runCheck(issueKey);
  const finding = r.findings?.find((f) => f.id === findingId);
  if (!finding) throw new Error('That finding no longer applies. Refresh to see the current state.');
  if (!finding.canAcknowledge) throw new Error('Must-fix findings cannot be acknowledged. Fix them, or ask an admin to change the check level.');
  const user = await me(accountId);
  await addAck(issueKey, findingId, { by: user.accountId, byName: user.displayName, at: new Date().toISOString(), reason: text, title: finding.title, level: finding.level, quotes: finding.quotes ?? null, ...(via ? { via } : {}) });
  return publicResult(await runCheck(issueKey));
}

export async function markReleased(issueKey, accountId) {
  const r = await runCheck(issueKey);
  if (r.verdict === 'blocked') {
    const must = r.findings.filter((f) => f.level === 'must' && !f.acknowledged).map((f) => f.title);
    return { released: false, reason: `Blocked by ${must.length} must-fix item${must.length > 1 ? 's' : ''}: ${must.join('; ')}`, result: publicResult(r) };
  }
  const status = await releaseIssue(issueKey);
  const user = await me(accountId);
  await appendLedger(issueKey, {
    kind: 'release',
    title: `Released with verdict "${r.verdict}"`,
    detail: r.acceptedRisks.length ? `${r.acceptedRisks.length} accepted risk(s): ${r.acceptedRisks.map((a) => a.title).join('; ')}` : 'No open risks',
    verdict: r.verdict,
    checks: [...new Set(r.findings.map((f) => f.checkId))], // M13 scorecard: which checks fired at ship time (signed with the entry)
    by: user.accountId,
    byName: user.displayName,
    status,
  });
  await clearReplayCache(issueKey.split('-')[0]).catch(() => {}); // the release is a new risk-trend point
  return { released: true, status, result: publicResult(await runCheck(issueKey)) };
}

export { getLedger };
