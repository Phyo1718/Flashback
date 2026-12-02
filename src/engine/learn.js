// Learning loop (M12): turn a resolved incident into approved lessons the next change in the area is checked against.
// Pure (no Forge imports), unit-tested from test/learn.test.js.
//
// AI drafts (the Rovo agent, from the facts below), a human approves, rules decide (#9 Lessons quotes the text).
// Approved lessons go to a companion Confluence page, not into the old postmortem: editing that page would move its
// dates and blur Hindsight. The companion page's creation date is when the lessons were written, so the as-of replay
// leaves them out for changes that shipped earlier.

import { LESSONS_LABEL, LESSONS_LABELS } from './labels.js';
export { LESSONS_LABEL };
export const MIN_ITEM = 8;
export const MAX_ITEM = 300;
export const MAX_ITEMS = 6;

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const BULLET = /^\s*(?:[-*•‣–]|\d{1,2}[.)]|\[\s?[x ]?\s?\])\s*/i;

/**
 * Lessons as the user (or Rovo, after the user said yes) typed them: one per line or an array.
 * @returns {string[]} cleaned items. Throws a readable Error when the input can't be saved as is.
 */
export function parseLessonItems(input) {
  if (typeof input !== 'string' && !Array.isArray(input)) throw new Error('Write at least one lesson (one per line).');
  if ((Array.isArray(input) ? input.join('\n') : input).length > 4000) throw new Error('That is too long to save as lessons. Keep the actions, drop the story.');
  const raw = Array.isArray(input) ? input : input.split(/\r?\n/);
  const items = [];
  for (const line of raw) {
    const text = String(line ?? '').replace(CONTROL, '').replace(BULLET, '').replace(/\s+/g, ' ').trim();
    if (text && !items.includes(text)) items.push(text);
  }
  if (!items.length) throw new Error('Write at least one lesson (one per line).');
  if (items.length > MAX_ITEMS) throw new Error(`Keep it to ${MAX_ITEMS} lessons or fewer; the best ones get acted on.`);
  const short = items.find((t) => t.length < MIN_ITEM);
  if (short) throw new Error(`"${short}" is too short to act on. Say what to do differently (at least ${MIN_ITEM} characters).`);
  const long = items.find((t) => t.length > MAX_ITEM);
  if (long) throw new Error(`One lesson is over ${MAX_ITEM} characters. Split it, or keep the action and drop the story.`);
  return items;
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeXhtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export const lessonsPageTitle = (incident) => `Lessons: ${incident.key} ${incident.summary ?? ''}`.trim().slice(0, 255);

export const lessonsLabels = (incidentKey, areaLabel) => ['postmortem', `incident-${incidentKey.toLowerCase()}`, areaLabel, LESSONS_LABEL];

/**
 * Confluence storage XHTML. The "Action items" heading is one the lessons parser already reads, so extractLessons()
 * returns exactly `items`. No "Last reviewed" line: the page's own creation date is its history.
 */
export function lessonsPageBody({ incident, area, items, byName, at }) {
  const day = String(at).slice(0, 10);
  return [
    `<p>Approved by <strong>${escapeXhtml(byName)}</strong> in Flashback on ${escapeXhtml(day)}, after incident ${escapeXhtml(incident.key)}: ${escapeXhtml(incident.summary ?? '')}.</p>`,
    `<h2>Action items</h2>`,
    `<ul>${items.map((t) => `<li>${escapeXhtml(t)}</li>`).join('')}</ul>`,
    `<p><em>Flashback quotes these on every new change in ${escapeXhtml(area)}. Change them by writing the lessons again from the incident in Jira, so the approval stays on record.</em></p>`,
  ].join('\n');
}

/**
 * Who approved which lesson text, from the incident's verified ledger. Entries edited outside Flashback don't count
 * (same rule as accepted risks), so a hand-edited page shows its text but not "approved by".
 * @returns {Map<string, {byName, at}>} latest approval per exact text
 */
export function approvalsFrom(entries = []) {
  const map = new Map();
  const ok = entries.filter((e) => e.kind === 'lessons' && Array.isArray(e.items) && e.integrity !== 'tampered').sort((a, b) => (a.at < b.at ? -1 : 1));
  for (const e of ok) for (const t of e.items) map.set(t, { byName: e.byName ?? 'Unknown', at: e.at });
  return map;
}

/** Lessons from Flashback's companion pages carry when they were written and, if the ledger vouches, who approved. */
export function annotateLessons(lessons, pagesById, approvalsByIncident) {
  return lessons.map((l) => {
    const page = pagesById.get(l.pageId);
    if (!LESSONS_LABELS.some((x) => page?.labels?.includes(x))) return l;
    const approvedBy = approvalsByIncident.get(l.incidentKey)?.get(l.text) ?? null;
    return { ...l, writtenAt: page.createdAt ?? null, ...(approvedBy ? { approvedBy } : {}) };
  });
}

const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/**
 * What the Rovo agent drafts from: facts only, trimmed. Comment authors are left out (not needed to draft lessons;
 * GDPR minimisation). Who accepted a risk on the causing change stays: that is the accountability record.
 */
export function draftMaterial({ incident, description, comments = [], area, causes = [], existingLessons = [] }) {
  return {
    incident: { key: incident.key, summary: incident.summary, status: incident.status, resolved: !!incident.resolved },
    area: area ?? null,
    description: clip(description, 2000) || null,
    comments: comments.slice(0, 10).map((c) => clip(c, 500)).filter(Boolean),
    causedBy: causes.map((c) => ({
      key: c.key,
      summary: c.summary ?? null,
      releasedWith: c.release?.verdict ?? null,
      acceptedRisks: (c.accepted ?? []).map((a) => ({ risk: a.title, reason: a.reason, acceptedBy: a.byName })),
      fixedBeforeRelease: (c.fixed ?? []).map((f) => f.title),
    })),
    lessonsAlreadyWritten: existingLessons,
    howToDraft:
      'Draft 2 to 4 action items for the next change in this area, each one sentence that says what to do differently, ' +
      'grounded only in the facts above. Do not repeat lessons already written. Show them to the user, let them edit, ' +
      'and call save-lessons only after they explicitly approve the final text.',
  };
}

/** What the incident panel shows: lessons already on record for this incident and whether new ones can be written. */
export function incidentLessons(ctx) {
  const key = ctx.issue.key;
  const self = (ctx.incidents ?? []).find((i) => i.key === key);
  const page = (ctx.pages ?? []).find((p) => p.incidentKey === key && LESSONS_LABELS.some((x) => p.labels?.includes(x))) ?? null;
  return {
    area: ctx.area?.name ?? null,
    resolved: ctx.issue.statusCategory === 'done' || !!self?.resolved,
    existing: (ctx.lessons ?? [])
      .filter((l) => l.incidentKey === key)
      .map(({ text, pageTitle, pageUrl, approvedBy }) => ({ text, pageTitle, pageUrl: pageUrl ?? null, approvedBy: approvedBy ?? null })),
    page: page ? { id: page.id, title: page.title, url: page.url ?? null, spaceKey: page.spaceKey ?? null } : null,
  };
}
