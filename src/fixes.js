import { jira, route } from './data/http.js';
import { textToAdf, mentionAdf } from './data/adf.js';

// One-click fixes. The resolver re-runs the engine and passes the server-side finding here, so a client
// can never ask us to perform an arbitrary action, only the fix the engine itself proposed.

async function subtaskTypeId(projectKey) {
  const res = await jira.get(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
  const types = res.issueTypes ?? res.values ?? [];
  const sub = types.find((t) => t.subtask);
  if (!sub) throw new Error(`Project ${projectKey} has no sub-task issue type`);
  return sub.id;
}

export async function linkIssues(fromKey, toKeys, typeName = 'Relates') {
  for (const key of toKeys) {
    await jira.post(route`/rest/api/3/issueLink`, { type: { name: typeName }, inwardIssue: { key }, outwardIssue: { key: fromKey } });
  }
}

export async function createSubtask(projectKey, parentKey, summary, description = '') {
  const issuetype = { id: await subtaskTypeId(projectKey) };
  const fields = { project: { key: projectKey }, parent: { key: parentKey }, summary, issuetype };
  if (description) fields.description = textToAdf(description);
  return jira.post(route`/rest/api/3/issue`, { fields });
}

/** @returns {Promise<string>} human-readable description of what was done (goes into the ledger) */
export async function applyFix(ctx, finding) {
  const { fix } = finding;
  const issue = ctx.issue;
  switch (fix?.type) {
    case 'link-issues':
      await linkIssues(issue.key, fix.payload.keys);
      return `Linked ${fix.payload.keys.join(', ')}`;
    case 'add-watcher':
      await jira.post(route`/rest/api/3/issue/${issue.key}/watchers`, fix.payload.accountId);
      await jira.post(route`/rest/api/3/issue/${issue.key}/comment`, {
        body: mentionAdf(fix.payload.accountId, ctx.area?.lead?.displayName ?? 'owner', `Precedent added you as reviewer: this change touches ${ctx.area?.name}, which you own.`),
      });
      return `Added ${ctx.area?.lead?.displayName} as reviewer`;
    case 'create-subtask': {
      const created = await createSubtask(issue.projectKey, issue.key, fix.payload.summary, fix.payload.description);
      return `Created ${created.key}: ${fix.payload.summary}`;
    }
    case 'ping': {
      for (const key of fix.payload.keys) {
        const dep = await jira.get(route`/rest/api/3/issue/${key}?fields=assignee`);
        const a = dep.fields.assignee;
        const body = a
          ? mentionAdf(a.accountId, a.displayName, `${issue.key} is waiting on this issue to ship.`)
          : textToAdf(`${issue.key} is waiting on this issue to ship.`);
        await jira.post(route`/rest/api/3/issue/${key}/comment`, { body });
      }
      return `Pinged assignees of ${fix.payload.keys.join(', ')}`;
    }
    default:
      throw new Error('This finding has no automatic fix');
  }
}

/** Move the issue to a done-category status (prefer one named Released/Done). */
export async function releaseIssue(issueKey) {
  const { transitions } = await jira.get(route`/rest/api/3/issue/${issueKey}/transitions`);
  const done = transitions.filter((t) => t.to?.statusCategory?.key === 'done');
  const pick = done.find((t) => /release/i.test(t.to.name) || /release/i.test(t.name)) ?? done.find((t) => /done/i.test(t.to.name)) ?? done[0];
  if (!pick) throw new Error('No transition to a done status is available for this issue');
  await jira.post(route`/rest/api/3/issue/${issueKey}/transitions`, { transition: { id: pick.id } });
  return pick.to.name;
}
