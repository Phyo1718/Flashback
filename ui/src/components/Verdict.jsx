import React from 'react';

// Shape + colour + word, so the verdict never relies on colour alone.
const ICON = {
  blocked: <rect x="1" y="1" width="8" height="8" rx="1.5" />,
  care: <path d="M5 0.5 L9.5 9 H0.5 Z" />,
  ready: <circle cx="5" cy="5" r="4.2" />,
  shipped: <path d="M1.5 5.2 L4 7.6 L8.6 2.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />,
};
const META = { blocked: 'Blocked', care: 'Ship with care', ready: 'Ready to ship', shipped: 'Shipped' };

export function Verdict({ verdict, compact }) {
  const v = META[verdict] ? verdict : 'ready';
  return (
    <span className={`verdict verdict-${v} ${compact ? 'verdict-compact' : ''}`} role="status">
      <svg aria-hidden="true" className="verdict-icon" viewBox="0 0 10 10" width="10" height="10" fill="currentColor">{ICON[v]}</svg>
      {META[v]}
    </span>
  );
}

/** After release the question is no longer "can this ship?" but "what did shipping it do?". */
export function shippedCopy(result) {
  const caused = result.map.links.filter((l) => /^causes$/i.test(l.relation ?? '')).map((l) => l.key);
  const must = result.findings.filter((f) => !f.acknowledged && f.level === 'must').length;
  const head = caused.length ? `This release caused ${caused.join(', ')}` : `Released (${result.issue.status})`;
  return must ? `${head}. ${must} must-fix still open` : head;
}

/** One plain-English sentence summarising the verdict. */
export function verdictCopy(result) {
  const open = result.findings.filter((f) => !f.acknowledged);
  const must = open.filter((f) => f.level === 'must').length;
  const should = open.length - must;
  const accepted = result.findings.length - open.length;
  if (result.verdict === 'blocked') return `${must} must-fix${should ? ` and ${should} to review` : ''} before this can ship`;
  if (result.verdict === 'care') return `${should} thing${should > 1 ? 's' : ''} the team already knows about this area`;
  return accepted ? `Ready, with ${accepted} accepted risk${accepted > 1 ? 's' : ''} on record` : 'Ready to ship';
}
