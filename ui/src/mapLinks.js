// The two-way link between blast-map nodes and findings. Pure (no React), unit-tested from test/mapLinks.test.js.
// A node is linked to a finding when the finding cites it as evidence. Findings with no evidence (e.g. "No
// rollback plan") are about the change itself, so they link to the centre node.

export const CENTER = '__change__';

/** A finding's colour on the map: open findings by level, acknowledged ones as accepted. */
export const findingStatus = (f) => (f.acknowledged ? 'accepted' : f.level);

/** The seal node an accepted finding gets on the map (R3): who accepted it, and why. */
export const sealId = (f) => `seal:${f.id}`;

/** Node ids a finding points at (an accepted finding also points at its seal). */
export const nodesForFinding = (f) => [
  ...(f.evidence?.length ? [...new Set(f.evidence.map((e) => e.key))] : [CENTER]),
  ...(f.acknowledged ? [sealId(f)] : []),
];

/** Findings that point at a node. */
export const findingsForNode = (nodeId, findings) => findings.filter((f) => nodesForFinding(f).includes(nodeId));

/** Worst status among the findings on a node: must > should > accepted > fine. */
export function nodeStatus(nodeId, findings) {
  const st = findingsForNode(nodeId, findings).map(findingStatus);
  return ['must', 'should', 'accepted'].find((s) => st.includes(s)) ?? 'fine';
}

/** Filter chips: 'all' | 'must' | 'should' | 'accepted'. */
export const matchesFilter = (status, filter) => filter === 'all' || status === filter;

/** How many findings fall under each chip, for the chip counts. */
export function filterCounts(findings) {
  const c = { all: findings.length, must: 0, should: 0, accepted: 0 };
  for (const f of findings) c[findingStatus(f)] += 1;
  return c;
}

const RANK = { must: 0, should: 1 };

/**
 * Guided tour order: flagged nodes only, must-fix before review, then inside-out (the change, then incidents and
 * pages, then people and other changes). Stable within a ring, so the tour follows the map's own layout.
 */
export const tourSteps = (nodes) =>
  nodes
    .map((n, i) => ({ n, i }))
    .filter(({ n }) => n.status in RANK)
    .sort((a, b) => RANK[a.n.status] - RANK[b.n.status] || (a.n.ring ?? 0) - (b.n.ring ?? 0) || a.i - b.i)
    .map(({ n }) => n.id);

/** Rovo prompt per verdict ("Ask Flashback why"). Null when there is nothing to ask about. */
export function askPrompt(result) {
  const key = result?.issue?.key;
  if (!key) return null;
  if (result.verdict === 'blocked') return `Why is ${key} blocked, and what clears it?`;
  if (result.verdict === 'care') return `${key} is "Ship with care": which risks should we review or accept before release, and why?`;
  return null;
}
