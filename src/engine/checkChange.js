import { CHECKS, CHECK_META } from './checks.js';

export const DEFAULT_CONFIG = {
  windowDays: 90, // #1 "recent" incident window
  lessonsWindowDays: 365, // #9 how far back lessons stay relevant
  staleDays: 180, // #4 runbook max age
  allowMustAcknowledge: false, // must-fix items need a fix, not a shrug
  levels: Object.fromEntries(Object.entries(CHECK_META).map(([id, m]) => [id, m.defaultLevel])),
};

export const VERDICT = { BLOCKED: 'blocked', CARE: 'care', READY: 'ready' };

const findingId = (f) => (f.instance ? `${f.checkId}:${f.instance}` : f.checkId);

/**
 * The one engine. Panel, validator, Release Radar, Rovo, MCP and Hindsight replay all call this.
 * @param {object} ctx  context from gatherContext() / asOf()
 * @param {object} acks map findingId -> { by, byName, at, reason }
 * @returns {{verdict, findings, acceptedRisks, score, searched}}
 */
export function checkChange(ctx, acks = {}) {
  const config = { ...DEFAULT_CONFIG, ...ctx.config, levels: { ...DEFAULT_CONFIG.levels, ...ctx.config?.levels } };
  const c = { ...ctx, config };

  let raw = [];
  for (const [id, fn] of Object.entries(CHECKS)) {
    if (config.levels[id] === 'off') continue;
    const out = fn(c);
    if (out) raw = raw.concat(out);
  }

  const fired = new Set(raw.map((f) => f.checkId));
  const findings = raw.map((f) => {
    const meta = CHECK_META[f.checkId];
    let level = config.levels[f.checkId];
    let escalatedBy = null;
    if (level === 'should' && meta.escalatesWith?.some((x) => fired.has(x))) {
      level = 'must';
      escalatedBy = meta.escalatesWith.find((x) => fired.has(x));
    }
    const id = findingId(f);
    const ack = acks[id] && (level !== 'must' || config.allowMustAcknowledge) ? acks[id] : null;
    return { id, ...f, level, escalatedBy, acknowledged: ack, canAcknowledge: level !== 'must' || config.allowMustAcknowledge };
  });

  const open = findings.filter((f) => !f.acknowledged);
  const verdict = open.some((f) => f.level === 'must')
    ? VERDICT.BLOCKED
    : open.length
      ? VERDICT.CARE
      : VERDICT.READY;

  const order = { must: 0, should: 1 };
  findings.sort((a, b) => !!a.acknowledged - !!b.acknowledged || order[a.level] - order[b.level]);

  return {
    verdict,
    findings,
    acceptedRisks: findings.filter((f) => f.acknowledged),
    // internal only: sorts Release Radar, never shown as a number
    score: open.reduce((s, f) => s + (f.level === 'must' ? 100 : 10), 0),
    searched: ctx.searched ?? null,
  };
}
