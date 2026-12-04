// Pre-open the Flashback issue panel on demo issues. Pure (no Forge imports), unit-tested from test/panel.test.js.
//
// Jira only shows a Forge issue panel after someone clicks the app's button on that issue. The click stores an issue
// property; the seeder writes the same property so judges land on an issue with the panel already open.
// Unofficial: it mirrors what Jira writes itself (format checked on the demo site, Dec 2026). If Jira ever changes it,
// the panel simply goes back to needing one click; the seeder treats every failure as harmless.

export const PANEL_MODULE_KEY = 'flashback-panel';

/** Issue property key Jira uses to remember that a Forge issue panel was added to an issue. */
export function panelPropertyKey(appId, environmentId, moduleKey = PANEL_MODULE_KEY) {
  if (!appId || !environmentId) return null;
  return `ari:cloud:ecosystem::extension/${appId}/${environmentId}/static/${moduleKey}`;
}

/** Property value: one open (not collapsed) panel instance, as Jira stores it. */
export function panelOpenValue(now = Date.now(), id = Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0')) {
  return [{ added: now, id, collapsed: false }];
}
