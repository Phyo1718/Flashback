import { gatherContext } from './data/gather.js';
import { checkChange } from './engine/checkChange.js';
import { getAcks, addAck, appendLedger, getLedger } from './store.js';
import { applyFix, releaseIssue } from './fixes.js';
import { jira, route } from './data/http.js';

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

export async function runCheck(issueKey) {
  const ctx = await gatherContext(issueKey);
  if (!ctx.area) {
    return { issueKey, noArea: true, issue: { key: ctx.issue.key, summary: ctx.issue.summary, status: ctx.issue.status }, verdict: 'ready', findings: [], searched: ctx.searched };
  }
  const result = checkChange(ctx, await getAcks(issueKey));
  return {
    issueKey,
    issue: { key: ctx.issue.key, summary: ctx.issue.summary, status: ctx.issue.status, statusCategory: ctx.issue.statusCategory },
    ...result,
    map: mapData(ctx),
    _ctx: ctx, // stripped before returning to clients
  };
}

export const publicResult = ({ _ctx, ...rest }) => rest;

async function me(accountId) {
  try {
    const u = await jira.get(route`/rest/api/3/myself`);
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
  return publicResult(await runCheck(issueKey));
}

export async function acknowledgeFinding(issueKey, findingId, reason, accountId) {
  const text = String(reason ?? '').trim();
  if (text.length < 5) throw new Error('Please give a reason (at least 5 characters). It is recorded in the risk ledger.');
  if (text.length > 500) throw new Error('Reason is too long (max 500 characters).');
  const r = await runCheck(issueKey);
  const finding = r.findings?.find((f) => f.id === findingId);
  if (!finding) throw new Error('That finding no longer applies. Refresh to see the current state.');
  if (!finding.canAcknowledge) throw new Error('Must-fix findings cannot be acknowledged. Fix them, or ask an admin to change the check level.');
  const user = await me(accountId);
  await addAck(issueKey, findingId, { by: user.accountId, byName: user.displayName, at: new Date().toISOString(), reason: text, title: finding.title, level: finding.level, quotes: finding.quotes ?? null });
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
    by: user.accountId,
    byName: user.displayName,
    status,
  });
  return { released: true, status, result: publicResult(await runCheck(issueKey)) };
}

export { getLedger };
