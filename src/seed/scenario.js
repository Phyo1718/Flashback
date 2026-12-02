// Synthetic demo organisation: "Payments" team. All content is fictional and labelled as demo data.
// Days are relative to the moment of seeding so the story always looks current.
//
// Hindsight design: the last 5 incidents were each caused by a change. Replaying the checks as of each change's
// release date catches 4 of 5. The 5th (OPS "Checkout latency spike") was the first incident ever in
// checkout-api, so there was no precedent to learn from. Precedent says so honestly.

export const SPACE = { key: 'PAYOPS', name: 'Payments Ops (Precedent demo)' };
export const PROJECTS = {
  changes: { key: 'PAY', name: 'Payments (Precedent demo)' },
  incidents: { key: 'OPS', name: 'Payments Incidents (Precedent demo)' },
};
export const COMPONENTS = ['checkout-api', 'refunds', 'storefront-ui'];
export const SYNTH_NOTE = '— Synthetic demo data created by Precedent.';

// Changes that later caused incidents (released, Done). `id` is a local reference used for linking.
export const CAUSING_CHANGES = [
  { id: 'c-pool', area: 'checkout-api', releasedDaysAgo: 201, summary: 'Lower DB connection pool size for checkout service', description: 'Reduce pool from 50 to 20 to cut DB costs.\n\nRollback: revert config map checkout-db.', watchOwner: true },
  { id: 'c-sdk', area: 'checkout-api', releasedDaysAgo: 121, summary: 'Upgrade card tokenization SDK to v2', description: 'Bump payments-sdk to 2.0 for the new 3DS flow.' },
  { id: 'c-batch', area: 'refunds', releasedDaysAgo: 71, summary: 'Batch refund processing into nightly job', description: 'Move refunds from synchronous API calls to an asynchronous nightly batch job with a queue.' },
  { id: 'c-replay', area: 'checkout-api', releasedDaysAgo: 41, summary: 'Automatically replay failed payment webhooks', description: 'When a provider webhook fails, replay it from the queue automatically.' },
  { id: 'c-round', area: 'refunds', releasedDaysAgo: 16, summary: 'Change currency rounding for partial refunds', description: 'Round partial refunds per currency minor units.' },
];

export const INCIDENTS = [
  // older refunds incident: provides the precedent that catches c-batch
  { id: 'i-timeout', area: 'refunds', daysAgo: 300, hours: 3, priority: 'High', summary: 'Refund API timeouts during peak sale', causedBy: null,
    lessons: ['Any async refund job must alert when its queue or dead-letter queue grows.', 'Refund changes need a feature flag so they can be switched off without a deploy.'] },
  { id: 'i-latency', area: 'checkout-api', daysAgo: 200, hours: 5, priority: 'High', summary: 'Checkout latency spike, 30% of payments timing out', causedBy: 'c-pool', lessons: null },
  { id: 'i-sdk', area: 'checkout-api', daysAgo: 120, hours: 2, priority: 'Highest', summary: 'Checkout 502s after card SDK upgrade', causedBy: 'c-sdk',
    lessons: ['Canary every payments SDK upgrade to 5% of traffic before full rollout.', 'Pin SDK versions in the lockfile; never float a major version.'] },
  { id: 'i-stuck', area: 'refunds', daysAgo: 70, hours: 6, priority: 'Highest', summary: 'Refunds stuck for 6 hours', causedBy: 'c-batch',
    lessons: ['Nightly refund jobs must page on-call when the dead-letter queue is not empty.', 'Document manual re-run steps in the refunds runbook.'] },
  { id: 'i-double', area: 'checkout-api', daysAgo: 40, hours: 4, priority: 'Highest', summary: 'Customers double-charged after webhook replay', causedBy: 'c-replay',
    lessons: ['Every webhook retry or replay must be idempotent: check the payment_intent id before charging.', 'Load-test retry paths against the provider sandbox before release.'] },
  { id: 'i-jpy', area: 'refunds', daysAgo: 15, hours: 1, priority: 'High', summary: 'Wrong refund amounts for JPY orders', causedBy: 'c-round',
    lessons: ['Currency logic changes need test cases for zero-decimal currencies (JPY, KRW).'] },
  // M12 learning loop: resolved last week, nobody has written the lessons yet. Caused by no PAY change, so Hindsight
  // and the risk trend don't move. Write its lessons in the incident panel and the hero change (checkout-api) quotes them.
  { id: 'i-backlog', area: 'checkout-api', daysAgo: 9, hours: 2, priority: 'High', summary: 'Payment confirmations delayed 40 minutes by webhook queue backlog', causedBy: null, lessons: null },
];

