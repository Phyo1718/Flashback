// Synthetic demo organisation: "Stagedoor", a fictional concert-ticketing company. All content is fictional and
// labelled as demo data. Days are relative to the moment of seeding so the story always looks current.
//
// Story: Friday is a stadium on-sale. The hero change shortens the seat hold, the same kind of change that once sold
// one seat to two fans. Flashback remembers; the team didn't.
//
// Replay design: the last 5 incidents were each caused by a change. Replaying the checks as of each change's release
// date catches 4 of 5. The 5th ("On-sale queue crashed") was the first incident ever in booking, so there was no
// precedent to learn from. Flashback says so honestly.

export const AREAS = { core: 'booking', tickets: 'e-tickets', quiet: 'event-pages' };
const { core, tickets, quiet } = AREAS;

export const SPACE = { key: 'TIXOPS', name: 'Stagedoor Ops (Flashback demo)' };
export const PROJECTS = {
  changes: { key: 'TIX', name: 'Stagedoor Ticketing (Flashback demo)' },
  incidents: { key: 'INC', name: 'Stagedoor Incidents (Flashback demo)' },
};
export const COMPONENTS = [core, tickets, quiet];
export const SYNTH_NOTE = '— Synthetic demo data created by Flashback.';

// Changes that later caused incidents (released, Done). `id` is a local reference used for linking.
export const CAUSING_CHANGES = [
  { id: 'c-pool', area: core, releasedDaysAgo: 206, summary: 'Shrink waiting-room server pool to cut cloud costs', description: 'Reduce the virtual queue pool from 40 to 16 instances outside on-sale hours.\n\nRollback: revert autoscaling policy queue-pool.', watchOwner: true },
  { id: 'c-sdk', area: core, releasedDaysAgo: 125, summary: 'Upgrade venue seat-map SDK to v3', description: 'Bump seatmap-sdk to 3.0 for the new stadium layouts.' },
  { id: 'c-batch', area: tickets, releasedDaysAgo: 76, summary: 'Generate QR tickets in a nightly batch job', description: 'Move QR ticket generation from the purchase request to an asynchronous nightly job with a queue.' },
  { id: 'c-replay', area: core, releasedDaysAgo: 47, summary: 'Release expired seat holds automatically', description: 'When a fan\'s seat hold expires, put the seat straight back on sale.' },
  { id: 'c-round', area: tickets, releasedDaysAgo: 19, summary: 'Show event start times in the venue time zone', description: 'Format ticket start times using the venue time zone instead of the server time zone.' },
];

export const INCIDENTS = [
  // older e-tickets incident: provides the precedent that catches c-batch
  { id: 'i-timeout', area: tickets, daysAgo: 300, hours: 3, priority: 'High', summary: 'Ticket app timed out at stadium gates', causedBy: null,
    lessons: ['Any async ticket job must alert when its queue or dead-letter queue grows.', 'E-ticket changes need a feature flag so they can be switched off without a deploy.'] },
  { id: 'i-latency', area: core, daysAgo: 200, hours: 5, priority: 'High', summary: 'On-sale queue crashed, 80,000 fans lost their place in line', causedBy: 'c-pool', lessons: null },
  { id: 'i-sdk', area: core, daysAgo: 120, hours: 2, priority: 'Highest', summary: 'Seat map showed sold seats as free after SDK upgrade', causedBy: 'c-sdk',
    lessons: ['Any change to seat availability must be load-tested at on-sale traffic before release.', 'Roll out seat changes to 5% of fans first, with a switch to turn them off.'] },
  { id: 'i-stuck', area: tickets, daysAgo: 70, hours: 6, priority: 'Highest', summary: '4,000 fans had no QR tickets for 6 hours', causedBy: 'c-batch',
    lessons: ['Nightly ticket jobs must page on-call when the dead-letter queue is not empty.', 'Document manual re-run steps in the e-tickets runbook.'] },
  { id: 'i-double', area: core, daysAgo: 40, hours: 4, priority: 'Highest', summary: 'Same seat sold to two fans: 312 duplicate tickets at the gate', causedBy: 'c-replay',
    lessons: ['Any change to seat-hold timing must re-check the hold is still unpaid before the seat goes back on sale (lock by order id).', 'Load-test seat holds at on-sale traffic before release.'] },
  { id: 'i-jpy', area: tickets, daysAgo: 15, hours: 1, priority: 'High', summary: 'Tickets showed the wrong start time for Tokyo shows', causedBy: 'c-round',
    lessons: ['Date and time changes need test cases for venues outside UTC (Tokyo, Sydney).'] },
  // Learning loop: resolved last week, nobody has written the lessons yet. Caused by no TIX change, so Replay and the
  // risk trend don't move. Write its lessons in the incident panel and the hero change (booking) quotes them.
  { id: 'i-backlog', area: core, daysAgo: 9, hours: 2, priority: 'High', summary: 'Order confirmation emails delayed 40 minutes during on-sale', causedBy: null, lessons: null },
];

