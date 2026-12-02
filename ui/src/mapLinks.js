// The two-way link between blast-map nodes and findings. Pure (no React), unit-tested from test/mapLinks.test.js.
// A node is linked to a finding when the finding cites it as evidence. Findings with no evidence (e.g. "No
// rollback plan") are about the change itself, so they link to the centre node.

export const CENTER = '__change__';

/** A finding's colour on the map: open findings by level, acknowledged ones as accepted. */
export const findingStatus = (f) => (f.acknowledged ? 'accepted' : f.level);

/** Node ids a finding points at. */
export const nodesForFinding = (f) => (f.evidence?.length ? [...new Set(f.evidence.map((e) => e.key))] : [CENTER]);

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
