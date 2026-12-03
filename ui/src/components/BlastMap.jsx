import React, { useEffect, useMemo, useRef, useState } from 'react';
import { router } from '@forge/bridge';
import { CENTER, findingsForNode, matchesFilter, nodeStatus, sealId, tourSteps } from '../mapLinks.js';
import { initials } from '../receipts.js';

// The blast map (R3 ripple map): rings around the change, read from the inside out.
//   centre: the change and the area it touches
//   ring 2, what broke: incidents in that area
//   ring 3, what we learned: postmortems (each hanging off its incident) and runbooks
//   ring 4, who: the owner, other open changes, and a seal for every accepted risk (who + why)
// Nodes light up by what the checks found, so the depth of the search is visible, not just the conclusion.
// It is also the way in: select a node to see its findings; hover a finding and its evidence lights up here.
// Guided tour (demo moment): Play steps through each flagged node — select, popover, linked findings highlighted.

const TOUR_MS = 2200;
const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const W = 640;
const H = 356;
const CX = W / 2;
const CY = 176;
const ELLIPSE = 1.72; // horizontal stretch: rings are ellipses so the map fits a wide panel
// R3 ripple map: each ring means something, read from the inside out.
const R = { center: 56, broke: 82, learned: 124, who: 158 };
const RING_OF = { broke: 2, learned: 3, who: 4 };
const MIN_GAP = 0.42; // radians between neighbours on a ring

const at = (ring, a) => ({ x: CX + Math.cos(a) * R[ring] * ELLIPSE, y: CY + Math.sin(a) * R[ring], angle: a });

/**
 * Place items on one ring. An item may ask for an angle (`want`, e.g. a postmortem next to its incident, a seal next to
 * the risk it accepted); the rest fill the free space evenly; then neighbours are pushed apart so labels don't collide.
 */
function placeRing(items, ring, offset, avoid = []) {
  if (!items.length) return [];
  const free = items.filter((it) => it.want == null);
  const angles = items.map((it) => it.want);
  const norm = (a) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const near = (a) => avoid.some((b) => Math.abs(((norm(a) - norm(b) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) < 0.3);
  free.forEach((it, i) => {
    let a = offset + ((i + 0.5) / free.length) * Math.PI * 2;
    // labels sit under nodes: keep free items off the angles the inner rings already use
    for (let tries = 0; tries < 8 && near(a); tries++) a += 0.18;
    angles[items.indexOf(it)] = a;
  });
  const order = angles.map((a, i) => ({ a: ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI), i })).sort((p, q) => p.a - q.a);
  for (let k = 1; k < order.length; k++) if (order[k].a - order[k - 1].a < MIN_GAP) order[k].a = order[k - 1].a + MIN_GAP;
  const out = [];
  for (const { a, i } of order) out[i] = { ...items[i], ...at(ring, a), ring: RING_OF[ring] };
  return out;
}

// Pages are named by role, not title: "Runbook", "Postmortem INC-5". The full title stays in the popover.
const pageLabel = (p) => {
  if (p.kind === 'runbook') return 'Runbook';
  const inc = p.title.match(/[A-Z][A-Z0-9]+-\d+/)?.[0];
  return p.kind === 'postmortem' ? (inc ? `Postmortem ${inc}` : 'Postmortem') : short(p.title, 16);
};

const short = (s, n = 22) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s);

