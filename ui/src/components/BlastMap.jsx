import React, { useMemo } from 'react';

// The blast map: concentric rings around the change.
//   ring 1: the area it touches
//   ring 2: incidents and Confluence pages in that area
//   ring 3: people and other open changes
// Nodes light up by what the checks found, so the depth of the search is visible, not just the conclusion.

const W = 640;
const H = 300;
const CX = W / 2;
const CY = H / 2;
const RINGS = [0, 62, 112, 150]; // radius per ring; ring 3 is squashed into an ellipse to fit the panel
const ELLIPSE = 1.9; // horizontal stretch

function place(items, ring, offset = 0) {
  const r = RINGS[ring];
  return items.map((it, i) => {
    const a = offset + (i / Math.max(items.length, 1)) * Math.PI * 2;
    return { ...it, x: CX + Math.cos(a) * r * ELLIPSE, y: CY + Math.sin(a) * r, ring };
  });
}

function statusFor(key, findings) {
  const hits = findings.filter((f) => f.evidence?.some((e) => e.key === key));
  if (!hits.length) return 'fine';
  const open = hits.filter((f) => !f.acknowledged);
  if (!open.length) return 'accepted';
  return open.some((f) => f.level === 'must') ? 'must' : 'should';
}

// Pages are named by role, not title: "Runbook", "Postmortem OPS-5". The full title stays in the tooltip.
const pageLabel = (p) => {
  if (p.kind === 'runbook') return 'Runbook';
  const inc = p.title.match(/[A-Z][A-Z0-9]+-\d+/)?.[0];
  return p.kind === 'postmortem' ? (inc ? `Postmortem ${inc}` : 'Postmortem') : short(p.title, 16);
};

const short = (s, n = 22) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s);

export default function BlastMap({ result }) {
  const { map, findings } = result;

  const nodes = useMemo(() => {
    const ownerFinding = findings.find((f) => f.checkId === 'owner-not-involved');
    const ring2 = [
      ...map.incidents.map((i) => ({ id: i.key, kind: 'incident', label: i.key, title: `${i.key} ${i.summary}`, status: statusFor(i.key, findings) })),
      ...map.pages.map((p) => ({ id: p.id, kind: p.kind, label: pageLabel(p), title: p.title, status: statusFor(p.id, findings) })),
    ];
    const people = map.people.filter((p, i, a) => a.findIndex((q) => q.accountId === p.accountId) === i);
    const ring3 = [
      ...people.map((p) => ({
        id: p.accountId,
        kind: 'person',
        label: short(p.displayName, 16),
        title: p.displayName,
        status: ownerFinding && p.accountId === map.area.lead?.accountId ? (ownerFinding.acknowledged ? 'accepted' : ownerFinding.level) : 'fine',
      })),
      ...map.related.slice(0, 6).map((r) => ({ id: r.key, kind: 'change', label: r.key, title: `${r.key} ${r.summary}`, status: 'fine' })),
      ...map.links.filter((l) => !map.incidents.some((i) => i.key === l.key)).slice(0, 4).map((l) => ({ id: l.key, kind: 'change', label: l.key, title: `${l.relation} ${l.key} ${l.summary ?? ''}`, status: statusFor(l.key, findings) })),
    ];
    return [...place(ring2, 2, -Math.PI / 2), ...place(ring3, 3, -Math.PI / 2 + 0.4)];
  }, [map, findings]);

  const flagged = nodes.filter((n) => n.status === 'must' || n.status === 'should').length;
  const total = nodes.length + 1;

  return (
    <figure className="map" aria-label={`Blast map: ${total} connected items, ${flagged} flagged`}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img">
        {RINGS.slice(1).map((r, i) => (
          <ellipse key={r} cx={CX} cy={CY} rx={r * ELLIPSE} ry={r} className={`ring ring-${i + 1}`} style={{ '--d': `${i * 120}ms` }} />
        ))}
        {nodes.map((n) => (
          <line key={`l-${n.id}`} x1={CX} y1={CY} x2={n.x} y2={n.y} className={`spoke spoke-${n.status}`} style={{ '--d': `${300 + n.ring * 180}ms` }} />
        ))}
        {/* ring 1: the area */}
        <g className="node node-area" style={{ '--d': '150ms' }}>
          <ellipse cx={CX} cy={CY} rx={RINGS[1] * ELLIPSE * 0.62} ry={RINGS[1] * 0.62} />
          <text x={CX} y={CY - 8} className="area-label">{short(map.area.name, 20)}</text>
          <text x={CX} y={CY + 10} className="change-label">{result.issue.key}</text>
        </g>
        {nodes.map((n, i) => (
          // Position on the outer <g>, animation on the inner one: the CSS `pop` transform would otherwise
          // replace the SVG translate and stack every node at (0,0).
          <g key={n.id} transform={`translate(${n.x},${n.y})`}>
            <g className={`node node-${n.kind} st-${n.status}`} style={{ '--d': `${420 + n.ring * 200 + i * 40}ms` }}>
              <title>{n.title}</title>
              {n.kind === 'person' ? <circle r="9" /> : n.kind === 'incident' ? <path d="M0,-10 L10,8 L-10,8 Z" /> : n.kind === 'change' ? <rect x="-8" y="-8" width="16" height="16" rx="3" /> : <rect x="-7" y="-9" width="14" height="18" rx="2" />}
              <text y="24" className="node-label">{n.label}</text>
            </g>
          </g>
        ))}
      </svg>
      <figcaption className="map-caption">
        <span>
          <strong>{total}</strong> connected items around {map.area.name}, <strong>{flagged}</strong> flagged
        </span>
        <span className="legend">
          <span className="lg lg-must" />Must fix <span className="lg lg-should" />Review <span className="lg lg-accepted" />Accepted <span className="lg lg-fine" />Checked
        </span>
      </figcaption>
    </figure>
  );
}
