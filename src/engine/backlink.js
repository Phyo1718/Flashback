// Incident backlink: when an incident is linked to the change that caused it, show what Precedent recorded on
// that change before it shipped — which findings were raised, who accepted which risk and why, and the release.
// Pure: takes normalised links + ledger entries, returns view data.

const CAUSE_RE = /caus/i; // "is caused by" / "causes" — direction varies by link type and site, so accept both

/** Keys of changes this incident is linked to by a cause relation. */
export function causingChangeKeys(links = []) {
  return [...new Set(links.filter((l) => l.key && CAUSE_RE.test(`${l.relation ?? ''} ${l.type ?? ''}`)).map((l) => l.key))];
}

const tag = (integrity) => (integrity && integrity !== 'ok' && integrity !== 'off' ? { integrity } : {});

/**
 * Summarise one change's ledger for the incident view, oldest first.
 * Returns null when Precedent never recorded anything on that change (nothing to say).
 */
export function summariseLedger(changeKey, entries = [], summary = null) {
  if (!entries.length) return null;
  const sorted = [...entries].sort((a, b) => (a.at < b.at ? -1 : 1));
  const acks = sorted.filter((e) => e.kind === 'ack');
  const fixes = sorted.filter((e) => e.kind === 'fix');
  const release = sorted.filter((e) => e.kind === 'release').at(-1) ?? null;
  return {
    key: changeKey,
    summary,
    firstCheckedAt: sorted[0].at,
    accepted: acks.map(({ title, level, reason, byName, at, integrity }) => ({ title, level, reason, byName, at, ...tag(integrity) })),
    fixed: fixes.map(({ title, detail, byName, at, integrity }) => ({ title, detail, byName, at, ...tag(integrity) })),
    release: release ? { at: release.at, byName: release.byName, verdict: release.verdict, ...tag(release.integrity) } : null,
    tampered: sorted.some((e) => e.integrity === 'tampered'),
  };
}

/** Incidents aren't changes: the panel shows their history instead of a release verdict. */
export const isIncident = (issue) => (issue.labels ?? []).includes('incident') || /incident/i.test(issue.issueType ?? '');
