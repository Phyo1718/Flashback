import React, { useEffect, useMemo, useRef, useState } from 'react';
import { router } from '@forge/bridge';
import { CENTER, findingsForNode, matchesFilter, nodeStatus, tourSteps } from '../mapLinks.js';

// The blast map: concentric rings around the change.
//   centre: the change and the area it touches
//   ring 2: incidents and Confluence pages in that area
//   ring 3: people and other open changes
// Nodes light up by what the checks found, so the depth of the search is visible, not just the conclusion.
// It is also the way in: select a node to see its findings; hover a finding and its evidence lights up here.
// Guided tour (demo moment): Play steps through each flagged node — select, popover, linked findings highlighted.

const TOUR_MS = 2200;
const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const W = 640;
const H = 320;
const CX = W / 2;
const CY = 158;
const RINGS = [0, 62, 108, 140]; // radius per ring; rings are squashed into ellipses to fit the panel
const ELLIPSE = 1.9; // horizontal stretch

function place(items, ring, offset = 0) {
  const r = RINGS[ring];
  return items.map((it, i) => {
    const a = offset + (i / Math.max(items.length, 1)) * Math.PI * 2;
    return { ...it, x: CX + Math.cos(a) * r * ELLIPSE, y: CY + Math.sin(a) * r, ring };
  });
}

// Pages are named by role, not title: "Runbook", "Postmortem OPS-5". The full title stays in the popover.
const pageLabel = (p) => {
  if (p.kind === 'runbook') return 'Runbook';
  const inc = p.title.match(/[A-Z][A-Z0-9]+-\d+/)?.[0];
  return p.kind === 'postmortem' ? (inc ? `Postmortem ${inc}` : 'Postmortem') : short(p.title, 16);
};

const short = (s, n = 22) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s);

const KIND = { incident: 'Incident', runbook: 'Runbook', postmortem: 'Postmortem', page: 'Confluence page', person: 'Person', change: 'Change', center: 'This change' };
const STATUS = { must: 'Must fix', should: 'Review', accepted: 'Accepted', fine: 'Checked' };

/** Build every node with position and status. Exported for the panel (finding → node lookups). */
export function buildNodes(result) {
  const { map, findings, issue } = result;
  const ring2 = [
    ...map.incidents.map((i) => ({ id: i.key, kind: 'incident', label: i.key, title: i.summary, open: `/browse/${i.key}` })),
    ...map.pages.map((p) => ({ id: p.id, kind: p.kind ?? 'page', label: pageLabel(p), title: p.title, url: p.url })),
  ];
  const people = map.people.filter((p, i, a) => a.findIndex((q) => q.accountId === p.accountId) === i);
  const ring3 = [
    ...people.map((p) => ({ id: p.accountId, kind: 'person', label: short(p.displayName, 16), title: p.accountId === map.area.lead?.accountId ? `${p.displayName}, owner of ${map.area.name}` : p.displayName })),
    ...map.related.slice(0, 6).map((r) => ({ id: r.key, kind: 'change', label: r.key, title: r.summary, open: `/browse/${r.key}` })),
    ...map.links
      .filter((l) => !map.incidents.some((i) => i.key === l.key))
      .slice(0, 4)
      .map((l) => ({ id: l.key, kind: 'change', label: l.key, title: `${l.relation} · ${l.summary ?? ''}`, open: `/browse/${l.key}` })),
  ];
  // One node per item: an open incident can also be a linked or related issue.
  const seen = new Set(ring2.map((n) => n.id));
  const ring3u = ring3.filter((n) => !seen.has(n.id) && seen.add(n.id));
  const center = { id: CENTER, kind: 'center', label: issue.key, title: issue.summary ?? map.area.name, x: CX, y: CY, ring: 1 };
  return [center, ...place(ring2, 2, -Math.PI / 2), ...place(ring3u, 3, -Math.PI / 2 + 0.4)].map((n) => ({ ...n, status: nodeStatus(n.id, findings) }));
}

function Shape({ kind }) {
  if (kind === 'person') return <circle r="9" />;
  if (kind === 'incident') return <path d="M0,-10 L10,8 L-10,8 Z" />;
  if (kind === 'change') return <rect x="-8" y="-8" width="16" height="16" rx="3" />;
  return <rect x="-7" y="-9" width="14" height="18" rx="2" />;
}

export default function BlastMap({ result, filter, onFilter, counts, selected, onSelect, lit, onHoverNode }) {
  const { map, findings } = result;
  const nodes = useMemo(() => buildNodes(result), [result]);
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
    <figure className="map" aria-label={`Blast map: ${nodes.length} connected items, ${flagged} flagged`} onKeyDown={(e) => e.key === 'Escape' && clear()}>
      <div className="map-stage">
        {steps.length > 0 && (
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
          {RINGS.slice(1).map((r, i) => (
            <ellipse key={r} cx={CX} cy={CY} rx={r * ELLIPSE} ry={r} className={`ring ring-${i + 1}`} style={{ '--d': `${i * 120}ms` }} />
          ))}
          {nodes.slice(1).map((n) => (
            <line key={`l-${n.id}`} x1={CX} y1={CY} x2={n.x} y2={n.y} className={`spoke spoke-${n.status}${dim(n.id) ? ' dim' : ''}${focusSet?.has(n.id) ? ' lit' : ''}`} style={{ '--d': `${300 + n.ring * 180}ms` }} />
          ))}
          <g className={`node node-area st-${nodes[0].status}${dim(CENTER) ? ' dim' : ''}${selected === CENTER ? ' selected' : ''}${tour && selected === CENTER ? ' touring' : ''}`} style={{ '--d': '150ms' }} {...nodeProps(nodes[0], 0)}>
            <ellipse cx={CX} cy={CY} rx={RINGS[1] * ELLIPSE * 0.62} ry={RINGS[1] * 0.62} />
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
                <Shape kind={n.kind} />
                <text y="24" className="node-label">{n.label}</text>
              </g>
            </g>
          ))}
        </svg>
        {sel && <Popover node={sel} findings={findingsForNode(sel.id, findings)} onClose={clear} />}
      </div>
      <figcaption className="map-caption">
        <span className="map-summary">
          <span>
            <strong>{nodes.length}</strong> items checked around {map.area.name}, <strong>{flagged}</strong> flagged
          </span>
          <span className="shapes" aria-label="Shape key">
            <svg viewBox="-11 -11 22 22" aria-hidden="true"><path d="M0,-10 L10,8 L-10,8 Z" /></svg>Incident
            <svg viewBox="-11 -11 22 22" aria-hidden="true"><rect x="-7" y="-9" width="14" height="18" rx="2" /></svg>Page
            <svg viewBox="-11 -11 22 22" aria-hidden="true"><circle r="9" /></svg>Person
            <svg viewBox="-11 -11 22 22" aria-hidden="true"><rect x="-8" y="-8" width="16" height="16" rx="3" /></svg>Change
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
      </figcaption>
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
    <div className="popover" style={style} role="region" aria-live="polite" aria-label={`${KIND[node.kind]} ${node.label}`}>
      <div className="pop-head">
        <span className={`pop-kind st-text-${node.status}`}>{KIND[node.kind]} · {STATUS[node.status]}</span>
        <button className="pop-close" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className="pop-title">{node.kind === 'center' ? `${node.label} ${node.title ?? ''}` : node.title}</div>
      {findings.length ? (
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
