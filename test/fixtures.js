// Mirrors the seeded demo scenario (Payments / checkout-api).
export const NOW = '2026-12-03T10:00:00.000Z';
const daysAgo = (d) => new Date(new Date(NOW) - d * 864e5).toISOString();

export const maya = { accountId: 'acc-maya', displayName: 'Maya Chen' };

export function pay142(overrides = {}) {
  return {
    now: NOW,
    issue: {
      key: 'PAY-142',
      summary: 'Add automatic retry to payment webhook handler',
      status: 'In Review',
      statusCategory: 'indeterminate',
      assigneeId: 'acc-dev',
      reporterId: 'acc-dev',
      watcherIds: ['acc-dev'],
      description: 'Retry failed webhook deliveries 3x with backoff. Rollback: disable flag webhook_retry.',
      subtasks: [],
      links: [],
      ...overrides.issue,
    },
    area: { key: 'checkout-api', name: 'checkout-api', source: 'component', lead: maya },
    incidents: [
      { key: 'OPS-11', summary: 'Customers double-charged after webhook replay', serious: true, resolved: true, occurredAt: daysAgo(40), resolvedAt: daysAgo(39), causedBy: ['PAY-97'] },
      { key: 'OPS-9', summary: 'Checkout latency spike', serious: true, resolved: true, occurredAt: daysAgo(200), resolvedAt: daysAgo(199), causedBy: ['PAY-61'] },
      ...(overrides.incidents ?? []),
    ],
    pages: [
      { id: '100', title: 'Checkout API runbook', kind: 'runbook', lastReviewedAt: daysAgo(120) },
      ...(overrides.pages ?? []),
    ],
    lessons: [
      { incidentKey: 'OPS-11', text: 'Every webhook retry must be idempotent (check payment_intent id before charging).', pageId: '200', pageTitle: 'Postmortem: OPS-11' },
      { incidentKey: 'OPS-11', text: 'Load-test retries against the sandbox before release.', pageId: '200', pageTitle: 'Postmortem: OPS-11' },
    ],
    searched: { issues: 37, incidents: 5, pages: 9, people: 4 },
    config: overrides.config ?? {},
  };
}
