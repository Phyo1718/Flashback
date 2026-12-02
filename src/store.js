import { kvs } from '@forge/kvs';
import { DEFAULT_CONFIG } from './engine/checkChange.js';
import { LEDGER_PROP, ACKS_PROP, appendEntry, ledgerEntries } from './engine/ledger.js';
import { signAck, signEntry, sealLedger, verifyLedger, verifyAcks } from './engine/integrity.js';
import { ledgerHmac } from './integrityKey.js';
import { jira, jiraApp, route } from './data/http.js';

// Shared state lives in Jira, not Forge KVS: KVS is per installation, and Precedent runs under both the Jira
// installation (panel, Radar, validator, admin) and the Confluence one (Rovo, MCP, byline). Jira is the one store
// every entry point can read.
//   Forge app property  precedent-config      -> team settings (levels, windows, incident JQL, area mapping, demo keys)
//   issue property      precedent.acks        -> { [findingId]: { by, byName, at, reason, title, level } }
//   issue property      precedent.ledger      -> { lastAt, lastTs, dropped, entries[] } (ack / fix / release), lastTs indexed for JQL
// Writes go asApp (a viewer may accept a risk without edit rights; access was checked by runCheck asUser first).
// Reads keep the invocation's identity, so users only see ledgers of issues they can browse.
// M9: everything written is HMAC-signed (engine/integrity.js); reads verify, so edits made outside Precedent show.
// KVS keeps Jira-only state: seed progress and the Release Radar replay cache.

const CONFIG_PROP = 'precedent-config';
const notFound = (e) => e?.status === 404;

async function readAppConfig() {
  try {
    const res = await jiraApp.get(route`/rest/forge/1/app/properties/${CONFIG_PROP}`);
    // Forge app properties come back with the value as a JSON string
    const v = res?.value;
    return (typeof v === 'string' ? JSON.parse(v) : v) ?? {};
  } catch (e) {
    if (!notFound(e)) throw e;
  }
  // One-time migration from pre-M8 KVS config (exists only in the Jira installation's KVS)
  const legacy = await kvs.get('config');
  if (legacy) await jiraApp.put(route`/rest/forge/1/app/properties/${CONFIG_PROP}`, legacy);
  return legacy ?? {};
}

export async function getConfig() {
  const stored = await readAppConfig();
  return { ...DEFAULT_CONFIG, ...stored, levels: { ...DEFAULT_CONFIG.levels, ...stored.levels } };
}
export const setConfig = async (patch) => jiraApp.put(route`/rest/forge/1/app/properties/${CONFIG_PROP}`, { ...(await readAppConfig()), ...patch });

async function readIssueProp(issueKey, prop, client = jira) {
  try {
    return (await client.get(route`/rest/api/3/issue/${issueKey}/properties/${prop}`))?.value ?? null;
  } catch (e) {
    if (notFound(e)) return null;
    throw e;
  }
}

export const getAcks = async (issueKey) => (await readIssueProp(issueKey, ACKS_PROP)) ?? {};

/** Acks split into those the verdict may trust and those it must ignore (edited, forged, copied or unsigned). */
export const getVerifiedAcks = async (issueKey) => verifyAcks(ledgerHmac(), issueKey, await getAcks(issueKey));

export async function addAck(issueKey, findingId, entry) {
  const acks = (await readIssueProp(issueKey, ACKS_PROP, jiraApp)) ?? {};
  acks[findingId] = signAck(ledgerHmac(), issueKey, findingId, entry);
  await jiraApp.put(route`/rest/api/3/issue/${issueKey}/properties/${ACKS_PROP}`, acks);
  await appendLedger(issueKey, { kind: 'ack', findingId, ...entry });
}

export async function appendLedger(issueKey, entry) {
  const at = entry.at ?? new Date().toISOString();
  const doc = await readIssueProp(issueKey, LEDGER_PROP, jiraApp);
  const hmac = ledgerHmac();
  const next = sealLedger(hmac, issueKey, appendEntry(doc, signEntry(hmac, issueKey, doc, { ...entry, at })));
  await jiraApp.put(route`/rest/api/3/issue/${issueKey}/properties/${LEDGER_PROP}`, next);
}

/** Verify a stored ledger document; entries come back newest first, each with `integrity`. */
export function verifiedLedger(issueKey, doc) {
  const v = verifyLedger(ledgerHmac(), issueKey, doc);
  // Entries cut from the end leave no row to flag, so the seal failure becomes a row of its own.
  const marker = v.note ? [{ kind: 'integrity', title: v.note, at: doc?.lastAt ?? new Date(0).toISOString(), integrity: 'tampered', integrityNote: v.note }] : [];
  return { ...v, entries: ledgerEntries(issueKey, { entries: [...v.entries, ...marker] }) };
}

/** One issue's ledger, newest first, each entry tagged with its integrity status. */
export const getLedger = async (issueKey) => verifiedLedger(issueKey, await readIssueProp(issueKey, LEDGER_PROP)).entries;

/** Remove an issue's acknowledgements and ledger (used only when resetting the demo). */
export async function clearIssueData(issueKey) {
  for (const prop of [ACKS_PROP, LEDGER_PROP]) {
    await jiraApp.del(route`/rest/api/3/issue/${issueKey}/properties/${prop}`).catch((e) => (notFound(e) ? null : Promise.reject(e)));
  }
}

export const getSeed = async () => (await kvs.get('seed')) ?? null;
export const setSeed = async (v) => kvs.set('seed', v);

export const getReplayCache = async (projectKey) => (await kvs.get(`replay:project:${projectKey}`)) ?? null;
export const setReplayCache = async (projectKey, v) => kvs.set(`replay:project:${projectKey}`, v);
/** A release adds a point to the risk trend: drop the cache so the next Radar load rebuilds it. */
export const clearReplayCache = async (projectKey) => kvs.delete(`replay:project:${projectKey}`);
