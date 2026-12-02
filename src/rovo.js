import { runCheck, acknowledgeFinding, assertIssueKey, publicResult } from './service.js';
import { replayOne, radarReplay } from './radar.js';
import { jira, route, runAsApp, runAsUser } from './data/http.js';
import { checkOut, explainOut, findFinding, evaluationOut } from './engine/toolResult.js';
import { lessonsMaterial, saveLessons } from './lessons.js';

// Rovo agent actions = MCP tools (the same action modules are listed by rovo:agent and rovo:mcp).
// Every tool goes through runCheck → checkChange, so the panel, Rovo and Claude Code give the same verdict.
//
// Access: tools run asUser, so Jira/Confluence permissions apply to whoever asks. Known Preview issue: calls from
// external MCP clients can fail asUser until the user has consented to the app. Then we fall back to asApp, but only
// after Jira confirms that the calling account (from the platform context, never from tool input) can browse the issue.

const accountIdOf = (payload, context) =>
  context?.principal?.accountId ?? context?.accountId ?? payload?.context?.principal?.accountId ?? payload?.context?.accountId ?? null;

const issueKeyOf = (payload, name = 'issueKey') => assertIssueKey(payload?.[name] || payload?.context?.jira?.issueKey);

const needsAuth = (e) => e?.status === 401 || /NEEDS_AUTHENTICATION|Authentication Required/i.test(e?.message ?? '');

async function canBrowse(accountId, issueKey) {
  const issue = await jira.get(route`/rest/api/3/issue/${issueKey}?fields=project`);
  const res = await jira.post(route`/rest/api/3/permissions/check`, {
    accountId,
    projectPermissions: [{ permissions: ['BROWSE_PROJECTS'], issues: [Number(issue.id)] }],
  });
  return (res.projectPermissions ?? []).some((p) => p.permission === 'BROWSE_PROJECTS' && (p.issues ?? []).map(String).includes(String(issue.id)));
}

/** Run fn asUser; on the consent gap, retry asApp gated by an explicit permission check for the caller. */
async function withAccess(payload, context, issueKey, fn) {
  runAsUser();
  try {
    return await fn();
  } catch (e) {
    if (!needsAuth(e)) throw e;
    const accountId = accountIdOf(payload, context);
    if (!accountId) return { error: 'Precedent could not identify who is asking, so it will not read this issue on their behalf.' };
    runAsApp();
    if (!(await canBrowse(accountId, issueKey))) return { error: `You don't have permission to see ${issueKey}.` };
    console.log('rovo tool: asUser unavailable, used asApp after permission check');
    return await fn();
  } finally {
    runAsUser();
  }
}

/** Never throw at the agent: return a readable error object instead. */
const tool = (name, fn) => async (payload, context) => {
  try {
    console.log(`rovo tool ${name}`, { inputs: Object.keys(payload ?? {}), hasAccount: !!accountIdOf(payload, context), install: context?.installContext ?? payload?.context?.installContext ?? null });
    return await fn(payload ?? {}, context);
  } catch (e) {
    console.error(`rovo tool ${name} failed`, e);
    return { error: e.message ?? String(e) };
  }
};

export const checkChangeTool = tool('check-change', async (payload, context) => {
  const key = issueKeyOf(payload);
  return withAccess(payload, context, key, async () => checkOut(await runCheck(key)));
});

export const explainFindingTool = tool('explain-finding', async (payload, context) => {
  const key = issueKeyOf(payload);
  return withAccess(payload, context, key, async () => explainOut(await runCheck(key), payload.finding));
});

export const replayIncidentTool = tool('replay-incident', async (payload, context) => {
  const key = issueKeyOf(payload, 'incidentKey');
  return withAccess(payload, context, key, () => replayOne(key));
});

export const acknowledgeFindingTool = tool('acknowledge-finding', async (payload, context) => {
  const key = issueKeyOf(payload);
  const accountId = accountIdOf(payload, context);
  if (!accountId) return { error: 'Precedent could not identify who is accepting this risk, so nothing was recorded.' };
  return withAccess(payload, context, key, async () => {
    const before = await runCheck(key);
    const f = findFinding(before.findings ?? [], payload.finding);
    if (!f) return { error: `No finding matches "${payload.finding}" on ${key}.` };
    const after = publicResult(await acknowledgeFinding(key, f.id, payload.reason, accountId, { via: 'AI assistant' }));
    return { recorded: `Accepted "${f.title}" on ${key}. Recorded in the risk ledger with your name and reason.`, ...checkOut(after) };
  });
});

export const draftLessonsTool = tool('draft-lessons', async (payload, context) => {
  const key = issueKeyOf(payload, 'incidentKey');
  return withAccess(payload, context, key, () => lessonsMaterial(key));
});

/**
 * Writes a Confluence page in the caller's name, so it runs asUser only: no asApp fallback here. If the platform
 * can't act as the user yet (consent gap), the panel on the incident is the way to save.
 */
export const saveLessonsTool = tool('save-lessons', async (payload, context) => {
  const key = issueKeyOf(payload, 'incidentKey');
  const accountId = accountIdOf(payload, context);
  if (!accountId) return { error: 'Precedent could not identify who is approving these lessons, so nothing was saved.' };
  runAsUser();
  try {
    const r = await saveLessons(key, payload.lessons, accountId, { via: 'AI assistant' });
    return {
      saved: `Saved ${r.items.length} lesson${r.items.length === 1 ? '' : 's'} for ${key} to "${r.page.title}", approved under your name and recorded in the ledger. The next change in ${r.area} will be checked against them.`,
      lessons: r.items,
      page: r.page.url ?? r.page.title,
    };
  } catch (e) {
    if (needsAuth(e)) return { error: `Precedent can't write to Confluence as you from here yet. Open ${key} in Jira and save the lessons from the Precedent panel.` };
    throw e;
  }
});

const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}$/;

/**
 * How accurate is Precedent on a project: the same cached scorecard as the Hindsight tab. asUser only: the scorecard
 * spans many issues, so there is no per-issue permission check that could stand in for the caller (no asApp fallback).
 */
export const evaluateProjectTool = tool('evaluate-project', async (payload) => {
  const raw = payload.projectKey || payload.context?.jira?.projectKey || String(payload.context?.jira?.issueKey ?? '').split('-')[0];
  const key = String(raw ?? '').trim().toUpperCase();
  if (!PROJECT_KEY_RE.test(key)) return { error: 'Which project? Give a Jira project key, for example PAY.' };
  runAsUser();
  try {
    return evaluationOut(key, await radarReplay(key));
  } catch (e) {
    if (needsAuth(e)) return { error: `Precedent can't read ${key} as you from here yet. Open Release Radar → Hindsight in ${key} to see the scorecard.` };
    throw e;
  }
});
