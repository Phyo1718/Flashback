import { runbookStatus } from './runbook.js';
// Each check is a pure function (ctx) => finding | finding[] | null.
// ctx is built by gatherContext() (live data) or asOf() (Hindsight replay); see ./context.js for the shape.

const DAY = 24 * 60 * 60 * 1000;
const ROLLBACK_RE = /\b(roll ?back|revert|rollback plan|verify rollback|back ?out)\b/i;

const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / DAY);
const ref = (type, item) => ({ type, key: item.key ?? item.id, label: item.summary ?? item.title, url: item.url });
const linkedKeys = (issue) => new Set((issue.links ?? []).map((l) => l.key));
const subtaskTitles = (issue) => (issue.subtasks ?? []).map((s) => s.summary.toLowerCase());

const recentSeriousIncidents = (ctx) =>
  ctx.incidents.filter(
    (i) => i.serious && i.resolved && daysBetween(i.occurredAt, ctx.now) <= ctx.config.windowDays && i.occurredAt <= ctx.now,
  );

const lessonsByIncident = (ctx) => {
  const map = new Map();
  for (const l of ctx.lessons ?? []) {
    if (!map.has(l.incidentKey)) map.set(l.incidentKey, []);
    map.get(l.incidentKey).push(l);
  }
  return map;
};

/** Latest approval among an incident's lessons (M12 learning loop), or null. */
const approvedBy = (lessons) => lessons.map((l) => l.approvedBy).filter(Boolean).sort((a, b) => (a.at < b.at ? 1 : -1))[0] ?? null;

/** #1 Area broke before — serious incident in this area recently (only incidents WITHOUT written lessons; those go to #9). */
export function areaBrokeBefore(ctx) {
  const withLessons = lessonsByIncident(ctx);
  const linked = linkedKeys(ctx.issue);
  const hits = recentSeriousIncidents(ctx).filter((i) => !withLessons.has(i.key) && !linked.has(i.key));
  if (!hits.length) return null;
  const latest = hits.reduce((a, b) => (a.occurredAt > b.occurredAt ? a : b));
  return {
    checkId: 'area-broke-before',
    title: `${ctx.area.name} broke ${daysBetween(latest.occurredAt, ctx.now)} days ago`,
    detail: `${hits.length} serious incident${hits.length > 1 ? 's' : ''} in ${ctx.area.name} in the last ${ctx.config.windowDays} days: ${hits.map((h) => `${h.key} "${h.summary}"`).join(', ')}.`,
    evidence: hits.map((h) => ref('incident', h)),
    fix: { type: 'link-issues', label: 'Link incidents to this change', payload: { keys: hits.map((h) => h.key) } },
  };
}

/** #2 Owner not involved — the area's owner is not assignee or watcher. */
export function ownerNotInvolved(ctx) {
  const lead = ctx.area.lead;
  if (!lead) return null;
  // reporter deliberately excluded: filing a ticket isn't reviewing the change
  const involved = new Set([ctx.issue.assigneeId, ...(ctx.issue.watcherIds ?? [])]);
  if (involved.has(lead.accountId)) return null;
  return {
    checkId: 'owner-not-involved',
    title: `${ctx.area.name} owner isn't on this change`,
    detail: `${lead.displayName} owns ${ctx.area.name} but isn't assigned or watching. Changes to owned areas should be seen by the owner.`,
    evidence: [{ type: 'person', key: lead.accountId, label: lead.displayName }],
    fix: { type: 'add-watcher', label: `Add ${lead.displayName} as reviewer`, payload: { accountId: lead.accountId } },
  };
}

/** #3 Active fire — an incident is open in this area right now. Cannot be fixed from here; hold. */
export function activeFire(ctx) {
  const open = ctx.incidents.filter((i) => !i.resolved && i.occurredAt <= ctx.now);
  if (!open.length) return null;
  const list = open.map((i) => `${i.key} "${i.summary}"`).join(', ');
  // After release the advice changes: there is nothing left to hold, so say what the open incident means now.
  const shipped = ctx.issue.statusCategory === 'done';
  const caused = new Set((ctx.issue.links ?? []).filter((l) => /^causes$/i.test(l.relation ?? '')).map((l) => l.key));
  const byThis = open.filter((i) => caused.has(i.key));
  let detail = `${list} is still open. Shipping into a burning area makes diagnosis harder. Hold until resolved.`;
  if (shipped) {
    detail = byThis.length
      ? `${list} is still open and is linked as caused by this release. Keep the fix on this change, or roll back.`
      : `${list} is still open in this area. This change has already shipped: check whether it is related, and link it if so.`;
  }
  return {
    checkId: 'active-fire',
    title: shipped ? `Open incident in ${ctx.area.name} after release` : `Active incident in ${ctx.area.name}`,
    detail,
    evidence: open.map((i) => ref('incident', i)),
    fix: null,
  };
}

/** #4 Stale runbook — a runbook for this area wasn't reviewed since the last incident, or in staleDays. */
export function staleRunbook(ctx) {
  const tasks = subtaskTitles(ctx.issue);
  const stale = ctx.pages
    .filter((p) => p.kind === 'runbook')
    .filter((p) => !tasks.some((t) => t.includes(p.title.toLowerCase())))
    .map((p) => {
      const { stale, age, beforeIncident } = runbookStatus(p, ctx.incidents, ctx.config, ctx.now);
      return stale ? { ...p, age, beforeIncident } : null;
    })
    .filter(Boolean);
  if (!stale.length) return null;
  const p = stale[0];
  return {
    checkId: 'stale-runbook',
    title: `Runbook "${p.title.replace(/^runbook\s*[:\-–]\s*/i, '') || p.title}" is out of date`,
    detail: p.beforeIncident
      ? `Last reviewed ${p.age} days ago, before the most recent incident in ${ctx.area.name}. Whoever is on call for this release may follow outdated steps.`
      : `Last reviewed ${p.age} days ago (limit ${ctx.config.staleDays}).`,
    evidence: stale.map((s) => ref('page', s)),
    fix: { type: 'create-subtask', label: 'Create runbook review task', payload: { summary: `Update runbook: ${p.title}` } },
  };
}

