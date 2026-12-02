import { CHECK_META } from './checks.js';

// Pure validation for admin settings. Only whitelisted keys survive; anything else is rejected loudly.

const LEVELS = ['must', 'should', 'off'];
const NUMBERS = { windowDays: [1, 730], lessonsWindowDays: [1, 1825], staleDays: [1, 730] };
const PROJECT_RE = /^[A-Z][A-Z0-9_]{0,19}$/;
const AREA_RE = /^[A-Za-z0-9][\w .:-]{0,59}$/;
const MAX_MAPPINGS = 50;
const MAX_JQL = 500;

/** @returns {object} a clean patch for setConfig; throws Error with a user-readable message. */
export function validateSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Settings must be an object');
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (k === 'levels') {
      if (!v || typeof v !== 'object') throw new Error('levels must be an object');
      out.levels = {};
      for (const [id, level] of Object.entries(v)) {
        if (!CHECK_META[id]) throw new Error(`Unknown check: ${id}`);
        if (!LEVELS.includes(level)) throw new Error(`Level for ${CHECK_META[id].name} must be must, should or off`);
        out.levels[id] = level;
      }
    } else if (k in NUMBERS) {
      const [min, max] = NUMBERS[k];
      if (!Number.isInteger(v) || v < min || v > max) throw new Error(`${k} must be a whole number from ${min} to ${max}`);
      out[k] = v;
    } else if (k === 'allowMustAcknowledge') {
      if (typeof v !== 'boolean') throw new Error('allowMustAcknowledge must be true or false');
      out[k] = v;
    } else if (k === 'incidentJql') {
      if (typeof v !== 'string' || v.length > MAX_JQL) throw new Error(`Incident JQL must be text up to ${MAX_JQL} characters`);
      out[k] = v.trim();
    } else if (k === 'areaMapping') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('areaMapping must be an object');
      const entries = Object.entries(v);
      if (entries.length > MAX_MAPPINGS) throw new Error(`At most ${MAX_MAPPINGS} mappings`);
      out.areaMapping = {};
      for (const [project, area] of entries) {
        if (!PROJECT_RE.test(project)) throw new Error(`Invalid project key: ${project}`);
        if (typeof area !== 'string' || !AREA_RE.test(area.trim())) throw new Error(`Invalid area for ${project}`);
        out.areaMapping[project] = area.trim();
      }
    } else {
      throw new Error(`Unknown setting: ${k}`);
    }
  }
  return out;
}

/** Which rule gives an issue its area (same order as gather.resolveArea). */
export function areaSource(fields, areaMapping = {}) {
  if (fields.components?.length) return 'component';
  if ((fields.labels ?? []).some((l) => l.startsWith('area:'))) return 'label';
  if (areaMapping[fields.project?.key]) return 'mapping';
  return 'none';
}

/** Coverage per project: counts by source + example keys without an area. */
export function coverageSummary(projectKey, issues, areaMapping = {}) {
  const counts = { component: 0, label: 0, mapping: 0, none: 0 };
  const missing = [];
  for (const i of issues) {
    const s = areaSource({ ...i.fields, project: { key: projectKey } }, areaMapping);
    counts[s]++;
    if (s === 'none' && missing.length < 5) missing.push(i.key);
  }
  return { projectKey, sampled: issues.length, covered: issues.length - counts.none, counts, missing };
}