// Background history so the app has something to search (shown as "searched N items"). Third value: synthetic release
// date (days ago), spread over ~30 weeks so the Radar risk trend has history; some ship into an area shortly after an
// incident there, so they reconstruct as flagged without causing one (honest: not every flag ends in an incident).
export const HISTORY = [
  ['checkout-api', 'Add Apple Pay to checkout', 196], ['checkout-api', 'Log provider response codes', 182], ['checkout-api', 'Retry DNS lookups for provider endpoint', 168],
  ['refunds', 'Refund status email template', 154], ['refunds', 'Expose refund reason codes in API', 140], ['storefront-ui', 'Redesign cart summary', 112],
  ['storefront-ui', 'Dark mode for checkout page', 98], ['storefront-ui', 'Fix focus ring on pay button', 84], ['checkout-api', 'Rate limit checkout API per merchant', 105],
  ['refunds', 'Partial refunds for bundles', 56], ['storefront-ui', 'Localise price formatting', 28], ['checkout-api', 'Remove legacy v1 payments endpoint', 33],
];

// The changes the demo is about (open, In Review).
export const DEMO_CHANGES = [
  {
    id: 'hero',
    area: 'checkout-api',
    summary: 'Add automatic retry to payment webhook handler',
    description: 'Retry failed provider webhook deliveries up to 3 times with exponential backoff.\n\nRollback: disable feature flag webhook_retry.',
    hero: true,
  },
  {
    id: 'contrast',
    area: 'storefront-ui',
    summary: 'Update pay button copy to "Pay now"',
    description: 'Copy change requested by marketing.\n\nRollback: revert the copy string.',
    watchOwner: true,
  },
  {
    id: 'blocked-dep',
    area: 'refunds',
    summary: 'Show refund ETA to customers',
    description: 'Display estimated refund arrival date on the order page.',
  },
];

const iso = (daysAgo, hours = 0) => new Date(Date.now() - daysAgo * 864e5 + hours * 36e5).toISOString().slice(0, 10);

export function runbooks() {
  return [
    {
      title: 'Runbook: checkout-api',
      area: 'checkout-api',
      body: `<p><em>${SYNTH_NOTE}</em></p><p><strong>Last reviewed: ${iso(150)}</strong> · Owner: Payments Core</p>
<h2>Service overview</h2><p>checkout-api accepts card payments and receives provider webhooks.</p>
<h2>Alerts</h2><ul><li>p95 latency &gt; 800 ms for 5 minutes</li><li>5xx rate &gt; 2%</li></ul>
<h2>Common procedures</h2><ul><li>Scale the service: <code>kubectl scale deploy checkout-api --replicas=12</code></li><li>Fail over to the secondary payment provider via the provider switch flag.</li></ul>`,
    },
    {
      title: 'Runbook: refunds',
      area: 'refunds',
      body: `<p><em>${SYNTH_NOTE}</em></p><p><strong>Last reviewed: ${iso(10)}</strong> · Owner: Payments Core</p>
<h2>Nightly refund job</h2><p>Runs at 02:00 UTC. If the dead-letter queue is not empty, page on-call.</p>
<h2>Manual re-run</h2><ul><li>Run <code>refunds-job --since=24h</code> from the ops bastion.</li></ul>`,
    },
  ];
}

export function postmortemBody(inc, key) {
  return `<p><em>${SYNTH_NOTE}</em></p>
<h2>Summary</h2><p>${inc.summary}. Duration: ${inc.hours}h. Incident: ${key}.</p>
<h2>Timeline</h2><ul><li>Alerts fired for ${inc.area}.</li><li>On-call identified the most recent change as the trigger and rolled back.</li></ul>
<h2>Lessons learned</h2><ul>${inc.lessons.map((l) => `<li>${l}</li>`).join('')}</ul>
<h2>Appendix</h2><ul><li>Dashboards and graphs attached in the incident ticket.</li></ul>`;
}

// M13 accepted-risk outcomes: risks "accepted" before release on two shipped changes, each followed by an incident in
// the same area within 30 days. Refers to ids above (c-round caused i-jpy; h11 = "Remove legacy v1 payments endpoint",
// followed by i-backlog, which it did not cause). Only the ledger changes: Hindsight and the risk trend stay as they are.
export const ACCEPTED_RISKS = [
  { change: 'c-round', check: 'area-broke-before', daysBeforeRelease: 2, reason: '[demo] Rounding only touches partial refunds; we will watch refund amounts after release.' },
  { change: 'h11', check: 'area-broke-before', daysBeforeRelease: 1, reason: '[demo] The v1 endpoint has had no traffic for months; removing it is low risk.' },
];
