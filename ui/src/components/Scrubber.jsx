import React, { useEffect, useMemo, useRef, useState } from 'react';
import BlastMap from './BlastMap.jsx';
import { stateAt, stepFrom, daysWarned } from '../../../src/engine/flashback.js';
import { filterCounts } from '../mapLinks.js';

// R2 Time scrubber: the project's history as a seismograph. Releases are ticks under the line, incidents are quakes,
// arcs join an incident to the change that caused it. Drag the handle back to any day and the blast map rebuilds with
// only what was known that day: the warning Flashback would have given lights up before the quake.
// Hand-drawn SVG, no chart dependency. Keyboard: the handle is a slider (←/→ event by event, Shift = a week).

const W = 720;
const H = 196;
const PAD = 18;
const BASE = 92; // seismograph baseline
const TICK_Y = 124;
const AXIS_Y = 166;
const DAY = 864e5;
const VERDICT = { blocked: 'Blocked', care: 'Ship with care', ready: 'Ready' };
const HOLD = { warn: 2800, incident: 2400, other: 450 }; // autoplay pause per event (ms)
const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const fmt = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const fmtShort = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const days = (a, b) => Math.round((b - a) / DAY);
const laterText = (n) => (n < 1 ? 'Later that day' : n === 1 ? '1 day later' : `${n} days later`);

// Deterministic jitter so the line looks alive but never changes between renders.
const noise = (x) => Math.sin(x * 12.9898) * 0.6 + Math.sin(x * 0.37) * 0.4;
// A quake: a short ramp up, then a decaying oscillation.
function burst(dx, amp) {
  if (dx < -4 || dx > 26) return 0;
  const env = dx < 0 ? (dx + 4) / 4 : Math.exp(-dx / 7);
  return -amp * env * Math.sin(dx * 1.25 + 0.6);
}

