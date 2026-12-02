// Workflow validator decision (pure). Blocks only on open must-fix findings; incidents and unmapped issues pass.
export function releaseGate(r) {
  if (r.verdict !== 'blocked') return { result: true };
  const must = r.findings.filter((f) => f.level === 'must' && !f.acknowledged).map((f) => f.title);
  const n = must.length;
  return {
    result: false,
    errorMessage: `Precedent: ${n} must-fix item${n === 1 ? '' : 's'} open: ${must.join('; ')}. Open the Precedent panel on ${r.issueKey} to fix.`,
  };
}