const KIND = { incident: 'Incident', runbook: 'Runbook', postmortem: 'Postmortem', page: 'Confluence page', person: 'Person', change: 'Change', center: 'This change', seal: 'Accepted risk' };
const STATUS = { must: 'Must fix', should: 'Review', accepted: 'Accepted', fine: 'Checked' };
const fmtDay = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** Build every node with position, parent (the node its edge comes from) and status. Exported for the panel. */
export function buildNodes(result) {
  const { map, findings, issue } = result;
  const center = { id: CENTER, kind: 'center', label: issue.key, title: issue.summary ?? map.area.name, x: CX, y: CY, ring: 1 };

  // ring 2, what broke: incidents
  const broke = placeRing(
    map.incidents.map((i) => ({ id: i.key, kind: 'incident', label: i.key, title: i.summary, open: `/browse/${i.key}`, parent: CENTER })),
    'broke',
    -Math.PI / 2,
  );
  const angleOf = new Map(broke.map((n) => [n.id, n.angle]));

  // ring 3, what we learned: pages; a postmortem sits just outside its incident and hangs off it
  const pmCount = new Map();
  const learnedRaw = placeRing(
    map.pages.map((p) => {
      const inc = p.incidentKey ?? p.title.match(/[A-Z][A-Z0-9]+-\d+/)?.[0];
      const onMap = inc && angleOf.has(inc);
      const k = onMap ? (pmCount.set(inc, (pmCount.get(inc) ?? 0) + 1), pmCount.get(inc) - 1) : 0;
      return { id: p.id, kind: p.kind ?? 'page', label: pageLabel(p), title: p.title, url: p.url, parent: onMap ? inc : CENTER, want: onMap ? angleOf.get(inc) + 0.3 + k * MIN_GAP : null };
    }),
    'learned',
    Math.PI / 2,
    broke.map((n) => n.angle),
  );
  const learned = learnedRaw;

  // ring 4, who: people, other changes, and a seal per accepted risk next to what it accepted
  const people = map.people.filter((p, i, a) => a.findIndex((q) => q.accountId === p.accountId) === i);
  const placed = new Map([...broke, ...learned].map((n) => [n.id, n]));
  const whoItems = [
    ...people.map((p) => ({ id: p.accountId, kind: 'person', label: short(p.displayName, 16), title: p.accountId === map.area.lead?.accountId ? `${p.displayName}, owner of ${map.area.name}` : p.displayName, parent: CENTER })),
    ...map.related.slice(0, 6).map((r) => ({ id: r.key, kind: 'change', label: r.key, title: r.summary, open: `/browse/${r.key}`, parent: CENTER })),
    ...map.links
      .filter((l) => !map.incidents.some((i) => i.key === l.key))
      .slice(0, 4)
      .map((l) => ({ id: l.key, kind: 'change', label: l.key, title: `${l.relation} · ${l.summary ?? ''}`, open: `/browse/${l.key}`, parent: CENTER })),
  ];
  const seen = new Set(placed.keys());
  const who = whoItems.filter((n) => !seen.has(n.id) && seen.add(n.id));
  for (const f of findings.filter((x) => x.acknowledged)) {
    const target = (f.evidence ?? []).map((e) => e.key).find((k) => placed.has(k));
    who.push({
      id: sealId(f),
      kind: 'seal',
      label: short(f.acknowledged.byName ?? 'Accepted', 14),
      initials: initials(f.acknowledged.byName),
      title: `${f.acknowledged.byName ?? 'Someone'} accepted “${f.title}”`,
      seal: { byName: f.acknowledged.byName, reason: f.acknowledged.reason, at: f.acknowledged.at, risk: f.title },
      parent: target ?? CENTER,
      want: target ? placed.get(target).angle : null,
    });
  }
  const outer = placeRing(who, 'who', -Math.PI / 2 + 0.3, [...broke, ...learned].map((n) => n.angle));

  return [center, ...broke, ...learned, ...outer].map((n) => ({ ...n, status: n.kind === 'seal' ? 'accepted' : nodeStatus(n.id, findings) }));
}

function Shape({ node }) {
  const { kind } = node;
  if (kind === 'seal')
    return (
      <>
        <circle r="11" className="seal-disc" />
        <text y="3.5" className="seal-initials">{node.initials}</text>
        <path d="M5,-13 l3,3 l5,-6" className="seal-check" />
      </>
    );
  if (kind === 'person') return <circle r="9" />;
  if (kind === 'incident') return <path d="M0,-10 L10,8 L-10,8 Z" />;
  if (kind === 'change') return <rect x="-8" y="-8" width="16" height="16" rx="3" />;
  return <rect x="-7" y="-9" width="14" height="18" rx="2" />;
}

