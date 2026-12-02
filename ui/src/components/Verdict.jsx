import React from 'react';

const META = {
  blocked: { label: 'Blocked', icon: '■' },
  care: { label: 'Ship with care', icon: '▲' },
  ready: { label: 'Ready to ship', icon: '●' },
};

export function Verdict({ verdict, compact }) {
  const m = META[verdict] ?? META.ready;
  return (
    <span className={`verdict verdict-${verdict} ${compact ? 'verdict-compact' : ''}`} role="status">
      <span aria-hidden="true" className="verdict-icon">{m.icon}</span>
      {m.label}
    </span>
  );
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
