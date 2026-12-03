// Judge sandbox (R5): an in-memory "Jira + Confluence" built from the same demo scenario the app seeds
// (src/seed/scenario.js), and resolvers that answer the UI from it with the same pure engine. Nothing leaves the page.
// Pure (no React, no DOM): unit-tested from test/sandbox.test.js.
//
// It mirrors src/data/gather.js (context shape) and src/seed/seed.js (keys, watchers, links, pages, accepted risks).
// Issue keys follow the order the seed creates them in, so they match the demo video (hero = TIX-61).

import { AREAS, BLOCKER, SPACE, CAUSING_CHANGES, INCIDENTS, HISTORY, DEMO_CHANGES, ACCEPTED_RISKS, SYNTH_NOTE, runbooks, postmortemBody } from '../../src/seed/scenario.js';
import { DEMO_LABEL } from '../../src/engine/labels.js';
import { checkChange, DEFAULT_CONFIG } from '../../src/engine/checkChange.js';
import { asOf } from '../../src/engine/context.js';
import { extractLessons } from '../../src/engine/lessons.js';
import { annotateLessons, approvalsFrom, incidentLessons, parseLessonItems, lessonsPageTitle, lessonsPageBody, lessonsLabels } from '../../src/engine/learn.js';
import { verifyAcks, signAck, signEntry, sealLedger, verifyLedger, withIntegrity } from '../../src/engine/integrity.js';
import { appendEntry, ledgerEntries } from '../../src/engine/ledger.js';
import { lastRelease } from '../../src/engine/trend.js';
import { releaseDateOf, acceptedOutcomes, acceptedBefore } from '../../src/engine/eval.js';
import { byRisk, changeRow, ledgerForProject } from '../../src/engine/radar.js';
import { causingChangeKeys, summariseLedger, isIncident } from '../../src/engine/backlink.js';
import { shipPoint, replayRows, assembleReplay } from '../../src/engine/replayModel.js';