export default function BlastMap({ result, filter, onFilter, counts, selected, onSelect, lit, onHoverNode, compact = false }) {
  const { map, findings } = result;
  const nodes = useMemo(() => buildNodes(result), [result]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const refs = useRef({});

  // Remember last statuses so a node that just got fixed or accepted ripples once (ties the actions to the map).
  const prev = useRef({});
  const [changed, setChanged] = useState(() => new Set());
  useEffect(() => {
    const was = prev.current;
    const ids = nodes.filter((n) => ['must', 'should'].includes(was[n.id]) && was[n.id] !== n.status).map((n) => n.id);
    prev.current = Object.fromEntries(nodes.map((n) => [n.id, n.status]));
    if (!ids.length) return undefined;
    setChanged(new Set(ids));
    const t = setTimeout(() => setChanged(new Set()), 1400);
    return () => clearTimeout(t);
  }, [nodes]);

  // Guided tour: { steps, i, playing }. With reduced motion it never auto-advances; Next moves on.
  const steps = useMemo(() => tourSteps(nodes), [nodes]);
  const [tour, setTour] = useState(null);
  const startTour = () => steps.length && setTour({ steps, i: 0, playing: !reducedMotion() });
  const stopTour = () => setTour(null);
  const nextStep = () => setTour((t) => (t && t.i + 1 < t.steps.length ? { ...t, i: t.i + 1 } : t && { ...t, playing: false }));
  useEffect(() => {
    if (tour) onSelect(tour.steps[tour.i], { tour: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tour?.i, tour?.steps]);
  useEffect(() => {
    if (!tour?.playing) return undefined;
    const t = setTimeout(nextStep, TOUR_MS);
    return () => clearTimeout(t);
  }, [tour]);
  const atEnd = tour && tour.i === tour.steps.length - 1;
  const reduced = useMemo(reducedMotion, []);
  const onTourMain = () => {
    if (!tour || atEnd) startTour();
    else if (reduced) nextStep();
    else setTour((t) => ({ ...t, playing: !t.playing }));
  };

  // What is emphasised: a hovered finding's evidence, else the selected node, else the filter.
  const focusSet = lit?.length ? new Set(lit) : selected ? new Set([selected]) : filter !== 'all' ? new Set(nodes.filter((n) => matchesFilter(n.status, filter)).map((n) => n.id)) : null;
  const dim = (id) => focusSet && !focusSet.has(id);

  const flagged = nodes.filter((n) => n.status === 'must' || n.status === 'should').length;
  const sel = nodes.find((n) => n.id === selected);

  // Esc / background click: drop the selection and the focus-driven highlight with it.
  const clear = () => {
    stopTour();
    onSelect(null);
    onHoverNode(null);
    if (document.activeElement instanceof SVGElement) document.activeElement.blur();
  };

  const onKey = (e, i) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      refs.current[nodes[(i + step + nodes.length) % nodes.length].id]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      refs.current[nodes[e.key === 'Home' ? 0 : nodes.length - 1].id]?.focus();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      stopTour();
      onSelect(nodes[i].id === selected ? null : nodes[i].id);
    } else if (e.key === 'Escape') {
      clear();
    }
  };

  const nodeProps = (n, i) => ({
    ref: (el) => (refs.current[n.id] = el),
    role: 'button',
    // Roving tabindex: one Tab stop for the whole map, arrows move inside it.
    tabIndex: (selected ? selected === n.id : i === 0) ? 0 : -1,
    'aria-pressed': selected === n.id,
    'aria-label': `${KIND[n.kind] ?? 'Item'} ${n.label}: ${STATUS[n.status]}. ${findingsForNode(n.id, findings).length} ${findingsForNode(n.id, findings).length === 1 ? 'finding' : 'findings'}.`,
    onClick: (e) => {
      e.stopPropagation();
      stopTour();
      onSelect(selected === n.id ? null : n.id);
    },
    onKeyDown: (e) => onKey(e, i),
    onMouseEnter: () => onHoverNode(n.id),
    onMouseLeave: () => onHoverNode(null),
    onFocus: () => onHoverNode(n.id),
    onBlur: () => onHoverNode(null),
  });

  const chips = [
    ['all', 'All'],
    ['must', 'Must fix'],
    ['should', 'Review'],
    ['accepted', 'Accepted'],
  ];

  return (
    <figure className={`map${compact ? ' map-compact' : ''}`} aria-label={`Blast map: ${nodes.length} connected items, ${flagged} flagged`} onKeyDown={(e) => e.key === 'Escape' && clear()}>
      <div className="map-stage">
        {!compact && steps.length > 0 && (
          <div className="tour" role="group" aria-label="Guided tour of flagged items">
            {/* One main button that changes label (never unmounts), so keyboard focus stays put through the tour. */}
            <button className="tour-btn tour-main" onClick={onTourMain} aria-pressed={tour && !reduced && !atEnd ? tour.playing : undefined}>
              {!tour ? '▶ Play tour' : atEnd ? '↺ Replay' : reduced ? 'Next →' : tour.playing ? '❚❚ Pause' : '▶ Play'}
            </button>
            {tour && !atEnd && !reduced && (
              <button className="tour-btn" onClick={() => setTour((t) => ({ ...t, playing: false, i: t.i + 1 }))}>Next →</button>
            )}
            {tour && <button className="tour-btn tour-stop" onClick={clear} aria-label="End tour (Esc)">×</button>}
            {tour && <span className="tour-step" aria-live="polite">Step {tour.i + 1} of {tour.steps.length}</span>}
          </div>
        )}
        <svg viewBox={`0 0 ${W} ${H}`} onClick={clear}>
          {/* the ripple: two waves roll out from the change once, then the rings settle */}
          <ellipse cx={CX} cy={CY} rx={R.who * ELLIPSE} ry={R.who} className="wave" />
          <ellipse cx={CX} cy={CY} rx={R.who * ELLIPSE} ry={R.who} className="wave wave-2" />
          {['broke', 'learned', 'who'].map((k, i) => (
            <ellipse key={k} cx={CX} cy={CY} rx={R[k] * ELLIPSE} ry={R[k]} className={`ring ring-${i + 1}`} style={{ '--d': `${i * 160}ms` }} />
          ))}
          {nodes.slice(1).map((n) => {
            const from = byId.get(n.parent) ?? nodes[0];
            const lit = focusSet?.has(n.id);
            return (
              <line
                key={`l-${n.id}`}
                x1={from.x}
                y1={from.y}
                x2={n.x}
                y2={n.y}
                className={`spoke spoke-${n.status}${n.kind === 'seal' ? ' spoke-seal' : ''}${n.parent !== CENTER ? ' spoke-chain' : ''}${dim(n.id) ? ' dim' : ''}${lit ? ' lit' : ''}`}
                style={{ '--d': `${300 + n.ring * 180}ms` }}
              />
            );
          })}
          <g className={`node node-area st-${nodes[0].status}${dim(CENTER) ? ' dim' : ''}${selected === CENTER ? ' selected' : ''}${tour && selected === CENTER ? ' touring' : ''}`} style={{ '--d': '150ms' }} {...nodeProps(nodes[0], 0)}>
            <ellipse cx={CX} cy={CY} rx={R.center * ELLIPSE * 0.62} ry={R.center * 0.62} />
            <text x={CX} y={CY - 8} className="area-label">{short(map.area.name, 20)}</text>
            <text x={CX} y={CY + 10} className="change-label">{result.issue.key}</text>
          </g>
          {nodes.slice(1).map((n, j) => (
            // Position on the outer <g>, animation on the inner one: the CSS `pop` transform would otherwise
            // replace the SVG translate and stack every node at (0,0).
            <g key={n.id} transform={`translate(${n.x},${n.y})`} className={`node-pos${dim(n.id) ? ' dim' : ''}`}>
              {changed.has(n.id) && <circle key={`rip-${n.status}`} r="10" className={`ripple ripple-${n.status}`} />}
              <g className={`node node-${n.kind} st-${n.status}${selected === n.id ? ' selected' : ''}${tour && selected === n.id ? ' touring' : ''}`} style={{ '--d': `${420 + n.ring * 200 + j * 40}ms` }} {...nodeProps(n, j + 1)}>
                <circle r="16" className="hit" />
                <Shape node={n} />
                <text y={n.kind === 'seal' ? 26 : 24} className="node-label">{n.label}</text>
              </g>
            </g>
          ))}
        </svg>
        {sel && <Popover node={sel} findings={findingsForNode(sel.id, findings)} onClose={clear} />}
      </div>
      {!compact && <figcaption className="map-caption">
        <span className="map-summary">
          <span>
            <strong>{nodes.length}</strong> items checked around {map.area.name}, <strong>{flagged}</strong> flagged
          </span>
          <span className="shapes" aria-label="Shape key">
            <svg viewBox="-11 -11 22 22" aria-hidden="true"><path d="M0,-10 L10,8 L-10,8 Z" /></svg>Incident
            <svg viewBox="-11 -11 22 22" aria-hidden="true"><rect x="-7" y="-9" width="14" height="18" rx="2" /></svg>Page
            <svg viewBox="-11 -11 22 22" aria-hidden="true"><circle r="9" /></svg>Person
            <svg viewBox="-11 -11 22 22" aria-hidden="true"><rect x="-8" y="-8" width="16" height="16" rx="3" /></svg>Change
            <svg viewBox="-13 -13 26 26" aria-hidden="true" className="key-seal"><circle r="10" /></svg>Accepted by
            <span className="ring-key">Rings, inside out: what broke · what we learned · who</span>
          </span>
        </span>
        <span className="filters" role="group" aria-label="Filter map and findings">
          {chips.map(([id, label]) => (
            <button key={id} className={`fchip fchip-${id}`} aria-pressed={filter === id} onClick={() => { stopTour(); onFilter(id); }}>
              {id !== 'all' && <span className={`lg lg-${id}`} />}
              {label} <span className="fcount">{counts[id]}</span>
            </button>
          ))}
        </span>
      </figcaption>}
    </figure>
  );
}

function Popover({ node, findings, onClose }) {
  const left = (node.x / W) * 100;
  const top = (node.y / H) * 100;
  // Open beside the node, on the side with more room, so it never covers the node or the centre.
  const x = left > 50 ? 'calc(-100% - 22px)' : '22px';
  const y = top < 30 ? '-20%' : top > 70 ? '-80%' : '-50%';
  const style = { left: `${left}%`, top: `${top}%`, transform: `translate(${x}, ${y})` };
  const open = node.open ? () => router.open(node.open) : node.url ? () => router.open(node.url) : null;
  return (
    <div className="popover" style={style} role="region" aria-label={`${KIND[node.kind]} ${node.label}`}>
      <div className="pop-head">
        <span className={`pop-kind st-text-${node.status}`}>{KIND[node.kind]} · {STATUS[node.status]}</span>
        <button className="pop-close" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className="pop-title">{node.kind === 'center' ? `${node.label} ${node.title ?? ''}` : node.title}</div>
      {node.seal ? (
        <div className="pop-seal">
          {node.seal.reason && <blockquote className="receipt-reason">“{node.seal.reason}”</blockquote>}
          <p className="muted small">Accepted by {node.seal.byName ?? 'unknown'} · {fmtDay(node.seal.at)}. Recorded in the signed risk ledger.</p>
        </div>
      ) : findings.length ? (
        <ul className="pop-findings">
          {findings.map((f) => (
            <li key={f.id} className={`st-text-${f.acknowledged ? 'accepted' : f.level}`}>{f.title}{f.acknowledged ? ' (accepted)' : ''}</li>
          ))}
        </ul>
      ) : (
        <p className="muted small pop-fine">Checked: nothing here says this change is risky.</p>
      )}
      {open && <button className="link small" onClick={open}>Open in {node.url ? 'Confluence' : 'Jira'} ↗</button>}
    </div>
  );
}
