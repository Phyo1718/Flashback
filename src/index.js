import Resolver from '@forge/resolver';
import { releaseGate } from './engine/gate.js';
import { runCheck, publicResult, fixFinding, acknowledgeFinding, markReleased, getLedger, assertIssueKey } from './service.js';
import { runNextStep, seedStatus } from './seed/seed.js';
import { getConfig } from './store.js';
import { radarChanges, radarLedger, radarReplay } from './radar.js';
import { runAsApp, runAsUser } from './data/http.js';
import { runbookByline, getSettings, saveSettings, areaCoverage } from './settings.js';
import { saveLessons } from './lessons.js';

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
resolver.define('saveLessons', safe(async (req) => saveLessons(issueKeyOf(req), req.payload?.items, req.context.accountId)));
resolver.define('getLedger', safe(async (req) => getLedger(req.payload?.issueKey ? assertIssueKey(req.payload.issueKey) : issueKeyOf(req))));
resolver.define('seedStatus', safe(async () => seedStatus()));
resolver.define('seedNext', safe(async (req) => runNextStep({ restart: !!req.payload?.restart })));
resolver.define('radarChanges', safe(async (req) => radarChanges(projectKeyOf(req))));
resolver.define('radarLedger', safe(async (req) => radarLedger(projectKeyOf(req))));
resolver.define('radarReplay', safe(async (req) => radarReplay(projectKeyOf(req), { refresh: !!req.payload?.refresh })));
resolver.define('getConfig', safe(async () => getConfig()));
resolver.define('runbookByline', safe(async (req) => runbookByline(req.context?.extension?.content?.id)));
// Admin-only resolvers: jira:adminPage is only rendered for Jira admins; refuse calls from any other module.
const adminOnly = (fn) => async (req) => {
  if (req.context?.extension?.type !== 'jira:adminPage') throw new Error('Settings can only be changed from the Precedent admin page');
  return fn(req);
};
resolver.define('getSettings', safe(adminOnly(async () => getSettings())));
resolver.define('saveSettings', safe(adminOnly(async (req) => saveSettings(req.payload?.settings))));
resolver.define('areaCoverage', safe(adminOnly(async () => areaCoverage())));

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

// icons/stale.svg inlined: dynamicProperties ignored the resource: path on the dev site
const STALE_ICON = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0ibm9uZSI+PHBhdGggZD0iTTEyIDMgMiAyMGgyMEwxMiAzWiIgc3Ryb2tlPSIjQzkzNzJDIiBzdHJva2Utd2lkdGg9IjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNMTIgMTB2NC41IiBzdHJva2U9IiNDOTM3MkMiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+PGNpcmNsZSBjeD0iMTIiIGN5PSIxNy4yIiByPSIxLjEiIGZpbGw9IiNDOTM3MkMiLz48L3N2Zz4=';

/**
 * confluence:contentBylineItem dynamicProperties — sets the byline text itself ("Stale runbook") so the warning is
 * visible without opening it. Empty object = keep the manifest title (non-runbooks, errors).
 */
export async function bylineProperties(payload, context) {
  // dynamicProperties gets no user token (asUser → 401). The viewer can already see this page (the byline renders on
  // it), so read it asApp and count only incidents the viewer may browse. Only a title/tooltip leaves this function.
  const accountId = context?.principal?.accountId;
  if (!accountId) return {};
  runAsApp();
  try {
    const b = await runbookByline(payload?.extension?.content?.id, { onlyVisibleTo: accountId });
    if (!b) return {};
    return b.stale
      ? { title: 'Stale runbook', icon: STALE_ICON, tooltip: b.beforeIncident ? 'Precedent: last reviewed before the latest incident in this area' : `Precedent: not reviewed in ${b.age} days` }
      : { title: 'Runbook current', tooltip: 'Precedent: reviewed after the latest incident in this area' };
  } catch (e) {
    console.error('byline properties', e);
    return {};
  } finally {
    runAsUser();
  }
}
