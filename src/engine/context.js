// Context shape (normalised, source-agnostic) consumed by checks:
// {
//   now: ISO string (evaluation time; past for replay),
//   issue: { key, summary, status, statusCategory, assigneeId, reporterId, watcherIds[], description,
//            subtasks[{ key, summary, statusCategory, createdAt }], links[{ key, summary, type, direction, status, statusCategory }] },
//   area: { key, name, source: 'component'|'label'|'service'|'mapping', lead: { accountId, displayName } | null },
//   incidents: [{ key, summary, url, serious, resolved, occurredAt, resolvedAt, causedBy[], synthetic }],
//   pages: [{ id, title, url, kind: 'runbook'|'postmortem', lastReviewedAt, incidentKey? }],
//   lessons: [{ incidentKey, text, pageId, pageTitle, pageUrl }],
//   searched: { issues, incidents, pages, people },
//   config: partial DEFAULT_CONFIG,
//   approximations: string[]   // set by asOf(), shown in replay UI
// }

/**
 * Rebuild what Flashback would have known at time `at` (Hindsight replay).
 * Approximations are recorded, never hidden.
 */
export function asOf(ctx, at) {
  const t = new Date(at).toISOString();
  const incidents = ctx.incidents
    .filter((i) => i.occurredAt < t)
    .map((i) => ({ ...i, resolved: i.resolvedAt ? i.resolvedAt < t : i.resolved }));
  const known = new Set(incidents.map((i) => i.key));
  const approximations = [];

  // We only know a page's latest review date. If that is after `at`, its state back then is unknown:
  // leave it out rather than guess (guessing "stale" would inflate the replay score).
  const pages = ctx.pages.filter((p) => {
    // a page that states its own "Last reviewed" date carries its history in the text; trust that over createdAt
    if (!p.reviewedFromText && p.createdAt && p.createdAt >= t) return false;
    if (p.lastReviewedAt <= t) return true;
    approximations.push(`"${p.title}" was edited after this date, so its state back then is unknown; it was left out.`);
    return false;
  });

  const issue = {
    ...ctx.issue,
    subtasks: (ctx.issue.subtasks ?? []).filter((s) => !s.createdAt || s.createdAt < t),
    // links to incidents that hadn't happened yet can't have existed
    links: (ctx.issue.links ?? []).filter((l) => !l.isIncidentLink || known.has(l.key)),
  };
  if (ctx.issue.watcherIds?.length) approximations.push('Watchers have no history in Jira; current watchers used.');

  return {
    ...ctx,
    now: t,
    issue,
    incidents,
    pages,
    // Lessons approved in Flashback (M12) know when they were written; leave them out before that moment.
    // Other postmortem lessons have no reliable date and are assumed written soon after their incident.
    lessons: (ctx.lessons ?? []).filter((l) => known.has(l.incidentKey) && (!l.writtenAt || l.writtenAt < t)),
    approximations,
  };
}
