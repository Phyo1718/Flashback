import { jira, confluence, route } from './http.js';
import { adfToText } from './adf.js';
import { extractLessons, stripTags } from '../engine/lessons.js';
import { areaFromLabels } from '../engine/runbook.js';
import { getConfig, verifiedLedger } from '../store.js';
import { LEDGER_PROP } from '../engine/ledger.js';
import { annotateLessons, approvalsFrom } from '../engine/learn.js';

// Builds the normalised context (see engine/context.js) for one change, from live Jira/JSM/Confluence data.
// REST is the primary path; every call runs asUser.

export const SYNTH = 'flashback.synthetic'; // issue property holding labelled demo dates
const ISSUE_FIELDS = ['summary', 'status', 'assignee', 'reporter', 'description', 'components', 'labels', 'subtasks', 'issuelinks', 'created', 'priority', 'resolutiondate', 'project', 'issuetype'];
const SERIOUS_PRIORITIES = ['Highest', 'High', 'Critical', 'Blocker'];
const REVIEWED_RE = /last\s+reviewed:?\s*(\d{4}-\d{2}-\d{2})/i;

export const jqlQuote = (s) => `"${String(s).replace(/["\\]/g, '\\$&')}"`;
const cqlQuote = jqlQuote;
export const areaLabel = (area) => `area-${area.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

/** Per-request memo: Release Radar checks ~15 changes that mostly share one area, so area lookups run once. */
const memo = (cache, key, fn) => {
  if (!cache) return fn();
  if (!cache.has(key)) cache.set(key, fn().catch((e) => (cache.delete(key), Promise.reject(e))));
  return cache.get(key);
};

function normaliseLinks(issuelinks = []) {
  return issuelinks.map((l) => {
    const other = l.inwardIssue ?? l.outwardIssue;
    return {
      id: l.id,
      key: other?.key,
      summary: other?.fields?.summary,
      status: other?.fields?.status?.name,
      statusCategory: other?.fields?.status?.statusCategory?.key,
      type: l.type?.name,
      // relation from THIS issue's point of view, e.g. "is blocked by", "relates to"
      relation: l.inwardIssue ? l.type?.inward : l.type?.outward,
    };
  });
}

/** Resolve the change's area: component → "area:" label → configured mapping. */
async function resolveArea(fields, config, cache) {
  const comp = fields.components?.[0];
  if (comp) {
    let lead = null;
    try {
      const c = await memo(cache, `component:${comp.id}`, () => jira.get(route`/rest/api/3/component/${comp.id}`));
      if (c.lead) lead = { accountId: c.lead.accountId, displayName: c.lead.displayName };
    } catch {
      /* component lookup is best-effort */
    }
    return { key: comp.name, name: comp.name, source: 'component', lead };
  }
  const label = fields.labels?.find((l) => l.startsWith('area:'));
  if (label) return { key: label.slice(5), name: label.slice(5), source: 'label', lead: null };
  const mapped = config.areaMapping?.[fields.project?.key];
  if (mapped) return { key: mapped, name: mapped, source: 'mapping', lead: null };
  return null;
}

export async function searchJql(jql, fields, properties = [], max = 100) {
  const res = await jira.post(route`/rest/api/3/search/jql`, { jql, fields, properties, maxResults: max });
  return res.issues ?? [];
}

export async function findIncidents(area, config) {
  const base = config.incidentJql || 'labels = incident';
  const jql = `(${base}) AND (component = ${jqlQuote(area.name)} OR labels = ${jqlQuote(`area:${area.name}`)}) ORDER BY created DESC`;
  let issues = [];
  try {
    // the incident's ledger rides along: it holds who approved its lessons (M12)
    issues = await searchJql(jql, ['summary', 'status', 'priority', 'labels', 'created', 'resolutiondate', 'issuelinks'], [SYNTH, LEDGER_PROP], 100);
  } catch (e) {
    // component name may not exist anywhere yet → JQL error; treat as "no incidents"
    if (e.status !== 400) throw e;
  }
  return issues.map((i) => {
    const f = i.fields;
    const synth = i.properties?.[SYNTH] ?? null;
    const done = f.status?.statusCategory?.key === 'done';
    const causedBy = normaliseLinks(f.issuelinks).filter((l) => /caus/i.test(l.type ?? '')).map((l) => l.key);
    return {
      id: i.id,
      key: i.key,
      summary: f.summary,
      serious: SERIOUS_PRIORITIES.includes(f.priority?.name) || (f.labels ?? []).some((l) => /^sev[-_]?[12]$/i.test(l)),
      resolved: done || !!synth?.resolvedAt,
      occurredAt: synth?.occurredAt ?? f.created,
      resolvedAt: synth?.resolvedAt ?? f.resolutiondate ?? null,
      causedBy: [...new Set([...causedBy, ...(synth?.causedBy ?? [])])],
      synthetic: !!synth,
      status: f.status?.name,
      lessonApprovals: i.properties?.[LEDGER_PROP] ? approvalsFrom(verifiedLedger(i.key, i.properties[LEDGER_PROP]).entries) : null,
    };
  });
}

const PAGE_EXPAND = 'body.storage,version,metadata.labels,history,space';

/** Confluence REST content → normalised page (see engine/context.js). */
/**
 * Absolute page URL. The search API puts `_links.base` ("https://site/wiki") on the response, not on each result, so
 * a result alone only has the relative webui path ("/spaces/…"), which opened as a 404 on the Jira host.
 */
export function pageUrl(links, base) {
  const webui = links?.webui;
  if (!webui) return null;
  if (/^https?:/.test(webui)) return webui;
  const root = links?.base ?? base ?? '/wiki';
  return `${root.replace(/\/$/, '')}${webui.startsWith('/') ? '' : '/'}${webui}`;
}

function normalisePage(p, base) {
  const labels = (p.metadata?.labels?.results ?? []).map((l) => l.name);
  const kind = labels.includes('postmortem') ? 'postmortem' : labels.includes('runbook') ? 'runbook' : 'other';
  const reviewed = stripTags(p.body?.storage?.value ?? '').match(REVIEWED_RE)?.[1];
  const incLabel = labels.find((l) => l.startsWith('incident-'));
  return {
    id: p.id,
    title: p.title,
    url: pageUrl(p._links, base),
    kind,
    labels,
    incidentKey: incLabel ? incLabel.slice(9).toUpperCase() : null,
    spaceKey: p.space?.key ?? null,
    createdAt: p.history?.createdDate,
    lastReviewedAt: reviewed ? new Date(`${reviewed}T09:00:00Z`).toISOString() : p.version?.when,
    reviewedFromText: !!reviewed,
  };
}

async function findPages(area) {
  const cql = `type = page AND label = ${cqlQuote(areaLabel(area.name))}`;
  let results = [];
  let base = null;
  try {
    const res = await confluence.get(route`/wiki/rest/api/content/search?cql=${cql}&limit=50&expand=${PAGE_EXPAND}`);
    results = res.results ?? [];
    base = res._links?.base ?? null;
  } catch (e) {
    console.warn('Confluence search failed', e.message);
    return { pages: [], lessons: [] };
  }
  const pages = [];
  const lessons = [];
  for (const p of results) {
    const page = normalisePage(p, base);
    pages.push(page);
    if (page.kind === 'postmortem' && page.incidentKey) {
      for (const text of extractLessons(p.body?.storage?.value ?? '')) lessons.push({ incidentKey: page.incidentKey, text, pageId: page.id, pageTitle: page.title, pageUrl: page.url });
    }
  }
  return { pages, lessons };
}

/**
 * @returns {Promise<object|null>} normalised context, or null when the change has no area (panel shows mapping hint)
 */
export async function gatherContext(issueKey, { siteUrl, cache } = {}) {
  const [config, issue] = await Promise.all([memo(cache, 'config', getConfig), jira.get(route`/rest/api/3/issue/${issueKey}?fields=${ISSUE_FIELDS.join(',')}`)]);
  const f = issue.fields;
  const area = await resolveArea(f, config, cache);

  const [watchers, subtaskSearch] = await Promise.all([
    jira.get(route`/rest/api/3/issue/${issueKey}/watchers`).catch(() => ({ watchers: [] })),
    f.subtasks?.length
      ? searchJql(`parent = ${issueKey}`, ['created'], [], 50).catch(() => [])
      : Promise.resolve([]),
  ]);
  // Subtasks come from the issue itself (read-your-writes); search is indexed with a delay, so a subtask created a
  // second ago by a fix would be missing and the finding would come straight back. Search only adds created dates.
  const createdOf = new Map(subtaskSearch.map((s) => [s.key, s.fields?.created]));
  const subtasks = (f.subtasks ?? []).map((s) => ({ key: s.key, summary: s.fields?.summary, statusCategory: s.fields?.status?.statusCategory?.key, createdAt: createdOf.get(s.key) }));

  const base = {
    now: new Date().toISOString(),
    issue: {
      key: issue.key,
      id: issue.id,
      projectKey: f.project?.key,
      summary: f.summary,
      status: f.status?.name,
      statusCategory: f.status?.statusCategory?.key,
      labels: f.labels ?? [],
      issueType: f.issuetype?.name ?? null,
      assigneeId: f.assignee?.accountId ?? null,
      assignee: f.assignee ? { accountId: f.assignee.accountId, displayName: f.assignee.displayName } : null,
      reporterId: f.reporter?.accountId ?? null,
      watcherIds: (watchers.watchers ?? []).map((w) => w.accountId),
      description: adfToText(f.description),
      subtasks,
      links: normaliseLinks(f.issuelinks),
    },
    area,
    incidents: [],
    pages: [],
    lessons: [],
    config,
    siteUrl,
  };
  if (!area) return { ...base, searched: { issues: 1, incidents: 0, pages: 0, people: 0 } };

  const [incidents, { pages, lessons }, related] = await Promise.all([
    memo(cache, `incidents:${area.name}`, () => findIncidents(area, config)),
    memo(cache, `pages:${area.name}`, () => findPages(area)),
    searchJql(`component = ${jqlQuote(area.name)} AND key != ${issueKey} AND statusCategory != Done ORDER BY updated DESC`, ['summary', 'status'], [], 20).catch(() => []),
  ]);

  const incidentKeys = new Set(incidents.map((i) => i.key));
  const approvals = new Map(incidents.filter((i) => i.lessonApprovals).map((i) => [i.key, i.lessonApprovals]));
  const datedLessons = annotateLessons(lessons, new Map(pages.map((p) => [p.id, p])), approvals);
  base.issue.links = base.issue.links.map((l) => ({ ...l, isIncidentLink: incidentKeys.has(l.key) }));
  const people = new Set([area.lead?.accountId, base.issue.assigneeId, ...base.issue.watcherIds].filter(Boolean));

  return {
    ...base,
    incidents,
    pages: pages.filter((p) => p.kind !== 'other'),
    lessons: datedLessons,
    related: related.map((r) => ({ key: r.key, summary: r.fields.summary, status: r.fields.status?.name })),
    searched: {
      issues: 1 + related.length + base.issue.links.length + base.issue.subtasks.length,
      incidents: incidents.length,
      pages: pages.length,
      people: people.size,
    },
  };
}

/**
 * Byline context for one Confluence page: the page plus incidents in its area (from its "area-*" label).
 * @returns {Promise<{page, area, incidents, config}|null>} null when the page isn't an area runbook
 */
export async function gatherPage(contentId) {
  // v2 endpoints: the v1 content read is refused asApp ("scope does not match"), and the byline may run asApp.
  const [p, labels] = await Promise.all([
    confluence.get(route`/wiki/api/v2/pages/${contentId}?body-format=storage`),
    confluence.get(route`/wiki/api/v2/pages/${contentId}/labels?limit=100`),
  ]);
  const page = normalisePage({
    id: p.id,
    title: p.title,
    _links: p._links,
    body: p.body,
    version: { when: p.version?.createdAt },
    history: { createdDate: p.createdAt },
    metadata: { labels: { results: labels?.results ?? [] } },
  });
  const areaName = areaFromLabels(page.labels);
  if (page.kind !== 'runbook' || !areaName) return null;
  const config = await getConfig();
  const incidents = await findIncidents({ name: areaName }, config);
  return { page, area: areaName, incidents, config };
}
