// Pure helpers for the risk ledger stored as a Jira issue property (max 32 KB per value).

export const LEDGER_PROP = 'precedent.ledger';
export const ACKS_PROP = 'precedent.acks';
const MAX_BYTES = 30000; // headroom under Jira's 32768-byte limit
const MAX_ENTRIES = 60;

/** Append an entry, newest last; drop the oldest if the document would get too big. lastTs (epoch ms) is indexed for JQL. */
export function appendEntry(doc, entry) {
  let entries = [...(doc?.entries ?? []), entry].slice(-MAX_ENTRIES);
  while (entries.length > 1 && Buffer.byteLength(JSON.stringify({ entries }), 'utf8') > MAX_BYTES) entries = entries.slice(1);
  return { lastAt: entry.at, lastTs: Date.parse(entry.at), dropped: (doc?.dropped ?? 0) + (doc?.entries?.length ?? 0) + 1 - entries.length, entries };
}

/** Newest first, each tagged with its issue. */
export const ledgerEntries = (issueKey, doc) => (doc?.entries ?? []).map((e) => ({ issueKey, ...e })).sort((a, b) => (a.at < b.at ? 1 : -1));