/** #5 No rollback plan — no subtask or description section mentions rollback/revert. */
export function noRollbackPlan(ctx) {
  const text = [ctx.issue.description ?? '', ...subtaskTitles(ctx.issue)].join('\n');
  if (ROLLBACK_RE.test(text)) return null;
  return {
    checkId: 'no-rollback-plan',
    title: 'No rollback plan',
    detail: 'Neither the description nor any subtask says how to roll this change back or verify it.',
    evidence: [],
    fix: { type: 'create-subtask', label: 'Add "Verify rollback" subtask', payload: { summary: 'Verify rollback plan' } },
  };
}

/** #6 Unfinished dependency — a "blocked by"/"depends on" issue is not done. */
export function unfinishedDependency(ctx) {
  // relation is from this issue's point of view ("is blocked by", "depends on")
  const deps = (ctx.issue.links ?? []).filter(
    (l) => /is blocked by|depends on/i.test(l.relation ?? '') && l.statusCategory !== 'done',
  );
  if (!deps.length) return null;
  return {
    checkId: 'unfinished-dependency',
    title: `Depends on unfinished work`,
    detail: deps.map((d) => `${d.key} "${d.summary}" is ${d.status}`).join('; ') + '.',
    evidence: deps.map((d) => ref('issue', d)),
    fix: { type: 'ping', label: 'Ping assignee', payload: { keys: deps.map((d) => d.key) }, clears: false },
  };
}

const STOP = new Set(
  'the a an and or of to in on for with from by at is are be this that it as after before into via add update fix new use when all our we must should not no change'.split(' '),
);
/** Significant word stems (first 5 chars) — crude but deterministic and explainable. */
export const keywords = (text = '') =>
  new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 3 && !STOP.has(w))
      .map((w) => w.slice(0, 5)),
  );

/** #9 Lessons — the team already wrote down what to watch for in this area. One finding per incident.
 *  Relevant if the incident is recent (≤ windowDays) or shares ≥ 2 keywords with the change. */
export function lessonsLearned(ctx) {
  const tasks = subtaskTitles(ctx.issue);
  const byIncident = lessonsByIncident(ctx);
  const changeWords = keywords(`${ctx.issue.summary} ${ctx.issue.description ?? ''}`);
  const findings = [];
  for (const inc of ctx.incidents) {
    const lessons = byIncident.get(inc.key);
    if (!lessons || inc.occurredAt > ctx.now) continue;
    const age = daysBetween(inc.occurredAt, ctx.now);
    if (age > ctx.config.lessonsWindowDays) continue;
    const shared = [...keywords(`${inc.summary} ${lessons.map((l) => l.text).join(' ')}`)].filter((w) => changeWords.has(w));
    if (age > ctx.config.windowDays && shared.length < 2) continue;
    if (tasks.some((t) => t.includes(`lesson ${inc.key.toLowerCase()}`))) continue;
    findings.push({
      checkId: 'lessons-learned',
      instance: inc.key,
      matchedOn: shared,
      title: `${inc.key} already taught us something about ${ctx.area.name}`,
      detail: lessons.every((l) => l.approvedBy)
        ? `"${inc.summary}" (${age} days ago). Lessons the team approved after it:`
        : `"${inc.summary}" (${age} days ago). The postmortem says:`,
      ...(approvedBy(lessons) ? { approvedBy: approvedBy(lessons) } : {}),
      quotes: lessons.map((l) => l.text),
      evidence: [ref('incident', inc), ...(lessons[0].pageId ? [{ type: 'page', key: lessons[0].pageId, label: lessons[0].pageTitle, url: lessons[0].pageUrl }] : [])],
      fix: {
        type: 'create-subtask',
        label: 'Turn lessons into a checklist',
        payload: { summary: `Lesson ${inc.key}: ${lessons[0].text}`.slice(0, 250), description: lessons.map((l) => `- ${l.text}`).join('\n') },
      },
    });
  }
  return findings.length ? findings : null;
}

export const CHECKS = {
  'active-fire': activeFire,
  'unfinished-dependency': unfinishedDependency,
  'owner-not-involved': ownerNotInvolved,
  'lessons-learned': lessonsLearned,
  'area-broke-before': areaBrokeBefore,
  'stale-runbook': staleRunbook,
  'no-rollback-plan': noRollbackPlan,
};

export const CHECK_META = {
  'active-fire': { name: 'Active fire', defaultLevel: 'must' },
  'unfinished-dependency': { name: 'Unfinished dependency', defaultLevel: 'must' },
  'owner-not-involved': { name: 'Owner not involved', defaultLevel: 'should', escalatesWith: ['area-broke-before', 'lessons-learned'] },
  'lessons-learned': { name: 'Lessons learned', defaultLevel: 'should' },
  'area-broke-before': { name: 'Area broke before', defaultLevel: 'should' },
  'stale-runbook': { name: 'Stale runbook', defaultLevel: 'should' },
  'no-rollback-plan': { name: 'No rollback plan', defaultLevel: 'should' },
};