export const PROJECT = 'TIX';
const FIRST_CHANGE = 43; // the demo site's numbering after its latest reset, so keys match the video
const FIRST_INCIDENT = 15;
const DAY = 864e5;
export const OWNER = { accountId: 'demo-owner', displayName: 'Robin Ito (demo)' };
export const YOU = { accountId: 'sandbox-you', displayName: 'You (sandbox)' };
const SERIOUS = ['Highest', 'High', 'Critical', 'Blocker'];
const REVIEWED_RE = /last\s+reviewed:?\s*(\d{4}-\d{2}-\d{2})/i;
export const areaLabel = (area) => `area-${area.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

/**
 * Sandbox stand-in for the HMAC ledger key: a keyed FNV-1a hash. Not cryptography, only so the same integrity code
 * runs and shows "signed" entries; the real app uses HMAC-SHA256 with a key only it holds.
 */
export function sandboxHmac(message) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const ch of `flashback-sandbox|${message}`) {
    const c = ch.codePointAt(0);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/** Build the world. `now` (ms) anchors every relative date, exactly like seeding does. */
export function createWorld(now = Date.now()) {
  const iso = (daysAgo, hours = 0) => new Date(now - daysAgo * DAY + hours * 36e5).toISOString();
  const issues = new Map();
  const keyOf = {};
  const items = [
    ...CAUSING_CHANGES.map((c) => ({ ...c, done: true })),
    ...HISTORY.map(([area, summary, releasedDaysAgo], i) => ({ id: `h${i}`, area, summary, releasedDaysAgo, description: 'Rollback: revert the release.', done: true })),
    BLOCKER,
    ...DEMO_CHANGES,
  ];
  items.forEach((it, i) => {
    const key = `${PROJECT}-${FIRST_CHANGE + i}`;
    keyOf[it.id] = key;
    issues.set(key, {
      key,
      id: String(10000 + i),
      projectKey: PROJECT,
      summary: it.summary,
      description: `${it.description}\n\n${SYNTH_NOTE}`,
      done: !!it.done,
      labels: [DEMO_LABEL],
      issueType: 'Task',
      area: it.area,
      assigneeId: null,
      reporterId: OWNER.accountId,
      // the seeding user owns every area and auto-watches what they create; the seed unwatches the hero
      watcherIds: it.hero ? [] : [OWNER.accountId],
      subtasks: [],
      links: [],
      releasedAt: it.releasedDaysAgo != null ? iso(it.releasedDaysAgo) : null,
      createdAt: iso(it.releasedDaysAgo != null ? it.releasedDaysAgo + 10 : 12),
      hero: !!it.hero,
    });
  });
  INCIDENTS.forEach((inc, i) => {
    const key = `INC-${FIRST_INCIDENT + i}`;
    keyOf[inc.id] = key;
    issues.set(key, {
      key,
      id: String(20000 + i),
      projectKey: 'INC',
      summary: inc.summary,
      description: `${inc.summary}. Duration ${inc.hours}h.\n\n${SYNTH_NOTE}`,
      done: true,
      labels: ['incident', inc.priority === 'Highest' ? 'sev1' : 'sev2', DEMO_LABEL],
      issueType: 'Incident',
      priority: inc.priority,
      area: inc.area,
      assigneeId: null,
      reporterId: OWNER.accountId,
      watcherIds: [OWNER.accountId],
      subtasks: [],
      links: [],
      occurredAt: iso(inc.daysAgo),
      resolvedAt: iso(inc.daysAgo, inc.hours),
      causedBy: inc.causedBy ? [keyOf[inc.causedBy]] : [],
      createdAt: iso(inc.daysAgo),
    });
  });
  const link = (from, to, type, relFrom, relTo) => {
    issues.get(from).links.push({ key: to, type, relation: relFrom });
    issues.get(to).links.push({ key: from, type, relation: relTo });
  };
  link(keyOf['blocked-dep'], keyOf.blocker, 'Blocks', 'is blocked by', 'blocks');
  for (const inc of INCIDENTS) if (inc.causedBy) link(keyOf[inc.id], keyOf[inc.causedBy], 'Causes', 'is caused by', 'causes');

  const pages = [
    ...runbooks().map((r) => ({ id: `rb-${areaLabel(r.area)}`, title: r.title, body: r.body, labels: ['runbook', areaLabel(r.area), DEMO_LABEL], createdAt: new Date(now).toISOString(), version: new Date(now).toISOString() })),
    ...INCIDENTS.filter((i) => i.lessons).map((i) => {
      const key = keyOf[i.id];
      return { id: `pm-${key}`, title: `Postmortem ${key}: ${i.summary}`, body: postmortemBody(i, key), labels: ['postmortem', areaLabel(i.area), `incident-${key.toLowerCase()}`, DEMO_LABEL], createdAt: new Date(now).toISOString(), version: new Date(now).toISOString() };
    }),
  ];

  const world = { now, issues, pages, acks: new Map(), ledgers: new Map(), keyOf, config: { ...DEFAULT_CONFIG, incidentJql: 'labels = incident', levels: { ...DEFAULT_CONFIG.levels } }, seq: 100 };

  // accepted risks, dated just before each change's release, on the finding the engine raised as of that day (as seed.js)
  const shipped = new Map([...CAUSING_CHANGES, ...HISTORY.map(([, , releasedDaysAgo], i) => ({ id: `h${i}`, releasedDaysAgo }))].map((c) => [c.id, c]));
  for (const a of ACCEPTED_RISKS) {
    const key = keyOf[a.change];
    const c = shipped.get(a.change);
    const at = iso(c.releasedDaysAgo + a.daysBeforeRelease);
    const { findings } = checkChange(asOf(contextOf(world, key), at));
    const f = findings.find((x) => x.checkId === a.check && x.canAcknowledge) ?? findings.find((x) => x.canAcknowledge);
    if (f) addAck(world, key, f.id, { by: OWNER.accountId, byName: OWNER.displayName, at, reason: a.reason, title: f.title, level: f.level, quotes: f.quotes ?? null, via: 'demo data' });
  }
  return world;
}

// ---- storage (mirrors src/store.js on top of the same pure integrity + ledger code) ----

function addAck(world, issueKey, findingId, entry) {
  const acks = world.acks.get(issueKey) ?? {};
  acks[findingId] = signAck(sandboxHmac, issueKey, findingId, entry);
  world.acks.set(issueKey, acks);
  appendLedger(world, issueKey, { kind: 'ack', findingId, ...entry });
}

function appendLedger(world, issueKey, entry) {
  const at = entry.at ?? new Date().toISOString();
  const doc = world.ledgers.get(issueKey) ?? null;
  world.ledgers.set(issueKey, sealLedger(sandboxHmac, issueKey, appendEntry(doc, signEntry(sandboxHmac, issueKey, doc, { ...entry, at }))));
}

const ledgerOf = (world, key) => ledgerEntries(key, { entries: verifyLedger(sandboxHmac, key, world.ledgers.get(key)).entries });
const verifiedAcks = (world, key) => verifyAcks(sandboxHmac, key, world.acks.get(key) ?? {});

// ---- context (mirrors src/data/gather.js) ----

const statusOf = (i) => (i.done ? { status: 'Done', statusCategory: 'done' } : { status: 'In Progress', statusCategory: 'indeterminate' });

function normalisePage(p) {
  const kind = p.labels.includes('postmortem') ? 'postmortem' : p.labels.includes('runbook') ? 'runbook' : 'other';
  const reviewed = p.body.replace(/<[^>]+>/g, ' ').match(REVIEWED_RE)?.[1];
  const inc = p.labels.find((l) => l.startsWith('incident-'));
  return {
    id: p.id,
    title: p.title,
    url: null,
    kind,
    labels: p.labels,
    incidentKey: inc ? inc.slice(9).toUpperCase() : null,
    spaceKey: SPACE.key,
    createdAt: p.createdAt,
    lastReviewedAt: reviewed ? new Date(`${reviewed}T09:00:00Z`).toISOString() : p.version,
    reviewedFromText: !!reviewed,
  };
}

function incidentsIn(world, area) {
  return [...world.issues.values()]
    .filter((i) => i.labels.includes('incident') && i.area === area)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .map((i) => ({
      id: i.id,
      key: i.key,
      summary: i.summary,
      serious: SERIOUS.includes(i.priority) || i.labels.some((l) => /^sev[-_]?[12]$/i.test(l)),
      resolved: true,
      occurredAt: i.occurredAt,
      resolvedAt: i.resolvedAt,
      causedBy: i.causedBy ?? [],
      synthetic: true,
      status: 'Done',
      lessonApprovals: world.ledgers.has(i.key) ? approvalsFrom(ledgerOf(world, i.key)) : null,
    }));
}

/** The normalised context for one issue (see src/engine/context.js). */
export function contextOf(world, key) {
  const i = world.issues.get(key);
  if (!i) throw new Error(`${key} does not exist in the sandbox`);
  const area = i.area ? { key: i.area, name: i.area, source: 'component', lead: { ...OWNER } } : null;
  const links = i.links.map((l) => {
    const other = world.issues.get(l.key);
    return { id: `${key}-${l.key}`, key: l.key, summary: other?.summary, ...(other ? { status: statusOf(other).status, statusCategory: statusOf(other).statusCategory } : {}), type: l.type, relation: l.relation };
  });
  const base = {
    now: new Date().toISOString(),
    issue: {
      key,
      id: i.id,
      projectKey: i.projectKey,
      summary: i.summary,
      ...statusOf(i),
      labels: i.labels,
      issueType: i.issueType,
      assigneeId: i.assigneeId,
      assignee: null,
      reporterId: i.reporterId,
      watcherIds: [...i.watcherIds],
      description: i.description,
      subtasks: i.subtasks.map((s) => ({ ...s })),
      links,
    },
    area,
    incidents: [],
    pages: [],
    lessons: [],
    config: world.config,
  };
  if (!area) return { ...base, searched: { issues: 1, incidents: 0, pages: 0, people: 0 } };
  const incidents = incidentsIn(world, area.name);
  const pages = world.pages.filter((p) => p.labels.includes(areaLabel(area.name))).map(normalisePage);
  const lessons = [];
  for (const p of world.pages.filter((x) => x.labels.includes(areaLabel(area.name)))) {
    const page = normalisePage(p);
    if (page.kind === 'postmortem' && page.incidentKey) for (const text of extractLessons(p.body)) lessons.push({ incidentKey: page.incidentKey, text, pageId: page.id, pageTitle: page.title, pageUrl: null });
  }
  const approvals = new Map(incidents.filter((x) => x.lessonApprovals).map((x) => [x.key, x.lessonApprovals]));
  const incidentKeys = new Set(incidents.map((x) => x.key));
  base.issue.links = base.issue.links.map((l) => ({ ...l, isIncidentLink: incidentKeys.has(l.key) }));
  const related = [...world.issues.values()].filter((x) => x.area === area.name && x.key !== key && !x.done && !x.labels.includes('incident'));
  const people = new Set([area.lead?.accountId, base.issue.assigneeId, ...base.issue.watcherIds].filter(Boolean));
  return {
    ...base,
    incidents,
    pages: pages.filter((p) => p.kind !== 'other'),
    lessons: annotateLessons(lessons, new Map(pages.map((p) => [p.id, p])), approvals),
    related: related.map((r) => ({ key: r.key, summary: r.summary, status: statusOf(r).status })),
    searched: { issues: 1 + related.length + base.issue.links.length + base.issue.subtasks.length, incidents: incidents.length, pages: pages.length, people: people.size },
  };
}

// ---- resolvers (mirror src/service.js, src/radar.js, src/lessons.js) ----

function mapData(ctx) {
  return {
    area: ctx.area,
    incidents: ctx.incidents.map(({ key, summary, serious, resolved, occurredAt, synthetic, status }) => ({ key, summary, serious, resolved, occurredAt, synthetic, status })),
    pages: ctx.pages.map(({ id, title, url, kind, lastReviewedAt, incidentKey }) => ({ id, title, url, kind, lastReviewedAt, incidentKey })),
    people: [ctx.area?.lead].filter(Boolean),
    related: ctx.related ?? [],
    links: ctx.issue.links.map(({ key, summary, relation, statusCategory }) => ({ key, summary, relation, statusCategory })),
  };
}

const changeOf = (world, key) => {
  const i = world.issues.get(key);
  const entries = ledgerOf(world, key);
  return { key, summary: i.summary, area: i.area, releasedAt: releaseDateOf({ recordedAt: lastRelease(entries)?.at, synthReleasedAt: i.releasedAt }), ackEntries: entries.filter((e) => e.kind === 'ack') };
};

export function runCheck(world, key) {
  const ctx = contextOf(world, key);
  const history = causingChangeKeys(ctx.issue.links).slice(0, 5).map((k) => summariseLedger(k, ledgerOf(world, k), ctx.issue.links.find((l) => l.key === k)?.summary ?? null)).filter(Boolean);
  if (isIncident(ctx.issue)) {
    const self = ctx.incidents.find((x) => x.key === key);
    const changes = [...world.issues.values()].filter((x) => x.area === ctx.area?.name && x.done && !x.labels.includes('incident') && world.ledgers.has(x.key)).map((x) => ({ ...changeOf(world, x.key), areaIncidents: [self] }));
    return { issueKey: key, incident: true, history, riskBefore: self ? acceptedBefore(self, changes) : [], lessons: incidentLessons(ctx), issue: { key, summary: ctx.issue.summary, status: ctx.issue.status }, verdict: 'ready', findings: [], searched: ctx.searched, _ctx: ctx };
  }
  const acks = verifiedAcks(world, key);
  const result = withIntegrity(checkChange(ctx, acks.trusted), acks);
  return { issueKey: key, history, issue: { key, summary: ctx.issue.summary, status: ctx.issue.status, statusCategory: ctx.issue.statusCategory }, ...result, map: mapData(ctx), _ctx: ctx };
}

const pub = ({ _ctx, ...rest }) => rest;

function fix(world, key, finding) {
  const i = world.issues.get(key);
  const f = finding.fix;
  switch (f.type) {
    case 'link-issues':
      for (const k of f.payload.keys) {
        i.links.push({ key: k, type: 'Relates', relation: 'relates to' });
        world.issues.get(k)?.links.push({ key, type: 'Relates', relation: 'relates to' });
      }
      return `Linked ${f.payload.keys.join(', ')}`;
    case 'add-watcher':
      i.watcherIds.push(f.payload.accountId);
      return `Added ${OWNER.displayName} as reviewer`;
    case 'create-subtask': {
      const sub = { key: `${PROJECT}-${world.seq++}`, summary: f.payload.summary, statusCategory: 'new', createdAt: new Date().toISOString() };
      i.subtasks.push(sub);
      return `Created ${sub.key}: ${sub.summary}`;
    }
    case 'ping':
      return `Pinged the assignee of ${f.payload.keys.join(', ')} (in the sandbox nobody is notified)`;
    default:
      throw new Error('This finding has no automatic fix');
  }
}

/** Every resolver the UI calls, answered from the world. `issueKey` stands in for the Forge context's issue. */
export function createResolvers(world) {
  const r = {
    getCheck: ({ issueKey }) => pub(runCheck(world, issueKey)),
    fixFinding: ({ issueKey, findingId }) => {
      const finding = runCheck(world, issueKey).findings.find((f) => f.id === findingId);
      if (!finding) throw new Error('That finding no longer applies. Refresh to see the current state.');
      if (!finding.fix) throw new Error('This finding has no automatic fix');
      const done = fix(world, issueKey, finding);
      appendLedger(world, issueKey, { kind: 'fix', findingId, title: finding.title, level: finding.level, detail: done, by: YOU.accountId, byName: YOU.displayName });
      return { ...pub(runCheck(world, issueKey)), fixed: done };
    },
    acknowledgeFinding: ({ issueKey, findingId, reason }) => {
      const text = String(reason ?? '').trim();
      if (text.length < 5) throw new Error('Please give a reason (at least 5 characters). It is recorded in the risk ledger.');
      if (text.length > 500) throw new Error('Reason is too long (max 500 characters).');
      const finding = runCheck(world, issueKey).findings.find((f) => f.id === findingId);
      if (!finding) throw new Error('That finding no longer applies. Refresh to see the current state.');
      if (!finding.canAcknowledge) throw new Error('Must-fix findings cannot be acknowledged. Fix them, or ask an admin to change the check level.');
      addAck(world, issueKey, findingId, { by: YOU.accountId, byName: YOU.displayName, at: new Date().toISOString(), reason: text, title: finding.title, level: finding.level, quotes: finding.quotes ?? null });
      return pub(runCheck(world, issueKey));
    },
    markReleased: ({ issueKey }) => {
      const res = runCheck(world, issueKey);
      if (res.verdict === 'blocked') {
        const must = res.findings.filter((f) => f.level === 'must' && !f.acknowledged).map((f) => f.title);
        return { released: false, reason: `Blocked by ${must.length} must-fix item${must.length > 1 ? 's' : ''}: ${must.join('; ')}`, result: pub(res) };
      }
      world.issues.get(issueKey).done = true;
      appendLedger(world, issueKey, { kind: 'release', title: `Released with verdict "${res.verdict}"`, detail: res.acceptedRisks.length ? `${res.acceptedRisks.length} accepted risk(s): ${res.acceptedRisks.map((a) => a.title).join('; ')}` : 'No open risks', verdict: res.verdict, checks: [...new Set(res.findings.map((f) => f.checkId))], by: YOU.accountId, byName: YOU.displayName, status: 'Done' });
      return { released: true, status: 'Done', result: pub(runCheck(world, issueKey)) };
    },
    saveLessons: ({ issueKey, items: input }) => {
      const items = parseLessonItems(input);
      const res = runCheck(world, issueKey);
      if (!res.lessons?.area) throw new Error(`${issueKey} has no area, so the lessons would not reach any change.`);
      const at = new Date().toISOString();
      const incident = { key: issueKey, summary: res.issue.summary };
      const title = lessonsPageTitle(incident);
      const id = `lessons-${issueKey}`;
      world.pages = world.pages.filter((p) => p.id !== id);
      world.pages.push({ id, title, body: lessonsPageBody({ incident, area: res.lessons.area, items, byName: YOU.displayName, at }), labels: [...lessonsLabels(issueKey, areaLabel(res.lessons.area)), DEMO_LABEL], createdAt: at, version: at });
      appendLedger(world, issueKey, { kind: 'lessons', title: `Approved ${items.length} lesson${items.length === 1 ? '' : 's'}`, detail: title, items, pageId: id, by: YOU.accountId, byName: YOU.displayName, at });
      return { saved: true, items, page: { id, title, url: null }, area: res.lessons.area, result: pub(runCheck(world, issueKey)) };
    },
    radarChanges: () => {
      const open = [...world.issues.values()].filter((i) => i.projectKey === PROJECT && !i.done);
      const rows = open.map((i) => changeRow(runCheck(world, i.key)));
      return { changes: byRisk(rows), limit: 15 };
    },
    radarLedger: () => {
      const keys = [...world.ledgers.keys()].filter((k) => k.startsWith(`${PROJECT}-`));
      const shipped = keys.filter((k) => world.issues.get(k)?.done).map((k) => ({ ...changeOf(world, k), areaIncidents: incidentsIn(world, world.issues.get(k).area) })).filter((c) => c.releasedAt);
      const outcomes = new Map(acceptedOutcomes(shipped).map((o) => [`${o.changeKey}|${o.ack.findingId}|${o.ack.at}`, { releasedAt: o.releasedAt, followedBy: o.followedBy }]));
      const entries = keys
        .flatMap((k) => ledgerOf(world, k).map((e) => ({ ...e, issueSummary: world.issues.get(k)?.summary ?? null })))
        .map((e) => {
          const o = outcomes.get(`${e.issueKey}|${e.findingId}|${e.at}`);
          return e.kind === 'ack' && o ? { ...e, outcome: o } : e;
        })
        .sort((a, b) => (a.at < b.at ? 1 : -1));
      return ledgerForProject(entries, PROJECT).slice(0, 200);
    },
    radarReplay: () => {
      const all = [...world.issues.values()];
      const pairs = all
        .filter((i) => i.labels.includes('incident') && i.causedBy?.some((k) => k.startsWith(`${PROJECT}-`)))
        .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
        .map((i) => ({ incidentKey: i.key, changeKey: i.causedBy[0], summary: i.summary, occurredAt: i.occurredAt, synthetic: true }));
      const ctxs = new Map();
      const ctxOf = (k) => (ctxs.has(k) ? ctxs.get(k) : ctxs.set(k, contextOf(world, k)).get(k));
      const ships = all
        .filter((i) => i.projectKey === PROJECT && i.done)
        .map((i) => {
          const c = changeOf(world, i.key);
          return shipPoint({ key: i.key, summary: i.summary, releasedAt: c.releasedAt, entries: ledgerOf(world, i.key), ctx: ctxOf(i.key), synthetic: true });
        })
        .filter(Boolean)
        .sort((a, b) => (a.releasedAt < b.releasedAt ? 1 : -1))
        .slice(0, 25);
      const { replays, skipped } = replayRows(pairs, ctxOf, (k) => world.issues.get(k)?.releasedAt ?? null);
      return assembleReplay({ pairs, ships, replays, skipped, config: world.config, limit: 25 });
    },
  };
  return r;
}