function seismoPath(quakes, from = PAD, to = W - PAD) {
  let d = '';
  for (let x = from; x <= to; x += 1.5) {
    const y = BASE + noise(x) * 1.4 + quakes.reduce((s, q) => s + burst(x - q.x, q.amp), 0);
    d += `${d ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
  }
  return d;
}

export function Scrubber({ timeline, IssueLink, openChanges = [] }) {
  const start = Date.parse(timeline.start);
  const end = Date.parse(timeline.end);
  const span = Math.max(end - start, DAY);
  const xOf = (ms) => PAD + ((ms - start) / span) * (W - 2 * PAD);
  const tOf = (x) => Math.min(end, Math.max(start, start + ((x - PAD) / (W - 2 * PAD)) * span));

  const events = useMemo(() => timeline.events.map((e) => ({ ...e, ms: Date.parse(e.at) })), [timeline]);
  const ships = events.filter((e) => e.type === 'ship');
  const incidents = events.filter((e) => e.type === 'incident');
  const quakes = useMemo(() => incidents.map((i) => ({ x: xOf(i.ms), amp: i.serious ? 46 : 26 })), [events]); // eslint-disable-line react-hooks/exhaustive-deps
  const path = useMemo(() => seismoPath(quakes), [quakes]);
  // Incident labels closer than ~34 units stack upwards so keys never overlap.
  const lift = useMemo(() => {
    const out = {};
    let lastX = -Infinity;
    let level = 0;
    for (const i of incidents) {
      const x = xOf(i.ms);
      level = x - lastX < 34 ? level + 1 : 0;
      out[i.key] = level * 12;
      lastX = x;
    }
    return out;
  }, [events]); // eslint-disable-line react-hooks/exhaustive-deps

  const [t, setT] = useState(end);
  const [playing, setPlaying] = useState(false);
  const reduced = useMemo(reducedMotion, []);
  const svgRef = useRef(null);
  const knobRef = useRef(null);
  const anim = useRef(null);

  const iso = new Date(t).toISOString();
  const st = stateAt(timeline, iso);
  const hx = xOf(t);

  // Animate the handle to a time (eases; instant with reduced motion).
  const glide = (to, ms = 650) => {
    cancelAnimationFrame(anim.current);
    if (reduced) return setT(to);
    const from = t;
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      setT(from + (to - from) * e);
      if (k < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(anim.current), []);

  // Autoplay: walk through every event from the start, pausing longer where the story is.
  const holdFor = (e) => (e.type === 'incident' ? HOLD.incident : e.flagged && e.snapshot ? HOLD.warn : HOLD.other);
  useEffect(() => {
    if (!playing) return undefined;
    const i = stepFrom(timeline, iso, 1);
    if (i < 0) {
      setPlaying(false);
      glide(end, 900);
      return undefined;
    }
    const ev = events[i];
    const prev = events[i - 1];
    const timer = setTimeout(() => glide(ev.ms), prev && prev.ms <= t ? holdFor(prev) : 300);
    return () => clearTimeout(timer);
  }, [playing, t]); // eslint-disable-line react-hooks/exhaustive-deps

  const play = () => {
    if (reduced) return jump(1);
    if (playing) return setPlaying(false);
    if (t >= end - DAY) setT(start);
    setPlaying(true);
  };
  const jump = (dir) => {
    setPlaying(false);
    const i = stepFrom(timeline, iso, dir);
    if (i >= 0) glide(events[i].ms, 450);
    else glide(dir > 0 ? end : start, 450);
  };

  // Pointer: click or drag anywhere on the chart.
  const fromPointer = (e) => {
    const r = svgRef.current.getBoundingClientRect();
    setT(tOf(((e.clientX - r.left) / r.width) * W));
  };
  const onDown = (e) => {
    setPlaying(false);
    cancelAnimationFrame(anim.current);
    svgRef.current.setPointerCapture?.(e.pointerId);
    fromPointer(e);
    knobRef.current?.focus({ preventScroll: true });
  };
  const onMove = (e) => e.buttons === 1 && fromPointer(e);
  const onKey = (e) => {
    const k = e.key;
    if (k === 'ArrowLeft' || k === 'ArrowRight') {
      e.preventDefault();
      const dir = k === 'ArrowRight' ? 1 : -1;
      if (e.shiftKey) {
        setPlaying(false);
        setT((v) => Math.min(end, Math.max(start, v + dir * 7 * DAY)));
      } else jump(dir);
    } else if (k === 'Home' || k === 'End') {
      e.preventDefault();
      setPlaying(false);
      glide(k === 'Home' ? start : end, 450);
    } else if (k === ' ') {
      e.preventDefault();
      play();
    }
  };

  // The warning moment for each caught incident: the day its cause shipped.
  const jumps = incidents.filter((i) => i.warnedAt);
  const months = useMemo(() => {
    const out = [];
    const d = new Date(start);
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + 1);
    while (d.getTime() < end) {
      out.push(d.getTime());
      d.setUTCMonth(d.getUTCMonth() + 1);
    }
    return out;
  }, [start, end]);

  const ship = st.ship;
  // "Right now": blocked open changes, the area of the latest caught incident first (that's where history repeats).
  const lastCaughtArea = [...incidents].reverse().find((i) => i.caught)?.area;
  const nowBlocked = openChanges.filter((c) => c.verdict === 'blocked').sort((a, b) => (b.area === lastCaughtArea) - (a.area === lastCaughtArea)).slice(0, 2);
  const shipMs = ship ? Date.parse(ship.at) : null;
  const ahead = ship ? ship.caused.map((k) => events.find((e) => e.key === k)).filter(Boolean) : [];
  // One quiet announcement per release under the handle (not per animation frame).
  const [announce, setAnnounce] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setAnnounce(ship ? `${ship.key} ${ship.summary ?? ''}: Flashback would have said ${VERDICT[ship.verdict]}. Warned before ${st.caught} of ${st.causedTotal} incidents so far.` : ''), 400);
    return () => clearTimeout(id);
  }, [ship?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const valueText = `${fmt(t)}. ${ship ? `Last release: ${ship.key}, ${VERDICT[ship.verdict]}.` : 'Before the first release.'} ${st.incidents} incident${st.incidents === 1 ? '' : 's'} so far; warned before ${st.caught} of ${st.causedTotal}.`;

  return (
    <section className="fb" aria-labelledby="fb-title">
      <div className="fb-head">
        <div className="fb-titles">
          <h3 id="fb-title" className="fb-title">Your incident history, replayed</h3>
          <p className="small muted fb-sub">Drag back to the day before an incident. Only what the team knew that day counts.</p>
        </div>
        <div className="fb-score">
          <span className="fb-score-num">{st.caught}<span className="fb-score-of">/{st.causedTotal}</span></span>
          <span className="small">
            incidents caused by a release
            <br />
            had a warning first
            {st.incidents > st.causedTotal && <span className="block muted">{st.incidents - st.causedTotal} more had no causing release, not counted</span>}
          </span>
        </div>
      </div>

      <div className="fb-controls" role="group" aria-label="Flashback controls">
        <button className="btn btn-primary fb-play" onClick={play} aria-pressed={!reduced ? playing : undefined}>
          {reduced ? 'Next event →' : playing ? '❚❚ Pause' : t >= end - DAY ? '▶ Play the last months' : '▶ Play'}
        </button>
        <button className="btn btn-subtle" onClick={() => jump(-1)} aria-label="Previous event">←</button>
        <button className="btn btn-subtle" onClick={() => jump(1)} aria-label="Next event">→</button>
        <button className="btn btn-subtle" onClick={() => { setPlaying(false); glide(end, 450); }} disabled={t >= end - DAY}>Today</button>
      </div>
      <div className="fb-moments small" role="group" aria-label="Key moments">
        {jumps.length > 0 && <span className="muted">Key moments, the warning before:</span>}
        {jumps.map((i) => (
          <button key={i.key} className="link fb-jump" onClick={() => { setPlaying(false); glide(Date.parse(i.warnedAt)); }}>
            {i.key}
          </button>
        ))}
      </div>

      <div className="fb-chart">
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} onPointerDown={onDown} onPointerMove={onMove} aria-hidden="true">
          <defs>
            <clipPath id="fb-past"><rect x="0" y="0" width={Math.max(0, hx)} height={H} /></clipPath>
            <clipPath id="fb-future"><rect x={hx} y="0" width={Math.max(0, W - hx)} height={H} /></clipPath>
          </defs>
          {months.map((m) => (
            <g key={m}>
              <line x1={xOf(m)} x2={xOf(m)} y1={20} y2={AXIS_Y - 10} className="fb-grid" />
              <text x={xOf(m) + 3} y={AXIS_Y} className="fb-axis">{new Date(m).toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' })}</text>
            </g>
          ))}
          <path d={path} className="fb-line fb-line-future" clipPath="url(#fb-future)" />
          <path d={path} className="fb-line fb-line-past" clipPath="url(#fb-past)" />

          {/* cause arcs: change → the incident it caused; solid when Flashback would have warned */}
          {incidents.filter((i) => i.causedBy && i.ms <= t).map((i) => {
            const s = ships.find((x) => x.key === i.causedBy);
            if (!s) return null;
            const x1 = xOf(s.ms);
            const x2 = xOf(i.ms);
            const top = BASE - 62;
            return <path key={`arc-${i.key}`} d={`M${x1},${TICK_Y - 8} C${x1},${top} ${x2},${top} ${x2},${BASE - 40}`} className={`fb-arc ${i.caught ? 'fb-arc-warned' : 'fb-arc-missed'}`} />;
          })}

          {ships.map((s) => {
            const past = s.ms <= t;
            const warns = s.flagged && s.caused.length > 0;
            return (
              <g key={s.key} transform={`translate(${xOf(s.ms)},${TICK_Y})`} className={`fb-ship fb-ship-${s.verdict}${past ? ' past' : ''}${s.source === 'reconstructed' ? ' recon' : ''}`}>
                {warns && past && <circle r="11" className={`fb-warn-ring${st.ship?.key === s.key ? ' live' : ''}`} />}
                {s.verdict === 'blocked' ? <rect x="-3.5" y="-11" width="7" height="22" rx="1" /> : s.verdict === 'care' ? <path d="M-3,-8 h6 v16 h-6 z M-3,-1 h6" /> : <rect x="-3" y="-4" width="6" height="8" rx="2" />}
              </g>
            );
          })}

          {incidents.map((i) => {
            const past = i.ms <= t;
            return (
              <g key={i.key} transform={`translate(${xOf(i.ms)},${BASE - (i.serious ? 52 : 32)})`} className={`fb-inc${past ? ' past' : ''}${i.caught === null ? ' nocause' : ''}`}>
                <path d="M0,-7 L7,5 L-7,5 Z" />
                {past && <text y={-11 - (lift[i.key] ?? 0)} className="fb-inc-label">{i.key}</text>}
              </g>
            );
          })}

          <g className="fb-handle" transform={`translate(${hx},0)`}>
            <line y1={6} y2={H - 18} />
            <rect x={-38} y={H - 18} width={76} height={16} rx={8} className="fb-handle-tag" />
            <text y={H - 6.5} className="fb-handle-date">{fmtShort(t)}</text>
          </g>
        </svg>
        <div
          ref={knobRef}
          className="fb-knob"
          style={{ left: `${(hx / W) * 100}%` }}
          role="slider"
          tabIndex={0}
          aria-label="Point in time"
          aria-valuemin={start}
          aria-valuemax={end}
          aria-valuenow={Math.round(t)}
          aria-valuetext={valueText}
          onKeyDown={onKey}
          onPointerDown={onDown}
        />
        <div className="fb-legend small muted" aria-hidden="true">
          <span><i className="lg-tick lg-tick-blocked" />Blocked (tall)</span>
          <span><i className="lg-tick lg-tick-care" />Ship with care</span>
          <span><i className="lg-tick lg-tick-ready" />Ready (short)</span>
          <span><i className="lg-inc" />Incident caused by a release</span>
          <span><svg className="lg-tri" viewBox="-8 -8 16 14" aria-hidden="true"><path d="M0,-7 L7,5 L-7,5 Z" /></svg>No causing release (not counted)</span>
          <span><i className="lg-ring" />Release Flashback would have flagged</span>
          <span><i className="lg-arc lg-arc-warned" />Warned before it</span>
          <span><i className="lg-arc lg-arc-missed" />No warning</span>
        </div>
      </div>

      <p className="sr-only" aria-live="polite">{announce}</p>
      <AsOf t={t} ship={ship} shipMs={shipMs} ahead={ahead} IssueLink={IssueLink} atEnd={t >= end - DAY} nowBlocked={nowBlocked} st={st} />
    </section>
  );
}

function AsOf({ t, ship, shipMs, ahead, IssueLink, atEnd, nowBlocked, st }) {
  const snap = ship?.snapshot;
  const result = useMemo(
    () => (snap?.map?.area ? { issue: { key: ship.key, summary: ship.summary }, map: snap.map, findings: snap.findings.map((f) => ({ ...f, acknowledged: null })) } : null),
    [ship?.key, snap], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [selected, setSelected] = useState(null);
  const [lit, setLit] = useState(null);
  useEffect(() => setSelected(null), [ship?.key]);

  if (atEnd) {
    return (
      <div className="fb-asof fb-today">
        <p>
          <strong>Today.</strong> Replayed on this history, Flashback would have warned before <strong>{st.caught} of {st.causedTotal}</strong> incidents that a release caused.
          {st.uncaused.length > 0 && ` ${st.uncaused.join(' and ')} had no causing release in this project, so ${st.uncaused.length === 1 ? 'it is' : 'they are'} not counted.`}
          {nowBlocked.length > 0 && ' Right now:'}
        </p>
        {nowBlocked.map((c) => (
          <p key={c.key} className="fb-now">
            <span className="verdict verdict-compact verdict-blocked">Blocked</span> <IssueLink k={c.key} /> {c.summary}
          </p>
        ))}
      </div>
    );
  }
  if (!ship) return <div className="fb-asof"><p className="muted">{fmt(t)}: nothing had shipped yet in this window.</p></div>;

  // Incidents this release caused that have already happened at `t` (others in the area aren't its story).
  const happened = ahead.filter((i) => Date.parse(i.at) <= t);
  return (
    <div className="fb-asof">
      <div className="fb-asof-text">
        <p className="small muted fb-asof-date">As of {fmt(t)}</p>
        <p className="fb-asof-ship">
          <IssueLink k={ship.key} /> {ship.summary}
          <span className="small muted block">shipped {fmt(shipMs)} · {ship.area}{ship.source === 'reconstructed' ? ' · verdict reconstructed from what was known that day' : ' · verdict recorded at release'}</span>
        </p>
        <p className="fb-said">
          Flashback would have said <span className={`verdict verdict-compact verdict-${ship.verdict}`}>{VERDICT[ship.verdict]}</span>
        </p>
        {snap?.findings?.length ? (
          <ul className="fb-findings">
            {snap.findings.slice(0, 3).map((f) => (
              <li key={f.id} tabIndex={0} aria-label={`${f.level === 'must' ? 'Must fix' : 'Review'}: ${f.title}. Highlights its evidence on the map.`} className={`fb-finding fb-finding-${f.level}`} onMouseEnter={() => setLit(f.evidence.map((e) => e.key))} onMouseLeave={() => setLit(null)} onFocus={() => setLit(f.evidence.map((e) => e.key))} onBlur={() => setLit(null)}>
                <span className={`fb-level fb-level-${f.level}`}>{f.level === 'must' ? 'Must fix' : 'Review'}</span>
                <strong>{f.title}</strong>
                {f.quotes?.[0] && <span className="fb-quote">“{f.quotes[0]}”</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">Nothing in the team's history pointed at this change.</p>
        )}
        {ahead.filter((i) => Date.parse(i.at) > t).map((i) => (
          <p key={i.key} className={`fb-ahead ${i.caught ? 'warned' : 'missed'}`}>
            {i.caught ? '⚠ ' : ''}<strong>{laterText(days(t, Date.parse(i.at)))}:</strong> <IssueLink k={i.key} /> {i.summary}
          </p>
        ))}
        {happened.map((fresh) => (
          <p key={fresh.key} className={`fb-ahead happened ${fresh.caught ? 'warned' : 'missed'}`}>
            <IssueLink k={fresh.key} /> {fresh.summary}
            <span className="small block">
              {fresh.caught ? `Flashback's warning came ${daysWarned(fresh) === 1 ? '1 day' : `${daysWarned(fresh)} days`} earlier.` : 'No warning: nothing in the history pointed at it.'}
            </span>
          </p>
        ))}
      </div>
      {result && (
        <div className="fb-asof-map">
          <BlastMap
            compact
            key={ship.key}
            result={result}
            filter="all"
            onFilter={() => {}}
            counts={filterCounts(result.findings)}
            selected={selected}
            onSelect={(id) => setSelected(id)}
            lit={lit}
            onHoverNode={() => {}}
          />
        </div>
      )}
    </div>
  );
}
