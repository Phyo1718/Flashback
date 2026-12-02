import Resolver from '@forge/resolver';
import { releaseGate } from './engine/gate.js';
import { runCheck, publicResult, fixFinding, acknowledgeFinding, markReleased, getLedger, assertIssueKey } from './service.js';
import { runNextStep, seedStatus } from './seed/seed.js';
import { getConfig } from './store.js';
import { radarChanges, radarLedger, radarReplay } from './radar.js';
import { runAsApp, runAsUser } from './data/http.js';

// Resolver functions called from the Custom UI via @forge/bridge invoke().
const resolver = new Resolver();

/** Issue key comes from the module context (issue panel) or, for project/admin pages, from the payload. */
function issueKeyOf(req) {
  const fromContext = req.context?.extension?.issue?.key;
  return assertIssueKey(fromContext ?? req.payload?.issueKey);
}

/** Project key from the project page context (Release Radar), validated. */
function projectKeyOf(req) {
  const key = req.context?.extension?.project?.key ?? req.payload?.projectKey;
  if (typeof key !== 'string' || !/^[A-Z][A-Z0-9_]{0,19}$/.test(key)) throw new Error('Invalid project key');
  return key;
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
resolver.define('radarChanges', safe(async (req) => radarChanges(projectKeyOf(req))));
resolver.define('radarLedger', safe(async (req) => radarLedger(projectKeyOf(req))));
resolver.define('radarReplay', safe(async (req) => radarReplay(projectKeyOf(req), { refresh: !!req.payload?.refresh })));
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
    return releaseGate(await runCheck(key));
  } catch (e) {
    console.error('validator error', e);
    // Fail open: a bug in Precedent must never lock a team out of their workflow.
    return { result: true };
  } finally {
    runAsUser();
  }
}
