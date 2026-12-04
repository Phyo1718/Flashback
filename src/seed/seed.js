import { getAppContext } from '@forge/api';
import { jira, confluence, route, assumeTrustedRoute } from '../data/http.js';
import { ISSUE_KEY_RE } from '../service.js';
import { panelPropertyKey, panelOpenValue } from '../engine/panel.js';
import { textToAdf } from '../data/adf.js';
import { areaLabel, gatherContext } from '../data/gather.js';
import { asOf } from '../engine/context.js';
import { checkChange } from '../engine/checkChange.js';
import { getSeed, setSeed, setConfig, getConfig, clearIssueData, clearReplayCache, addAck } from '../store.js';
import { pickDoneTransition } from './transitions.js';
import { AREAS, BLOCKER, SPACE, PROJECTS, COMPONENTS, SYNTH_NOTE, CAUSING_CHANGES, INCIDENTS, HISTORY, DEMO_CHANGES, ACCEPTED_RISKS, runbooks, postmortemBody } from './scenario.js';
import { DEMO_LABEL, DEMO_LABELS, STALE_LABEL } from '../engine/labels.js';

// "Load demo scenario" — runs as a sequence of small steps invoked one by one from the UI, so each stays
// well inside the 25 s resolver limit and the user sees progress. State lives in KVS under `seed`.
// Everything runs asUser: only a Jira/Confluence admin can seed, and only into their own site.

export const STEPS = [
  { id: 'reset', label: 'Clearing previous demo' },
  { id: 'project-changes', label: 'Creating Ticketing project' },
  { id: 'project-incidents', label: 'Creating Incidents project' },
  { id: 'components', label: 'Adding components' },
  { id: 'changes', label: 'Creating change history' },
  { id: 'incidents', label: 'Recording past incidents' },
  { id: 'incident-links', label: 'Linking incidents to the changes that caused them' },
  { id: 'confluence', label: 'Writing runbooks and postmortems' },
  { id: 'accepted-risks', label: 'Recording risks accepted before release' },
  { id: 'finish', label: 'Wrapping up' },
];

const SYNTH = 'flashback.synthetic';
const daysAgoIso = (d, h = 0) => new Date(Date.now() - d * 864e5 + h * 36e5).toISOString();

async function exists(r) {
  try {
    await jira.get(r);
    return true;
  } catch (e) {
    if (e.status === 404) return false;
    throw e;
  }
}

async function pickProjectKey(base) {
  for (const k of [base, `${base}D`, `${base}X`, `${base}Z`]) if (!(await exists(route`/rest/api/3/project/${k}`))) return k;
  throw new Error(`Project keys ${base}… are all taken`);
}

// Idempotent: a step that timed out may already have created the project, so reuse it by exact name.
async function findProjectByName(name) {
  const res = await jira.get(route`/rest/api/3/project/search?query=${name}&maxResults=50`);
  return (res.values ?? []).find((p) => p.name === name) ?? null;
}

async function ensureProject(def, leadAccountId, jsm) {
  const found = await findProjectByName(def.name);
  if (found) return { key: found.key, jsm: found.projectTypeKey === 'service_desk' };
  const key = await pickProjectKey(def.key);
  await createProject(key, def.name, leadAccountId, jsm);
  return { key, jsm };
}

