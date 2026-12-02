import { kvs, WhereConditions } from '@forge/kvs';
import { DEFAULT_CONFIG } from './engine/checkChange.js';

// Key design (prefix-queryable):
//   config                      -> team settings (levels, windows, incident JQL, project keys)
//   ack:{issueKey}              -> { [findingId]: { by, byName, at, reason, title, level } }
//   ledger:{issueKey}:{ts}      -> immutable ledger entry (ack / fix / release)
//   seed                        -> demo seeding state

export async function getConfig() {
  const stored = (await kvs.get('config')) ?? {};
  return { ...DEFAULT_CONFIG, ...stored, levels: { ...DEFAULT_CONFIG.levels, ...stored.levels } };
}
export const setConfig = async (patch) => kvs.set('config', { ...((await kvs.get('config')) ?? {}), ...patch });

export const getAcks = async (issueKey) => (await kvs.get(`ack:${issueKey}`)) ?? {};

export async function addAck(issueKey, findingId, entry) {
  const acks = await getAcks(issueKey);
  acks[findingId] = entry;
  await kvs.set(`ack:${issueKey}`, acks);
  await appendLedger(issueKey, { kind: 'ack', findingId, ...entry });
}

export async function appendLedger(issueKey, entry) {
  const at = entry.at ?? new Date().toISOString();
  // zero-padded ms timestamp keeps keys sortable
  await kvs.set(`ledger:${issueKey}:${String(Date.parse(at)).padStart(15, '0')}`, { issueKey, ...entry, at });
}

export async function getLedger(issueKey) {
  const prefix = issueKey ? `ledger:${issueKey}:` : 'ledger:';
  const out = [];
  let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    out.push(...page.results.map((r) => r.value));
    cursor = page.nextCursor;
  } while (cursor);
  return out.sort((a, b) => (a.at < b.at ? 1 : -1));
}

export const getSeed = async () => (await kvs.get('seed')) ?? null;
export const setSeed = async (v) => kvs.set('seed', v);