// Background history so the app has something to search (shown as "searched N items"). Third value: synthetic release
// date (days ago), spread over ~30 weeks so the Radar risk trend has history; some ship into an area shortly after an
// incident there, so they reconstruct as flagged without causing one (honest: not every flag ends in an incident).
// h11 (index 11) is referenced by ACCEPTED_RISKS.
export const HISTORY = [
  [core, 'Add Apple Pay to ticket checkout', 196], [core, 'Log seat-hold expiry events', 182], [core, 'Retry DNS lookups for the payment provider', 168],
  [tickets, 'Ticket confirmation email template', 154], [tickets, 'Add tickets to Apple and Google Wallet', 140], [quiet, 'Redesign artist page header', 112],
  [quiet, 'Dark mode for event pages', 98], [quiet, 'Fix focus ring on "Get tickets" button', 84], [core, 'Limit ticket purchases to 6 per fan', 105],
  [tickets, 'Transfer tickets to a friend', 56], [quiet, 'Localise price formatting', 28], [core, 'Remove legacy v1 booking endpoint', 33],
];

// Open dependency of the "blocked-dep" change (not done), so that change gets a blocker finding.
export const BLOCKER = { id: 'blocker', area: tickets, summary: 'Gate assignment API in venue-core', description: 'Expose the entry gate per seat section for each venue.' };

// The changes the demo is about (open, In Review).
export const DEMO_CHANGES = [
  {
    id: 'hero',
    area: core,
    summary: 'Shorten seat hold from 10 to 3 minutes before Friday\'s stadium on-sale',
    description: 'Fans hold seats too long during big on-sales. Cut the seat hold to 3 minutes so seats return to sale faster.\n\nRollback: set feature flag seat_hold_minutes back to 10.',
    hero: true,
  },
  {
    id: 'contrast',
    area: quiet,
    summary: 'Change "Buy tickets" button text to "Get tickets"',
    description: 'Copy change requested by marketing.\n\nRollback: revert the copy string.',
    watchOwner: true,
  },
  {
    id: 'blocked-dep',
    area: tickets,
    summary: 'Show entry gate number on mobile tickets',
    description: 'Display which stadium gate to use on each mobile ticket.',
  },
];

const iso = (daysAgo, hours = 0) => new Date(Date.now() - daysAgo * 864e5 + hours * 36e5).toISOString().slice(0, 10);

export function runbooks() {
  return [
    {
      title: `Runbook: ${core}`,
      area: core,
      body: `<p><em>${SYNTH_NOTE}</em></p><p><strong>Last reviewed: ${iso(150)}</strong> · Owner: Ticketing Core</p>
<h2>Service overview</h2><p>booking runs the on-sale waiting room, seat holds and ticket checkout.</p>
<h2>Alerts</h2><ul><li>Queue wait p95 &gt; 15 minutes</li><li>Seat-hold conflicts &gt; 0.1% of orders</li></ul>
<h2>Common procedures</h2><ul><li>Scale the waiting room: <code>kubectl scale deploy queue --replicas=40</code></li><li>Pause the on-sale via the sale_paused flag.</li></ul>`,
    },
    {
      title: `Runbook: ${tickets}`,
      area: tickets,
      body: `<p><em>${SYNTH_NOTE}</em></p><p><strong>Last reviewed: ${iso(10)}</strong> · Owner: Ticketing Core</p>
<h2>Nightly QR job</h2><p>Runs at 02:00 UTC. If the dead-letter queue is not empty, page on-call.</p>
<h2>Manual re-run</h2><ul><li>Run <code>qr-job --since=24h</code> from the ops bastion.</li></ul>`,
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

// Accepted-risk outcomes: risks "accepted" before release on two shipped changes, each followed by an incident in the
// same area within 30 days. c-round caused i-jpy; h11 = "Remove legacy v1 booking endpoint", followed by i-backlog,
// which it did not cause. Only the ledger changes: Replay and the risk trend stay as they are.
export const ACCEPTED_RISKS = [
  { change: 'c-round', check: 'area-broke-before', daysBeforeRelease: 2, reason: '[demo] It only changes how the time is displayed; support will watch for confused fans after release.' },
  { change: 'h11', check: 'area-broke-before', daysBeforeRelease: 1, reason: '[demo] The v1 booking endpoint has had no traffic for months; removing it is low risk.' },
];
