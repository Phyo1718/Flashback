import { runCheck, publicResult, me } from './service.js';
import { getConfig, appendLedger } from './store.js';
import { jira, confluence, route } from './data/http.js';
import { adfToText } from './data/adf.js';
import { areaLabel } from './data/gather.js';
import { draftMaterial, parseLessonItems, lessonsPageBody, lessonsPageTitle, lessonsLabels } from './engine/learn.js';
import { DEMO_LABEL, DEMO_LABELS } from './engine/labels.js';


// Learning loop (M12): facts for the Rovo draft, and saving the lessons a human approved.
// Reads and the Confluence write run as the calling user, so the page is theirs and their permissions apply.

async function incidentCheck(incidentKey) {
  const r = await runCheck(incidentKey);
  if (!r.incident) throw new Error(`${incidentKey} is not an incident. Lessons are written from a resolved incident.`);
  return r;
}

/** draft-lessons: everything the agent may draft from, nothing it may not. */
export async function lessonsMaterial(incidentKey) {
  const r = await incidentCheck(incidentKey);
  const ctx = r._ctx;
  const comments = await jira
    .get(route`/rest/api/3/issue/${incidentKey}/comment?orderBy=-created&maxResults=10`)
    .then((res) => (res.comments ?? []).map((c) => adfToText(c.body)))
    .catch(() => []);
  const material = draftMaterial({
    incident: { key: incidentKey, summary: ctx.issue.summary, status: ctx.issue.status, resolved: r.lessons.resolved },
    description: ctx.issue.description,
    comments,
    area: r.lessons.area,
    causes: r.history ?? [],
    existingLessons: r.lessons.existing.map((l) => l.text),
  });
  if (!r.lessons.resolved) material.note = `${incidentKey} is not resolved yet. Lessons can be drafted, but only saved once it is resolved.`;
  if (!r.lessons.area) material.note = `${incidentKey} has no area (component), so lessons would not reach any change. Set a component first.`;
  return material;
}

// Confluence v2 pages API (the v1 content create is gone: 410). The space key comes from page search; v2 wants its id.
async function upsertPage({ existing, spaceKey, title, body }) {
  const storage = { representation: 'storage', value: body };
  if (existing) {
    const cur = await confluence.get(route`/wiki/api/v2/pages/${existing.id}`);
    return confluence.put(route`/wiki/api/v2/pages/${existing.id}`, {
      id: existing.id,
      status: 'current',
      title: cur.title,
      body: storage,
      version: { number: cur.version.number + 1, message: 'Lessons re-approved in Flashback' },
    });
  }
  const space = (await confluence.get(route`/wiki/api/v2/spaces?keys=${spaceKey}`)).results?.[0];
  if (!space) throw new Error(`You can't see the Confluence space ${spaceKey}, so the lessons page can't be written there.`);
  return confluence.post(route`/wiki/api/v2/pages`, { spaceId: space.id, status: 'current', title, body: storage });
}

/**
 * Save approved lessons: companion page (create or replace its list) + signed ledger entry on the incident.
 * @param input  lessons, one per line (or an array): the final text the user approved
 */
export async function saveLessons(incidentKey, input, accountId, { via } = {}) {
  const items = parseLessonItems(input);
  const r = await incidentCheck(incidentKey);
  const { lessons } = r;
  if (!lessons.resolved) throw new Error(`${incidentKey} isn't resolved yet. Resolve it first, then write the lessons.`);
  if (!lessons.area) throw new Error(`${incidentKey} has no area (component), so the lessons would not reach any change. Set a component first.`);

  const ctx = r._ctx;
  const spaceKey = lessons.page?.spaceKey ?? ctx.pages.find((p) => p.spaceKey)?.spaceKey ?? (await getConfig()).demo?.spaceKey ?? null;
  if (!spaceKey) throw new Error(`No Confluence space found for ${lessons.area}: add a runbook or postmortem labelled ${areaLabel(lessons.area)} first.`);

  const user = await me(accountId);
  const at = new Date().toISOString();
  const incident = { key: incidentKey, summary: ctx.issue.summary };
  const title = lessonsPageTitle(incident);
  const page = await upsertPage({ existing: lessons.page, spaceKey, title, body: lessonsPageBody({ incident, area: lessons.area, items, byName: user.displayName, at }) });
  await confluence.post(
    route`/wiki/rest/api/content/${page.id}/label`,
    // lessons on demo incidents are demo data too: the demo reset retires them with the rest
    [...lessonsLabels(incidentKey, areaLabel(lessons.area)), ...(DEMO_LABELS.some((l) => ctx.issue.labels?.includes(l)) ? [DEMO_LABEL] : [])].map((name) => ({ prefix: 'global', name })),
  );
  const url = page._links?.base && page._links?.webui ? `${page._links.base}${page._links.webui}` : lessons.page?.url ?? null;

  await appendLedger(incidentKey, {
    kind: 'lessons',
    title: `Approved ${items.length} lesson${items.length === 1 ? '' : 's'}`,
    detail: page.title ?? title,
    items,
    pageId: String(page.id),
    by: user.accountId,
    byName: user.displayName,
    ...(via ? { via } : {}),
    at,
  });
  return { saved: true, items, page: { id: String(page.id), title: page.title ?? title, url }, area: lessons.area, result: publicResult(await runCheck(incidentKey)) };
}
