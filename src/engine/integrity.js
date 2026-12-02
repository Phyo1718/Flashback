// Pure tamper evidence for accepted risks and the risk ledger (no Forge or crypto imports).
// `hmac` is injected: (message: string) => hex digest, or null when no ledger key is configured.
//
// Threat: anyone with edit rights on an issue can rewrite its Jira properties via REST, outside Precedent.
// Defence: Precedent signs what it writes with a key only the app holds; on read, anything that fails is not trusted.
//   ack     sig = HMAC(ack:v1 | issueKey | findingId | canonical(ack))      -> bound to issue + finding (no copying)
//   entry   sig = HMAC(ledger:v1 | issueKey | prev | canonical(entry))      -> prev = previous entry's sig (a chain)
//   doc     seal = HMAC(seal:v1 | issueKey | dropped | count | lastSig)     -> catches entries removed from the end
// Limit: deleting a whole property is not detectable here (that only makes the verdict stricter, never looser).

const V = 'v1';

/** Stable JSON: object keys sorted, so a property that comes back reordered still verifies. */
export function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
}

/** Constant-time compare of two hex strings (no early exit that leaks how much of a forged sig matched). */
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const NOTES = {
  tampered: 'Changed outside Precedent',
  unsigned: 'Recorded before integrity checks (unsigned)',
  gap: 'An earlier entry was removed or reordered outside Precedent',
  removed: 'Entries were removed outside Precedent',
};

// ---- Accepted risks ----

const ACK_NOTES = {
  tampered: 'Acceptance ignored: changed outside Precedent',
  unsigned: 'Acceptance ignored: no Precedent signature (written outside Precedent, or before integrity checks). Accept it again in the panel.',
};

const ackMessage = (issueKey, findingId, body) => `ack:${V}|${issueKey}|${findingId}|${canonical(body)}`;

export function signAck(hmac, issueKey, findingId, ack) {
  if (!hmac) return ack;
  const { sig, ...body } = ack;
  return { ...body, sig: hmac(ackMessage(issueKey, findingId, body)) };
}

/** 'ok' | 'unsigned' | 'tampered' | 'off' (no key configured). */
export function ackStatus(hmac, issueKey, findingId, ack) {
  if (!hmac) return 'off';
  const { sig, ...body } = ack ?? {};
  if (!sig) return 'unsigned';
  return safeEqual(sig, hmac(ackMessage(issueKey, findingId, body))) ? 'ok' : 'tampered';
}

/**
 * Split stored acks into the ones the verdict may trust and the ones it must ignore.
 * Unsigned acks are ignored too: otherwise deleting `sig` would be a way around the check.
 * With no key configured, everything is trusted and status is 'off' (surfaced as a warning, not hidden).
 */
export function verifyAcks(hmac, issueKey, acks = {}) {
  if (!hmac) return { status: 'off', trusted: { ...acks }, ignored: [] };
  const trusted = {};
  const ignored = [];
  for (const [findingId, ack] of Object.entries(acks ?? {})) {
    const status = ackStatus(hmac, issueKey, findingId, ack);
    if (status === 'ok') trusted[findingId] = ack;
    else ignored.push({ findingId, status, note: ACK_NOTES[status], title: ack?.title ?? null, byName: ack?.byName ?? null, reason: ack?.reason ?? null, at: ack?.at ?? null });
  }
  return { status: ignored.length ? 'tampered' : 'ok', trusted, ignored };
}

// ---- Ledger chain ----

const entryMessage = (issueKey, prev, body) => `ledger:${V}|${issueKey}|${prev}|${canonical(body)}`;
const sealMessage = (issueKey, doc) => `seal:${V}|${issueKey}|${doc?.dropped ?? 0}|${doc?.entries?.length ?? 0}|${doc?.entries?.at(-1)?.sig ?? ''}`;

/** Sign a new entry, chained to the last entry currently in the document. */
export function signEntry(hmac, issueKey, doc, entry) {
  if (!hmac) return entry;
  const { sig, prev: _p, ...body } = entry;
  const prev = doc?.entries?.at(-1)?.sig ?? '';
  return { ...body, prev, sig: hmac(entryMessage(issueKey, prev, body)) };
}

/** Seal the document after appending/trimming, so entries cut from the end are detected. */
export function sealLedger(hmac, issueKey, doc) {
  if (!hmac) return doc;
  const { seal, ...rest } = doc;
  return { ...rest, seal: hmac(sealMessage(issueKey, rest)) };
}

/**
 * Verify every entry in stored order. Returns entries tagged with `integrity` ('ok' | 'unsigned' | 'tampered' | 'off')
 * and `integrityNote`, plus a document status: 'ok' | 'unsigned' (old entries only) | 'tampered' | 'off'.
 */
export function verifyLedger(hmac, issueKey, doc) {
  const stored = doc?.entries ?? [];
  if (!hmac) return { status: 'off', problems: 0, entries: stored.map((e) => ({ ...e, integrity: 'off' })) };
  let problems = 0;
  let anySigned = false;
  const entries = stored.map((e, i) => {
    const { sig, prev, ...body } = e;
    if (!sig) return { ...e, integrity: 'unsigned', integrityNote: NOTES.unsigned };
    anySigned = true;
    if (!safeEqual(sig, hmac(entryMessage(issueKey, prev ?? '', body)))) {
      problems++;
      return { ...e, integrity: 'tampered', integrityNote: NOTES.tampered };
    }
    // The first surviving entry may point at one dropped by the size cap; the seal covers `dropped`.
    const expectedPrev = i === 0 ? ((doc?.dropped ?? 0) > 0 ? prev : '') : (stored[i - 1].sig ?? '');
    if ((prev ?? '') !== (expectedPrev ?? '')) {
      problems++;
      return { ...e, integrity: 'tampered', integrityNote: NOTES.gap };
    }
    return { ...e, integrity: 'ok' };
  });
  const sealOk = !anySigned || (doc?.seal && safeEqual(doc.seal, hmac(sealMessage(issueKey, doc))));
  if (!sealOk) problems++;
  const status = problems ? 'tampered' : entries.some((e) => e.integrity === 'unsigned') ? 'unsigned' : 'ok';
  return { status, problems, sealOk: !!sealOk, note: sealOk ? null : NOTES.removed, entries };
}

/**
 * Decorate a checkChange result: findings whose stored acceptance was ignored get `ackIgnored`, and the result gets
 * `integrity: { status, ignored }` for the panel, Radar and AI callers.
 */
export function withIntegrity(result, acks) {
  const byId = new Map((acks?.ignored ?? []).map((i) => [i.findingId, i]));
  const findings = (result.findings ?? []).map((f) => (byId.has(f.id) && !f.acknowledged ? { ...f, ackIgnored: byId.get(f.id) } : f));
  return { ...result, findings, integrity: { status: acks?.status ?? 'off', ignored: acks?.ignored ?? [] } };
}
