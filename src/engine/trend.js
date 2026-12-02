// Risk trend for Release Radar: the verdict each shipped change had when it shipped, per week, with incidents.
// Pure (no Forge imports), unit-tested from test/trend.test.js.
//
// A point is "recorded" when Precedent was there: a signed, untampered `release` ledger entry holds the real verdict.
// Otherwise it is "reconstructed": the change re-checked as of its release date (same as-of path as Hindsight).

const FLAGGED = new Set(['care', 'blocked']);
const DAY = 864e5;

/** Monday 00:00 UTC of the week containing `iso`, as YYYY-MM-DD. */
export function weekStart(iso) {
  const d = new Date(iso);
  const back = (d.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back)).toISOString().slice(0, 10);
}

/** The latest release entry the ledger can vouch for (tampered entries don't count, same rule as M9 acks). */
export function lastRelease(entries = []) {
  const ok = entries.filter((e) => e.kind === 'release' && e.verdict && e.integrity !== 'tampered');
  return ok.sort((a, b) => (a.at < b.at ? -1 : 1)).at(-1) ?? null;
}

/**
 * @param ships     [{ key, summary, releasedAt, verdict, source: 'recorded' | 'reconstructed' }]
 * @param incidents [{ key, summary, occurredAt, changeKey }]
 * @param opts      { now, maxWeeks }  weeks are capped so a project with years of history stays readable
 */
export function buildTrend(ships = [], incidents = [], { now = new Date().toISOString(), maxWeeks = 52 } = {}) {
  // one point per change; a recorded verdict beats a reconstruction of the same change
  const byKey = new Map();
  for (const s of ships) {
    if (!s?.key || !s.releasedAt || !s.verdict) continue;
    const prev = byKey.get(s.key);
    if (!prev || (prev.source !== 'recorded' && s.source === 'recorded')) byKey.set(s.key, s);
  }
  const points = [...byKey.values()];
  const shipOf = new Map(points.map((s) => [s.key, s]));

  const last = weekStart(now);
  const floor = new Date(Date.parse(last) - (maxWeeks - 1) * 7 * DAY).toISOString().slice(0, 10);
  const dated = [...points.map((s) => s.releasedAt), ...incidents.map((i) => i.occurredAt)].filter(Boolean).map(weekStart);
  if (!dated.length) return { weeks: [], summary: summarise([], [], []), text: 'Nothing has shipped yet, so there is no trend.' };
  const first = dated.reduce((a, b) => (a < b ? a : b));
  const start = first < floor ? floor : first;

  const weeks = [];
  for (let t = Date.parse(start); t <= Date.parse(last); t += 7 * DAY) {
    weeks.push({ week: new Date(t).toISOString().slice(0, 10), ready: 0, care: 0, blocked: 0, ships: [], incidents: [] });
  }
  const at = new Map(weeks.map((w) => [w.week, w]));

  for (const s of points.sort((a, b) => (a.releasedAt < b.releasedAt ? -1 : 1))) {
    const w = at.get(weekStart(s.releasedAt));
    if (!w) continue; // older than the window
    w[s.verdict] = (w[s.verdict] ?? 0) + 1;
    w.ships.push({ key: s.key, summary: s.summary ?? null, verdict: s.verdict, source: s.source });
  }
  const inWindow = [];
  for (const i of [...incidents].sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : 1))) {
    const w = at.get(weekStart(i.occurredAt));
    if (!w) continue;
    const cause = shipOf.get(i.changeKey);
    const dot = { key: i.key, summary: i.summary ?? null, changeKey: i.changeKey ?? null, afterFlagged: cause ? FLAGGED.has(cause.verdict) : null };
    w.incidents.push(dot);
    inWindow.push(dot);
  }

  const shown = weeks.flatMap((w) => w.ships);
  const summary = summarise(weeks, shown, inWindow);
  return { weeks, summary, text: describe(summary) };
}

function summarise(weeks, ships, incidents) {
  const known = incidents.filter((i) => i.afterFlagged !== null);
  return {
    weeks: weeks.length,
    ships: ships.length,
    flagged: ships.filter((s) => FLAGGED.has(s.verdict)).length,
    reconstructed: ships.filter((s) => s.source === 'reconstructed').length,
    incidents: incidents.length,
    incidentsKnownCause: known.length,
    afterFlagged: known.filter((i) => i.afterFlagged).length,
  };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function describe(s) {
  if (!s.ships && !s.incidents) return 'Nothing has shipped yet, so there is no trend.';
  const parts = [`Over ${plural(s.weeks, 'week')}, ${s.flagged} of ${plural(s.ships, 'shipped change')} ${s.flagged === 1 ? 'was' : 'were'} flagged when ${s.ships === 1 ? 'it' : 'they'} shipped`];
  if (s.incidentsKnownCause) parts.push(`${s.afterFlagged} of ${plural(s.incidentsKnownCause, 'incident')} followed a flagged ship`);
  const tail = s.reconstructed ? ` ${s.reconstructed} of the verdicts ${s.reconstructed === 1 ? 'is' : 'are'} reconstructed (shipped before Precedent recorded releases).` : '';
  return `${parts.join('; ')}.${tail}`;
}
