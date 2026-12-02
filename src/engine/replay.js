import { checkChange } from './checkChange.js';
import { asOf } from './context.js';

// Hindsight replay: would Precedent have flagged the change that caused an incident, using only what
// was known at the moment that change shipped?

// Only findings that come from organisational memory count as "caught". Generic hygiene
// (no rollback plan, owner not watching) is reported but doesn't inflate the score.
export const PRECEDENT_CHECKS = new Set(['area-broke-before', 'lessons-learned', 'stale-runbook', 'active-fire']);

/**
 * @param {object} changeCtx  live context of the causing change (gatherContext)
 * @param {object} incident   normalised incident it caused
 * @param {string} releasedAt ISO time the change shipped (synthetic property or resolution date)
 */
export function replayIncident(changeCtx, incident, releasedAt) {
  const past = asOf(changeCtx, releasedAt);
  const result = checkChange(past);
  const precedent = result.findings.filter((f) => PRECEDENT_CHECKS.has(f.checkId));
  return {
    incident: { key: incident.key, summary: incident.summary, occurredAt: incident.occurredAt },
    change: { key: changeCtx.issue.key, summary: changeCtx.issue.summary, releasedAt },
    caught: precedent.length > 0,
    verdict: result.verdict,
    findings: result.findings,
    precedentFindings: precedent,
    approximations: past.approximations,
    // honest explanation for misses
    missReason: precedent.length ? null : past.incidents.length ? 'Earlier incidents existed but none were recent or related enough.' : `No earlier incident in ${changeCtx.area?.name ?? 'this area'}: there was no precedent to learn from.`,
  };
}

export function summariseReplays(replays) {
  const caught = replays.filter((r) => r.caught).length;
  return { caught, total: replays.length, replays };
}
