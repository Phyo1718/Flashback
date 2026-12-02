import { createHmac } from 'node:crypto';

// The ledger key is an encrypted Forge variable per environment (forge variables set --encrypt PRECEDENT_LEDGER_KEY).
// Both installations (Jira, Confluence) of one environment see the same value, so Rovo/MCP verify what the panel signed.
// Never logged or returned. Shorter than 32 chars counts as not set: a guessable key would make signatures forgeable.
const MIN_KEY = 32;

let warned = false;
/** HMAC-SHA256 signer over a string, or null when no usable key is configured (integrity checks off). */
export function ledgerHmac() {
  const key = process.env.PRECEDENT_LEDGER_KEY;
  if (!key || key.length < MIN_KEY) {
    if (!warned) console.warn('PRECEDENT_LEDGER_KEY is not set (or too short): integrity checks are off');
    warned = true;
    return null;
  }
  return (msg) => createHmac('sha256', key).update(msg, 'utf8').digest('hex');
}
