// Which workflow transition the seeder takes. Pure, unit-tested from test/transitions.test.js.
//
// "Done" is a status category, not a status: JSM's incident workflow has Resolved/Closed/Completed but also Canceled
// in it. Taking the first done-category transition marked every demo incident "Canceled", unresolved, so JSM's own
// incident queues showed none of them. Prefer a real resolution, never a cancel, and walk through "in progress" when
// the workflow has no direct path.

const GOOD = /resolv|done|clos|complet|fix/i;
const BAD = /cancel|declin|reject|won.?t|duplicat|abandon|withdraw|invalid/i;
const name = (t) => `${t.name ?? ''} ${t.to?.name ?? ''}`;

/** @returns {{ transition, final: boolean } | null} final = it reaches a done status; else a step on the way */
export function pickDoneTransition(transitions = []) {
  const safe = transitions.filter((t) => !BAD.test(name(t)));
  const done = safe.filter((t) => t.to?.statusCategory?.key === 'done');
  const best = done.find((t) => GOOD.test(name(t))) ?? done[0];
  if (best) return { transition: best, final: true };
  const step = safe.find((t) => t.to?.statusCategory?.key === 'indeterminate');
  return step ? { transition: step, final: false } : null;
}
