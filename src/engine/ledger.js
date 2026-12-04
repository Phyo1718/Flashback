// Pure helpers for the risk ledger stored as a Jira issue property (max 32 KB per value).

export const LEDGER_PROP = 'flashback.ledger';
export const ACKS_PROP = 'flashback.acks';
const MAX_BYTES = 30000; // headroom under Jira's 32768-byte limit
const MAX_ENTRIES = 60;
// TextEncoder, not Node's Buffer: the engine also runs in the browser (judge sandbox), where Buffer doesn't exist
const utf8 = new TextEncoder();
const byteLength = (s) => utf8.encode(s).length;

/** Append an entry, newest last; drop the oldest if the document would get too big. lastTs (epoch ms) is indexed for JQL. */
export function appendEntry(doc, entry) {
  let entries = [...(doc?.entries ?? []), entry].slice(-MAX_ENTRIES);
  while (entries.length > 1 && byteLength(JSON.stringify({ entries })) > MAX_BYTES) entries = entries.slice(1);
  return { lastAt: entry.at, lastTs: Date.parse(entry.at), dropped: (doc?.dropped ?? 0) + (doc?.entries?.length ?? 0) + 1 - entries.length, entries };
}

/** Newest first, each tagged with its issue. */
export const ledgerEntries = (issueKey, doc) => (doc?.entries ?? []).map((e) => ({ issueKey, ...e })).sort((a, b) => (a.at < b.at ? 1 : -1));
