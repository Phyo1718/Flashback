// Pure runbook freshness rule, shared by check #4 (issue panel) and the Confluence byline.

const DAY = 24 * 60 * 60 * 1000;
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / DAY);

/**
 * @param {{lastReviewedAt: string}} page
 * @param {Array<{key, occurredAt}>} incidents incidents in the page's area
 * @param {{staleDays: number}} config
 * @param {string} now ISO
 * @returns {{stale, age, beforeIncident, lastIncident}} lastIncident = most recent incident up to now (or null)
 */
export function runbookStatus(page, incidents, config, now) {
  const lastIncident = incidents.filter((i) => i.occurredAt <= now).sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1))[0] ?? null;
  const age = daysBetween(page.lastReviewedAt, now);
  const beforeIncident = !!lastIncident && page.lastReviewedAt < lastIncident.occurredAt;
  return { stale: age > config.staleDays || beforeIncident, age, beforeIncident, lastIncident };
}

/** Turn a page's "area-checkout-api" label back into an area name. Works because area names are slug-shaped. */
export const areaFromLabels = (labels = []) => labels.find((l) => l.startsWith('area-'))?.slice(5) || null;