async function createProject(key, name, leadAccountId, jsm) {
  const body = jsm
    ? { key, name, projectTypeKey: 'service_desk', projectTemplateKey: 'com.atlassian.servicedesk:simplified-it-service-management', leadAccountId, assigneeType: 'UNASSIGNED' }
    : { key, name, projectTypeKey: 'software', projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic', leadAccountId, assigneeType: 'UNASSIGNED' };
  await jira.post(route`/rest/api/3/project`, body);
}

async function issueTypes(projectKey) {
  const res = await jira.get(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
  return res.issueTypes ?? res.values ?? [];
}

async function transitionTo(issueKey, matcher) {
  const { transitions } = await jira.get(route`/rest/api/3/issue/${issueKey}/transitions`);
  const t = transitions.find(matcher);
  if (t) await jira.post(route`/rest/api/3/issue/${issueKey}/transitions`, { transition: { id: t.id } });
  return !!t;
}
/** Resolve an issue properly (not "Canceled"): up to 3 steps through the workflow, with a resolution when allowed. */
async function resolveIssue(issueKey) {
  for (let hop = 0; hop < 3; hop++) {
    const { transitions } = await jira.get(route`/rest/api/3/issue/${issueKey}/transitions`);
    const pick = pickDoneTransition(transitions);
    if (!pick) return false;
    const body = { transition: { id: pick.transition.id } };
    if (pick.final) {
      // "Resolved" queues filter on resolution; not every transition screen accepts the field, so fall back without it
      await jira.post(route`/rest/api/3/issue/${issueKey}/transitions`, { ...body, fields: { resolution: { name: 'Done' } } }).catch(() => jira.post(route`/rest/api/3/issue/${issueKey}/transitions`, body));
      return true;
    }
    await jira.post(route`/rest/api/3/issue/${issueKey}/transitions`, body);
  }
  return false;
}
const toInProgress = (t) => t.to?.statusCategory?.key === 'indeterminate';

const mapIncidents = ({ key, jsm }) => ({ incidentsKey: key, jsm });

const setProp = (key, value) => jira.put(route`/rest/api/3/issue/${key}/properties/${SYNTH}`, value);

// Time budget: a step that runs long saves its progress and yields; the UI calls again and it resumes.
// Each unit of work runs at most once (cursor in KVS), so a resumed step never duplicates issues or pages.
const BUDGET_MS = 15000;
let deadline = Infinity;
class Yield extends Error {}
const checkTime = () => {
  if (Date.now() > deadline) throw new Yield('time budget used, resuming');
};
async function eachOnce(state, name, items, fn) {
  state.cursor ??= {};
  for (let i = state.cursor[name] ?? 0; i < items.length; i++) {
    checkTime();
    await fn(items[i], i);
    state.cursor[name] = i + 1;
  }
}
// Leftovers from an earlier run that the platform killed before progress was saved. Only issues carrying the
// demo label inside the demo project are touched, never anything else.
async function clearDemoIssues(state, name, projectKey) {
  await once(state, `${name}-find`, async () => {
    const jql = `project = "${projectKey}" AND labels in (${DEMO_LABELS.map((l) => `"${l}"`).join(', ')})`;
    const res = await jira.get(route`/rest/api/3/search/jql?jql=${jql}&fields=key&maxResults=100`);
    state[`${name}Stale`] = (res.issues ?? []).map((i) => i.key);
  });
  await eachOnce(state, `${name}-delete`, state[`${name}Stale`] ?? [], (key) => retireIssue(key));
  return state[`${name}Stale`] ?? [];
}

const STALE_PREFIX = '[stale demo';
// Old demo pages: rename (titles must be unique per space, and the space is reused; the page id keeps a page retired by
// this reset from clashing with the same page retired by an earlier one) and swap every label for
// the stale label, so neither the runbook nor the lessons search can find them. Page stays readable; nothing deleted.
async function retirePage(id) {
  const page = await confluence.get(route`/wiki/api/v2/pages/${id}?body-format=storage`);
  if (!page.title.startsWith(STALE_PREFIX)) {
    await confluence.put(route`/wiki/api/v2/pages/${id}`, {
      id,
      status: 'current',
      title: `${STALE_PREFIX} ${id}] ${page.title}`.slice(0, 255),
      body: { representation: 'storage', value: page.body.storage.value },
      version: { number: page.version.number + 1, message: 'Flashback demo reset' },
    });
  }
  const { results = [] } = await confluence.get(route`/wiki/api/v2/pages/${id}/labels?limit=100`);
  for (const l of results.filter((x) => x.name !== STALE_LABEL)) {
    await confluence.del(route`/wiki/rest/api/content/${id}/label?name=${l.name}`).catch((e) => {
      if (e.status !== 404) throw e;
    });
  }
  await confluence.post(route`/wiki/rest/api/content/${id}/label`, [{ prefix: 'global', name: STALE_LABEL }]);
}

// Delete if allowed; new projects often don't grant "Delete issues" even to the creator. Otherwise make the
// issue inert: no components and no incident/area/demo labels, so no check can pick it up as evidence.
async function retireIssue(key) {
  try {
    await jira.del(route`/rest/api/3/issue/${key}?deleteSubtasks=true`);
  } catch (e) {
    if (e.status !== 403) throw e;
    const { fields } = await jira.get(route`/rest/api/3/issue/${key}?fields=summary`);
    const summary = fields.summary.startsWith('[stale demo]') ? fields.summary : `[stale demo] ${fields.summary}`.slice(0, 255);
    await jira.put(route`/rest/api/3/issue/${key}`, { fields: { summary, components: [], labels: [STALE_LABEL] } });
  }
}

async function once(state, name, fn) {
  state.cursor ??= {};
  if (state.cursor[name]) return;
  checkTime();
  await fn();
  state.cursor[name] = 1;
}

const steps = {
  // Reset: retire the previous demo (issues, pages, acknowledgements/ledger) before seeding fresh. No-op on a first load.
  // Scope is strictly the demo: issues with a demo label (current or legacy) in the demo projects, pages with a demo label.
  async reset(state) {
    await once(state, 'prev', async () => {
      state.prev = (await getConfig()).demo ?? null;
    });
    if (!state.prev) return;
    const retired = [];
    for (const project of [state.prev.changesKey, state.prev.incidentsKey].filter(Boolean)) {
      retired.push(...(await clearDemoIssues(state, `reset-${project}`, project)));
    }
    await eachOnce(state, 'kvs', retired, (key) => clearIssueData(key).catch((e) => Promise.reject(new Error(`clear data ${key}: ${e.message}`))));
    await once(state, 'pages-find', async () => {
      const cql = `type = page AND label in (${DEMO_LABELS.map((l) => `"${l}"`).join(', ')})`;
      const res = await confluence.get(route`/wiki/rest/api/content/search?cql=${cql}&limit=100`);
      state.stalePages = (res.results ?? []).map((p) => p.id);
    });
    await eachOnce(state, 'pages', state.stalePages ?? [], (id) => retirePage(id).catch((e) => Promise.reject(new Error(`page ${id}: ${e.message}`))));
  },

  // Project creation is split into separate steps: JSM project creation alone can take most of the 25 s limit.
  async 'project-changes'(state) {
    const me = await jira.get(route`/rest/api/3/myself`);
    // The demo owner is always the person seeding. We never pick other real users: findings would @mention them.
    state.me = { accountId: me.accountId, displayName: me.displayName };
    state.changesKey = (await ensureProject(PROJECTS.changes, me.accountId, false)).key;
    state.keys = {};
  },

  async 'project-incidents'(state) {
    try {
      Object.assign(state, mapIncidents(await ensureProject(PROJECTS.incidents, state.me.accountId, true)));
    } catch (e) {
      console.warn('JSM project creation failed, falling back to a software project', e.message);
      Object.assign(state, mapIncidents(await ensureProject(PROJECTS.incidents, state.me.accountId, false)));
    }
  },

  async components(state) {
    for (const [project, names] of [[state.changesKey, COMPONENTS], [state.incidentsKey, COMPONENTS.filter((n) => n !== AREAS.quiet)]]) {
      const have = new Set((await jira.get(route`/rest/api/3/project/${project}/components`)).map((c) => c.name));
      for (const name of names.filter((n) => !have.has(n))) {
        await jira.post(route`/rest/api/3/component`, { name, project, leadAccountId: state.me.accountId, assigneeType: 'UNASSIGNED' });
      }
    }
  },

  async changes(state) {
    const blocker = BLOCKER;
    const items = [
      ...CAUSING_CHANGES.map((c) => ({ ...c, done: true })),
      ...HISTORY.map(([area, summary, releasedDaysAgo], i) => ({ id: `h${i}`, area, summary, releasedDaysAgo, description: 'Rollback: revert the release.', done: true })),
      blocker,
      ...DEMO_CHANGES,
    ];

    await clearDemoIssues(state, 'changes', state.changesKey);
    await once(state, 'bulk', async () => {
      const types = await issueTypes(state.changesKey);
      const type = types.find((t) => !t.subtask && /task/i.test(t.name)) ?? types.find((t) => !t.subtask && /story/i.test(t.name)) ?? types.find((t) => !t.subtask);
      const res = await jira.post(route`/rest/api/3/issue/bulk`, {
        issueUpdates: items.map((it) => ({
          fields: {
            project: { key: state.changesKey },
            issuetype: { id: type.id },
            summary: it.summary,
            components: [{ name: it.area }],
            labels: [DEMO_LABEL],
            description: textToAdf(`${it.description}\n\n${SYNTH_NOTE}`),
          },
        })),
      });
      if (res.errors?.length) throw new Error(`Bulk create errors: ${JSON.stringify(res.errors).slice(0, 300)}`);
      res.issues.forEach((iss, i) => (state.keys[items[i].id] = iss.key));
    });

    const shipped = items.filter((x) => x.releasedDaysAgo != null); // causing changes + history: synthetic release dates for Hindsight and the risk trend
    await eachOnce(state, 'props', shipped, (c) => setProp(state.keys[c.id], { releasedAt: daysAgoIso(c.releasedDaysAgo), note: 'synthetic demo date' }));
    await eachOnce(state, 'done', items.filter((x) => x.done), (it) => resolveIssue(state.keys[it.id]));
    await eachOnce(state, 'in-progress', [blocker, ...DEMO_CHANGES], (it) => transitionTo(state.keys[it.id], toInProgress));

    // The hero change must not already involve the owner (= the seeding user, who auto-watches what they create).
    await once(state, 'unwatch', () => jira.del(route`/rest/api/3/issue/${state.keys.hero}/watchers?accountId=${state.me.accountId}`).catch(() => {}));

    // "Show refund ETA" is blocked by the unfinished endpoint. Verify direction by reading it back.
    await once(state, 'block-link', async () => {
      await jira.post(route`/rest/api/3/issueLink`, { type: { name: 'Blocks' }, inwardIssue: { key: state.keys['blocked-dep'] }, outwardIssue: { key: state.keys.blocker } });
      const check = await jira.get(route`/rest/api/3/issue/${state.keys['blocked-dep']}?fields=issuelinks`);
      const link = check.fields.issuelinks.find((l) => (l.inwardIssue ?? l.outwardIssue)?.key === state.keys.blocker);
      const relation = link?.inwardIssue ? link.type.inward : link?.type.outward;
      if (link && !/blocked by/i.test(relation ?? '')) {
        await jira.del(route`/rest/api/3/issueLink/${link.id}`);
        await jira.post(route`/rest/api/3/issueLink`, { type: { name: 'Blocks' }, inwardIssue: { key: state.keys.blocker }, outwardIssue: { key: state.keys['blocked-dep'] } });
      }
    });
  },

  async incidents(state) {
    state.incidentKeys ??= {};
    await clearDemoIssues(state, 'incidents', state.incidentsKey);
    await once(state, 'type', async () => {
      const types = await issueTypes(state.incidentsKey);
      state.incidentTypeId = (types.find((t) => /incident/i.test(t.name)) ?? types.find((t) => !t.subtask && /bug/i.test(t.name)) ?? types.find((t) => !t.subtask)).id;
    });
    await eachOnce(state, 'create', INCIDENTS, async (inc) => {
      const fields = {
        project: { key: state.incidentsKey },
        issuetype: { id: state.incidentTypeId },
        summary: inc.summary,
        components: [{ name: inc.area }],
        labels: ['incident', inc.priority === 'Highest' ? 'sev1' : 'sev2', DEMO_LABEL],
        priority: { name: inc.priority },
        description: textToAdf(`${inc.summary}. Duration ${inc.hours}h.\n\n${SYNTH_NOTE}`),
      };
      let created;
      try {
        created = await jira.post(route`/rest/api/3/issue`, { fields });
      } catch (e) {
        delete fields.priority; // some JSM screens don't expose priority; severity labels still apply
        created = await jira.post(route`/rest/api/3/issue`, { fields });
      }
      state.incidentKeys[inc.id] = created.key;
      await setProp(created.key, {
        occurredAt: daysAgoIso(inc.daysAgo),
        resolvedAt: daysAgoIso(inc.daysAgo, inc.hours),
        causedBy: inc.causedBy ? [state.keys[inc.causedBy]] : [],
        note: 'synthetic demo dates',
      });
    });
  },

  async 'incident-links'(state) {
    await once(state, 'link-type', async () => {
      const { issueLinkTypes } = await jira.get(route`/rest/api/3/issueLinkType`);
      state.causeLinkType = issueLinkTypes.find((t) => /caus/i.test(`${t.name} ${t.inward} ${t.outward}`))?.name ?? 'Relates';
    });
    await eachOnce(state, 'links', INCIDENTS, async (inc) => {
      const key = state.incidentKeys[inc.id];
      if (inc.causedBy) {
        await jira.post(route`/rest/api/3/issueLink`, {
          type: { name: state.causeLinkType },
          // Jira's API is inverted: inwardIssue gets the *outward* phrase. This makes the incident read
          // "is caused by TIX-x" (verified on the demo site; the engine itself is direction-agnostic).
          inwardIssue: { key: state.keys[inc.causedBy] },
          outwardIssue: { key },
        }).catch((e) => console.warn('link failed', e.message));
      }
      await resolveIssue(key).catch((e) => console.warn('resolve failed', key, e.message));
    });
  },

  async confluence(state) {
    await once(state, 'space', async () => {
      // Reset: reuse the previous demo space instead of creating TIXOPS123, TIXOPS456… on every run.
      if (state.prev?.spaceKey) {
        const res = await confluence.get(route`/wiki/api/v2/spaces?keys=${state.prev.spaceKey}`);
        if (res.results?.length) {
          state.spaceKey = state.prev.spaceKey;
          // A space reused from before the rename keeps its old name ("… (Precedent demo)"): bring it up to date.
          // Best effort: a failed rename only leaves the old name, it never stops the seed.
          if (res.results[0].name !== SPACE.name) {
            await confluence
              .put(route`/wiki/rest/api/space/${state.spaceKey}`, { name: SPACE.name, description: { plain: { value: SYNTH_NOTE, representation: 'plain' } } })
              .catch((e) => console.warn('Could not rename the reused demo space', e.message));
          }
          return;
        }
      }
      // No existence pre-check: GET /wiki/rest/api/space/{key} is removed (410) and v2 would need a new scope.
      // Try the base key; if it's taken (e.g. re-seed), retry with a fresh suffixed key.
      const create = (key) => confluence.post(route`/wiki/rest/api/space`, { key, name: SPACE.name, description: { plain: { value: SYNTH_NOTE, representation: 'plain' } } });
      let spaceKey = SPACE.key;
      try {
        await create(spaceKey);
      } catch (e) {
        if (e.status !== 400 && e.status !== 409) throw e;
        spaceKey = `${SPACE.key}${Math.floor(Math.random() * 900 + 100)}`;
        await create(spaceKey);
      }
      state.spaceKey = spaceKey;
    });
    // v1 content create is removed (410); v2 page create needs the numeric space id.
    await once(state, 'space-id', async () => {
      const res = await confluence.get(route`/wiki/api/v2/spaces?keys=${state.spaceKey}`);
      state.spaceId = res.results?.[0]?.id;
      if (!state.spaceId) throw new Error(`Space ${state.spaceKey} not found`);
    });

    const pages = [
      ...runbooks().map((r) => ({ title: r.title, body: r.body, labels: ['runbook', areaLabel(r.area), DEMO_LABEL] })),
      ...INCIDENTS.filter((i) => i.lessons).map((i) => {
        const key = state.incidentKeys[i.id];
        return { title: `Postmortem ${key}: ${i.summary}`, body: postmortemBody(i, key), labels: ['postmortem', areaLabel(i.area), `incident-${key.toLowerCase()}`, DEMO_LABEL] };
      }),
    ];
    await eachOnce(state, 'pages', pages, async (p) => {
      const created = await confluence.post(route`/wiki/api/v2/pages`, {
        spaceId: state.spaceId,
        status: 'current',
        title: p.title,
        body: { representation: 'storage', value: p.body },
      });
      await confluence.post(route`/wiki/rest/api/content/${created.id}/label`, p.labels.map((name) => ({ prefix: 'global', name })));
    });
  },

  // Signed acceptances dated just before each change's synthetic release. The finding id comes from the engine itself
  // (as of the release date), so the ack matches what Flashback would have raised then. Reason text is labelled [demo].
  async 'accepted-risks'(state) {
    const shipped = new Map([...CAUSING_CHANGES, ...HISTORY.map(([, , releasedDaysAgo], i) => ({ id: `h${i}`, releasedDaysAgo }))].map((c) => [c.id, c]));
    await eachOnce(state, 'acks', ACCEPTED_RISKS, async (a) => {
      const key = state.keys[a.change];
      const c = shipped.get(a.change);
      if (!key || !c) return console.warn('accepted risk: unknown change', a.change);
      const at = daysAgoIso(c.releasedDaysAgo + a.daysBeforeRelease);
      const { findings } = checkChange(asOf(await gatherContext(key), at));
      const f = findings.find((x) => x.checkId === a.check && x.canAcknowledge) ?? findings.find((x) => x.canAcknowledge);
      if (!f) return console.warn('accepted risk: nothing to accept on', key);
      await addAck(key, f.id, { by: state.me.accountId, byName: state.me.displayName, at, reason: a.reason, title: f.title, level: f.level, quotes: f.quotes ?? null, via: 'demo data' });
    });
  },

  async finish(state) {
    await clearReplayCache(state.changesKey); // Hindsight + risk trend still point at the retired issues otherwise
    await setConfig({ incidentJql: 'labels = incident', demo: { changesKey: state.changesKey, incidentsKey: state.incidentsKey, spaceKey: state.spaceKey } });
    state.heroKey = state.keys.hero;
    state.contrastKey = state.keys.contrast;
    await openPanels([...DEMO_CHANGES.map((c) => state.keys[c.id]), ...Object.values(state.incidentKeys ?? {})]);
    state.done = true;
  },
};

/**
 * Pre-open the Flashback panel on the demo issues people open first (engine/panel.js explains the property).
 * Best effort only: any failure (no app context, changed format, permission) is logged and ignored, so the seed
 * always finishes and the panel at worst needs its usual one click.
 */
async function openPanels(keys) {
  try {
    const { appAri, environmentAri } = getAppContext();
    const propKey = panelPropertyKey(appAri?.appId, environmentAri?.environmentId);
    if (!propKey) return;
    // The property key contains "/" (an ARI), which the route`` helper rejects as path manipulation. Both parts are
    // encoded here and come from trusted sources: issue keys the seeder just created, ids from the Forge runtime.
    const safe = keys.filter((k) => typeof k === 'string' && ISSUE_KEY_RE.test(k));
    const results = await Promise.allSettled(
      safe.map(async (key) =>
        jira.put(assumeTrustedRoute(`/rest/api/3/issue/${encodeURIComponent(key)}/properties/${encodeURIComponent(propKey)}`), panelOpenValue()),
      ),
    );
    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length) console.warn(`Panel pre-open: ${failed.length} of ${results.length} failed`, failed[0].reason?.message);
  } catch (e) {
    console.warn('Panel pre-open skipped', e.message);
  }
}

export async function seedStatus() {
  const s = await getSeed();
  return { steps: STEPS, state: s ? { next: s.next, done: !!s.done, heroKey: s.heroKey, contrastKey: s.contrastKey, error: s.error ?? null, changesKey: s.changesKey } : null };
}

/** Run the next pending step. Call repeatedly until state.done. */
export async function runNextStep({ restart = false } = {}) {
  let s = (await getSeed()) ?? { next: 0 };
  if (restart || s.done) s = { next: 0 };
  const step = STEPS[s.next];
  if (!step) return seedStatus();
  deadline = Date.now() + BUDGET_MS;
  try {
    await steps[step.id](s);
    s.next += 1;
    s.cursor = {};
    s.error = null;
  } catch (e) {
    if (e instanceof Yield) {
      await setSeed(s); // partial progress; same step continues on the next call
      return seedStatus();
    }
    console.error(`seed step ${step.id} failed`, e);
    s.error = `${step.label}: ${e.message}`;
  }
  await setSeed(s);
  return seedStatus();
}
