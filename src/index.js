import Resolver from '@forge/resolver';
import { runCheck, publicResult, fixFinding, acknowledgeFinding, markReleased, getLedger, assertIssueKey } from './service.js';
import { runNextStep, seedStatus } from './seed/seed.js';
import { getConfig } from './store.js';
import { runAsApp, runAsUser } from './data/http.js';

// Resolver functions called from the Custom UI via @forge/bridge invoke().
const resolver = new Resolver();

/** Issue key comes from the module context (issue panel) or, for project/admin pages, from the payload. */
function issueKeyOf(req) {
  const fromContext = req.context?.extension?.issue?.key;
  return assertIssueKey(fromContext ?? req.payload?.issueKey);
}

// Wrap so the UI always receives { ok, data | error } instead of opaque bridge errors.
const safe = (fn) => async (req) => {
  runAsUser();
  try {
    return { ok: true, data: await fn(req) };
  } catch (e) {
    console.error(e);
    return { ok: false, error: e.message ?? String(e) };
  }
};

resolver.define('getCheck', safe(async (req) => publicResult(await runCheck(issueKeyOf(req)))));
resolver.define('fixFinding', safe(async (req) => fixFinding(issueKeyOf(req), String(req.payload.findingId), req.context.accountId)));
resolver.define('acknowledgeFinding', safe(async (req) => acknowledgeFinding(issueKeyOf(req), String(req.payload.findingId), req.payload.reason, req.context.accountId)));
resolver.define('markReleased', safe(async (req) => markReleased(issueKeyOf(req), req.context.accountId)));
resolver.define('getLedger', safe(async (req) => getLedger(req.payload?.issueKey ? assertIssueKey(req.payload.issueKey) : issueKeyOf(req))));
resolver.define('seedStatus', safe(async () => seedStatus()));
resolver.define('seedNext', safe(async (req) => runNextStep({ restart: !!req.payload?.restart })));
resolver.define('getConfig', safe(async () => getConfig()));

export const handler = resolver.getDefinitions();

/**
 * jira:workflowValidator — blocks a transition into a done status while must-fix findings are open.
 * Runs without a user, so reads go asApp. Only the verdict leaves this function.
 */
export async function validateRelease(args) {
  runAsApp();
  try {
    const key = assertIssueKey(args.issue?.key);
    // Admins attach this validator to the transition(s) that ship work (e.g. "Released"), so every call is a release.
    const r = await runCheck(key);
    if (r.verdict !== 'blocked') return { result: true };
    const must = r.findings.filter((f) => f.level === 'must' && !f.acknowledged).map((f) => f.title);
    return { result: false, errorMessage: `Precedent: ${must.length} must-fix item${must.length > 1 ? 's' : ''} open — ${must.join('; ')}. Open the Precedent panel on ${key} to fix.` };
  } catch (e) {
    console.error('validator error', e);
    // Fail open: a bug in Precedent must never lock a team out of their workflow.
    return { result: true };
  } finally {
    runAsUser();
  }
}
