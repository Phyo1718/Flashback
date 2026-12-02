import React from 'react';

// Risk at ship, week by week: one block per shipped change, coloured by the verdict it had when it shipped,
// with incident dots on top. Hand-drawn SVG (no chart dependency); the table below is the accessible version.

const VERDICT = { ready: 'Ready', care: 'Ship with care', blocked: 'Blocked' };
const STACK = ['blocked', 'care', 'ready']; // riskiest at the bottom, where the eye lands
const COL = 14; // column width (viewBox units)
const GAP = 4;
const UNIT = 9; // block height
const UGAP = 2;
const DOT_ROW = 16;
const AXIS = 14;

const fmtWeek = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtMonth = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' });
const shipLabel = (s) => `${s.key}${s.summary ? ` ${s.summary}` : ''}: ${VERDICT[s.verdict] ?? s.verdict} when it shipped (${s.source})`;
const dotLabel = (i) =>
  `${i.key}${i.summary ? ` ${i.summary}` : ''}, caused by ${i.changeKey ?? 'an unknown change'}${i.afterFlagged === true ? ', which shipped flagged' : i.afterFlagged === false ? ', which shipped as Ready' : ''}`;

export function RiskTrend({ trend }) {
  const { weeks, text, summary } = trend;
  const maxStack = Math.max(3, ...weeks.map((w) => w.ships.length));
  const width = weeks.length * (COL + GAP);
  const barTop = DOT_ROW;
  const barBottom = barTop + maxStack * (UNIT + UGAP);
  const height = barBottom + AXIS;
  const busy = weeks.filter((w) => w.ships.length || w.incidents.length);

  return (
    <section className="trend" aria-labelledby="trend-title">
      <h3 id="trend-title" className="trend-title">Risk at ship, week by week</h3>
      <p id="trend-summary" className="small">{text}</p>
      <svg className="trend-svg" viewBox={`0 0 ${width} ${height}`} style={{ maxWidth: weeks.length * 26 }} role="img" aria-labelledby="trend-title trend-summary">
        <defs>
          {STACK.map((v) => (
            <pattern key={v} id={`hatch-${v}`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="4" height="4" className={`hatch-bg hatch-bg-${v}`} />
              <line x1="0" y1="0" x2="0" y2="4" className={`hatch-line hatch-line-${v}`} />
            </pattern>
          ))}
        </defs>
        <line x1="0" x2={width} y1={barBottom + 0.5} y2={barBottom + 0.5} className="trend-axis" />
        {weeks.map((w, wi) => {
          const x = wi * (COL + GAP) + GAP / 2;
          const ordered = STACK.flatMap((v) => w.ships.filter((s) => s.verdict === v));
          const newMonth = wi === 0 || w.week.slice(0, 7) !== weeks[wi - 1].week.slice(0, 7);
          return (
            <g key={w.week}>
              {ordered.map((s, si) => (
                <rect
                  key={s.key}
                  x={x}
                  y={barBottom - (si + 1) * (UNIT + UGAP) + UGAP}
                  width={COL}
                  height={UNIT}
                  rx="1.5"
                  className={`tb tb-${s.verdict} ${s.source === 'reconstructed' ? 'tb-recon' : ''}`}
                  style={s.source === 'reconstructed' ? { fill: `url(#hatch-${s.verdict})` } : undefined}
                >
                  <title>{shipLabel(s)}</title>
                </rect>
              ))}
              {w.incidents.map((i, ii) => (
                <circle
                  key={i.key}
                  cx={x + COL / 2 + (ii - (w.incidents.length - 1) / 2) * 7}
                  cy={DOT_ROW / 2}
                  r="4"
                  className={`ti ${i.afterFlagged ? 'ti-flagged' : 'ti-unflagged'}`}
                >
                  <title>{`Incident ${dotLabel(i)}`}</title>
                </circle>
              ))}
              {newMonth && (
                <text x={x} y={height - 3} className="trend-month">
                  {fmtMonth(w.week)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <ul className="trend-legend small muted" aria-label="Legend">
        <li><span className="sw sw-blocked" /> Blocked</li>
        <li><span className="sw sw-care" /> Ship with care</li>
        <li><span className="sw sw-ready" /> Ready</li>
        <li><span className="sw sw-recon" /> Reconstructed (re-checked as of release day)</li>
        <li><span className="dot-key ti-flagged" /> Incident</li>
      </ul>
      {busy.length > 0 && (
        <details className="small trend-table">
          <summary>Show as a table</summary>
          <table>
            <thead>
              <tr>
                <th scope="col">Week of</th>
                <th scope="col">Shipped (verdict at ship)</th>
                <th scope="col">Incidents</th>
              </tr>
            </thead>
            <tbody>
              {busy.map((w) => (
                <tr key={w.week}>
                  <th scope="row">{fmtWeek(w.week)}</th>
                  <td>{w.ships.length ? w.ships.map((s) => `${s.key} ${VERDICT[s.verdict]}${s.source === 'reconstructed' ? ' (reconstructed)' : ' (recorded at release)'}`).join('; ') : 'None'}</td>
                  <td>{w.incidents.length ? w.incidents.map(dotLabel).join('; ') : 'None'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">
            {summary.weeks - busy.length} quiet week{summary.weeks - busy.length === 1 ? '' : 's'} with no ships or incidents left out. Accepted risks are not counted in reconstructed verdicts.
          </p>
        </details>
      )}
    </section>
  );
}
