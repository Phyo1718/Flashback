// Risk receipts (R3): every accepted risk as a receipt with a stamp saying how it turned out. Pure (no React),
// unit-tested from test/receipts.test.js. Same 30-day window and same join as the M13 scorecard (engine/eval.js).

export const WATCH_DAYS = 30;
const DAY = 864e5;

/**
 * @param entry ledger ack entry, optionally with `outcome` { releasedAt, followedBy: [{ key, daysAfter, causedByThisChange }] }
 * @returns { kind: 'bit' | 'nearby' | 'held' | 'watching' | 'pending', label, detail, incident? }
 */
export function receiptStamp(entry, now = new Date().toISOString()) {
  const o = entry.outcome;
  if (!o?.releasedAt) return { kind: 'pending', label: 'Not shipped yet', detail: 'The outcome is tracked from the day it ships.' };
  const caused = o.followedBy.find((i) => i.causedByThisChange);
  if (caused) return { kind: 'bit', label: 'Bit back', detail: `${caused.key}, ${dayText(caused.daysAfter)} after release, caused by this change.`, incident: caused };
  const near = o.followedBy[0];
  if (near) return { kind: 'nearby', label: 'Incident nearby', detail: `${near.key}, ${dayText(near.daysAfter)} after release, same area (not linked as cause).`, incident: near };
  const elapsed = Math.floor((Date.parse(now) - Date.parse(o.releasedAt)) / DAY);
  if (elapsed >= WATCH_DAYS) return { kind: 'held', label: 'Held up', detail: `No incident in the ${WATCH_DAYS} days after release.` };
  return { kind: 'watching', label: 'Watching', detail: `Day ${Math.max(0, elapsed)} of ${WATCH_DAYS} after release, no incident so far.`, progress: Math.max(0, elapsed) / WATCH_DAYS };
}

const dayText = (n) => (n < 1 ? 'the same day' : `${n} day${n === 1 ? '' : 's'}`);

/** Receipts newest first, plus a one-line tally ("3 risks accepted · 1 bit back · 1 held up"). */
export function receipts(entries, now) {
  // Worst outcome first (what the team should learn from), then newest.
  const RANK = { bit: 0, nearby: 1, watching: 2, held: 3, pending: 4 };
  const list = entries
    .filter((e) => e.kind === 'ack')
    .map((e) => ({ ...e, stamp: receiptStamp(e, now) }))
    .sort((a, b) => RANK[a.stamp.kind] - RANK[b.stamp.kind] || (a.at < b.at ? 1 : -1));
  const n = (k) => list.filter((r) => r.stamp.kind === k).length;
  const parts = [`${list.length} risk${list.length === 1 ? '' : 's'} accepted`];
  if (n('bit')) parts.push(`${n('bit')} bit back`);
  if (n('nearby')) parts.push(`${n('nearby')} followed by an incident nearby`);
  if (n('held')) parts.push(`${n('held')} held up`);
  if (n('watching')) parts.push(`${n('watching')} still in the ${WATCH_DAYS}-day window`);
  return { list, tally: parts.join(' · ') };
}

/** Initials for a seal or avatar: "Maya Lindqvist" → "ML", one name → first two letters. */
export const initials = (name = '') => {
  const p = name.trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '?';
  return (p.length === 1 ? p[0].slice(0, 2) : p[0][0] + p[p.length - 1][0]).toUpperCase();
};
