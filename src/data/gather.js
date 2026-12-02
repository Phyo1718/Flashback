import { jira, confluence, route } from './http.js';
import { adfToText } from './adf.js';
import { extractLessons, stripTags } from '../engine/lessons.js';
import { getConfig } from '../store.js';

// Builds the normalised context (see engine/context.js) for one change, from live Jira/JSM/Confluence data.
// REST is the primary path; every call runs asUser.

export const SYNTH = 'precedent.synthetic'; // issue property holding labelled demo dates
const ISSUE_FIELDS = ['summary', 'status', 'assignee', 'reporter', 'description', 'components', 'labels', 'subtasks', 'issuelinks', 'created', 'priority', 'resolutiondate', 'project', 'issuetype'];
const SERIOUS_PRIORITIES = ['Highest', 'High', 'Critical', 'Blocker'];
const REVIEWED_RE = /last\s+reviewed:?\s*(\d{4}-\d{2}-\d{2})/i;

export const jqlQuote = (s) => `"${String(s).replace(/["\\]/g, '\\$&')}"`;
const cqlQuote = jqlQuote;
export const areaLabel = (area) => `area-${area.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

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
async function resolveArea(fields, config) {
  const comp = fields.components?.[0];
  if (comp) {
    let lead = null;
    try {
      const c = await jira.get(route`/rest/api/3/component/${comp.id}`);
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

async function findIncidents(area, config) {
  const base = config.incidentJql || 'labels = incident';
  const jql = `(${base}) AND (component = ${jqlQuote(area.name)} OR labels = ${jqlQuote(`area:${area.name}`)}) ORDER BY created DESC`;
  let issues = [];
  try {
    issues = await searchJql(jql, ['summary', 'status', 'priority', 'labels', 'created', 'resolutiondate', 'issuelinks'], [SYNTH], 100);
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
      key: i.key,
      summary: f.summary,
      serious: SERIOUS_PRIORITIES.includes(f.priority?.name) || (f.labels ?? []).some((l) => /^sev[-_]?[12]$/i.test(l)),
      resolved: done || !!synth?.resolvedAt,
      occurredAt: synth?.occurredAt ?? f.created,
      resolvedAt: synth?.resolvedAt ?? f.resolutiondate ?? null,
      causedBy: [...new Set([...causedBy, ...(synth?.causedBy ?? [])])],
      synthetic: !!synth,
      status: f.status?.name,
    };
  });
}

async function findPages(area) {
  const cql = `type = page AND label = ${cqlQuote(areaLabel(area.name))}`;
  let results = [];
  try {
    const res = await confluence.get(route`/wiki/rest/api/content/search?cql=${cql}&limit=50&expand=body.storage,version,metadata.labels,history`);
    results = res.results ?? [];
  } catch (e) {
    console.warn('Confluence search failed', e.message);
    return { pages: [], lessons: [] };
  }
  const pages = [];
  const lessons = [];
  for (const p of results) {
    const labels = (p.metadata?.labels?.results ?? []).map((l) => l.name);
    const kind = labels.includes('postmortem') ? 'postmortem' : labels.includes('runbook') ? 'runbook' : 'other';
    const body = p.body?.storage?.value ?? '';
    const reviewed = stripTags(body).match(REVIEWED_RE)?.[1];
    const incLabel = labels.find((l) => l.startsWith('incident-'));
    const incidentKey = incLabel ? incLabel.slice(9).toUpperCase() : null;
    const url = p._links?.base ? `${p._links.base}${p._links.webui}` : p._links?.webui;
    pages.push({
      id: p.id,
      title: p.title,
      url,
      kind,
      incidentKey,
      createdAt: p.history?.createdDate,
      lastReviewedAt: reviewed ? new Date(`${reviewed}T09:00:00Z`).toISOString() : p.version?.when,
      reviewedFromText: !!reviewed,
    });
    if (kind === 'postmortem' && incidentKey) {
      for (const text of extractLessons(body)) lessons.push({ incidentKey, text, pageId: p.id, pageTitle: p.title, pageUrl: url });
    }
  }
  return { pages, lessons };
}

/**
 * @returns {Promise<object|null>} normalised context, or null when the change has no area (panel shows mapping hint)
 */
export async function gatherContext(issueKey, { siteUrl } = {}) {
  const config = await getConfig();
  const issue = await jira.get(route`/rest/api/3/issue/${issueKey}?fields=${ISSUE_FIELDS.join(',')}`);
  const f = issue.fields;
  const area = await resolveArea(f, config);

  const [watchers, subtaskDetails] = await Promise.all([
    jira.get(route`/rest/api/3/issue/${issueKey}/watchers`).catch(() => ({ watchers: [] })),
    f.subtasks?.length
      ? searchJql(`parent = ${issueKey}`, ['summary', 'status', 'created'], [], 50).catch(() => [])
      : Promise.resolve([]),
  ]);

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
      subtasks: subtaskDetails.map((s) => ({ key: s.key, summary: s.fields.summary, statusCategory: s.fields.status?.statusCategory?.key, createdAt: s.fields.created })),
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
    findIncidents(area, config),
    findPages(area),
    searchJql(`component = ${jqlQuote(area.name)} AND key != ${issueKey} AND statusCategory != Done ORDER BY updated DESC`, ['summary', 'status'], [], 20).catch(() => []),
  ]);

  const incidentKeys = new Set(incidents.map((i) => i.key));
  base.issue.links = base.issue.links.map((l) => ({ ...l, isIncidentLink: incidentKeys.has(l.key) }));
  const people = new Set([area.lead?.accountId, base.issue.assigneeId, ...base.issue.watcherIds].filter(Boolean));

  return {
    ...base,
    incidents,
    pages: pages.filter((p) => p.kind !== 'other'),
    lessons,
    related: related.map((r) => ({ key: r.key, summary: r.fields.summary, status: r.fields.status?.name })),
    searched: {
      issues: 1 + related.length + base.issue.links.length + base.issue.subtasks.length,
      incidents: incidents.length,
      pages: pages.length,
      people: people.size,
    },
  };
}
