import React, { useEffect, useMemo, useRef, useState } from 'react';
import { familyTree } from '../../../src/engine/flashback.js';
import { fmtDate } from '../format.js';

// R4 Incident family tree: the learning loop as one picture. Each row is one incident: the change that caused it, the
// lesson the team wrote, and the later changes Flashback flagged because of it. When one of those later changes went
// on to cause an incident itself, a loop-back arc joins it to that incident's row. Hand-drawn SVG; below 600px the
// same data renders as cards. Select a node to see its whole family; issue keys in the detail open the issue.

const W = 800; // nodes end at 780; the loop-back arcs run down the right margin
const NODE_W = 160;
const LESSON_W = 180;
const NODE_H = 40;
const GAP_Y = 10; // between stacked learners
const ROW_GAP = 40; // between families, room for the loop-back arc
const TOP = 30;
const COL = { cause: 0, incident: 200, lesson: 400, learner: 620 };
const VERDICT = { blocked: 'Blocked', care: 'Ship with care', ready: 'Ready' };

const trunc = (s = '', n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Draw lesson-flagged, open and chain-continuing learners; fold the rest ("area broke" only) into one "+N" node. */
function visible(f) {
  const keep = f.learners.filter((l) => l.via === 'lesson' || l.open || l.continuesTo);
  const hidden = f.learners.filter((l) => !keep.includes(l));
  return { shown: keep, more: hidden.length, hidden };
}

function layout(families) {
  let y = TOP;
  return families.map((f0) => {
    const { shown, more, hidden } = visible(f0);
    const f = { ...f0, learners: shown, more, hidden };
    const n = Math.max(1, shown.length + (more ? 1 : 0));
    const h = n * NODE_H + (n - 1) * GAP_Y;
    const row = { f, y, h, mid: y + h / 2, learnerY: [...shown, ...(more ? [null] : [])].map((_, i) => y + i * (NODE_H + GAP_Y)) };
    y += h + ROW_GAP;
    return row;
  });
}

const curve = (x1, y1, x2, y2) => {
  const mx = (x1 + x2) / 2;
  return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
};

function Node({ x, y, w = NODE_W, kind, title, sub, label, active, dim, onSelect }) {
  return (
    <g
      className={`ft-node ft-${kind}${active ? ' active' : ''}${dim ? ' dim' : ''}`}
      transform={`translate(${x},${y})`}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={active}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(e);
        }
      }}
    >
      <title>{label}</title>
      <rect width={w} height={NODE_H} rx="7" />
      <text x="10" y="16" className="ft-key">{title}</text>
      <text x="10" y="31" className="ft-sub">{sub}</text>
    </g>
  );
}

const POP_KIND = { cause: 'Change that caused it', incident: 'Incident', lesson: 'What the team learned', ghost: 'No lesson written', learner: 'Flagged later', more: 'Also flagged' };

/** Small card next to the clicked box: what it is, in full, and a way to open it. */
function Popover({ pop, height, onOpen, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    (ref.current?.querySelector('.ft-pop-open') ?? ref.current?.querySelector('.pop-close'))?.focus();
    const key = (e) => e.key === 'Escape' && onClose(true);
    const away = (e) => !ref.current?.contains(e.target) && !e.target.closest?.('.ft-node') && onClose(false);
    document.addEventListener('keydown', key);
    document.addEventListener('mousedown', away);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('mousedown', away);
    };
  }, [pop, onClose]);
  const { kind, f, item } = pop;
  const below = pop.y + NODE_H + 160 < height || pop.y < 120;
  const left = ((pop.x + pop.w / 2) / W) * 100;
  const tx = pop.x >= COL.learner ? '-80%' : pop.x <= COL.cause ? '-20%' : '-50%';
  const style = below
    ? { left: `${left}%`, top: `${((pop.y + NODE_H) / height) * 100}%`, transform: `translate(${tx}, 8px)` }
    : { left: `${left}%`, top: `${(pop.y / height) * 100}%`, transform: `translate(${tx}, calc(-100% - 8px))` };
  const view = (key, label = `View ${key}`) => (
    <button className="btn btn-primary ft-pop-open" onClick={() => onOpen(key)}>
      {label} →
    </button>
  );
  let body;
  if (kind === 'cause') {
    body = (
      <>
        <div className="pop-title">{item.key} {item.summary}</div>
        <p className="small muted">Shipped {fmtDate(item.at)}. {item.flagged ? 'Flashback would have flagged it that day.' : 'Flashback would not have flagged it: nothing earlier pointed at it.'} Then caused {f.incident.key}.</p>
        {view(item.key)}
      </>
    );
  } else if (kind === 'incident') {
    body = (
      <>
        <div className="pop-title">{item.key} {item.summary}</div>
        <p className="small muted">{fmtDate(item.at)}. {f.cause ? (item.caught ? `Warned before: ${f.cause.key} was flagged when it shipped.` : `Missed: nothing warned before ${f.cause.key} shipped.`) : 'No change in this project is linked as its cause.'}</p>
        {view(item.key)}
      </>
    );
  } else if (kind === 'lesson') {
    body = (
      <>
        <blockquote className="ft-pop-quote">“{f.lesson.text}”</blockquote>
        <p className="small muted">Written after {f.incident.key}. Flashback quotes it on every later change in this area.</p>
        {view(f.incident.key, `View ${f.incident.key} and its lessons`)}
      </>
    );
  } else if (kind === 'ghost') {
    body = (
      <>
        <p className="small">Nobody wrote down what {f.incident.key} taught, so later changes only learn that the area broke, not what to do differently.</p>
        {view(f.incident.key, `Write them on ${f.incident.key}`)}
      </>
    );
  } else if (kind === 'learner') {
    body = (
      <>
        <div className="pop-title">{item.key} {item.summary}</div>
        <p className="small muted">
          {item.open ? `Open now: ${VERDICT[item.verdict] ?? 'not checked'}.` : `Shipped ${fmtDate(item.at)}.`} Flagged {item.via === 'lesson' ? `by the lesson from ${f.incident.key}` : `because ${f.incident.key} broke the area`}.
          {item.continuesTo ? ` Later caused ${item.continuesTo}.` : ''}
        </p>
        {view(item.key)}
      </>
    );
  } else {
    body = (
      <>
        <p className="small muted">Flagged because {f.incident.key} broke the area; no lesson to quote.</p>
        <ul className="ft-pop-list">
          {f.hidden.map((l) => (
            <li key={l.key}>
              <button className="link small" onClick={() => onOpen(l.key)}>{l.key}</button> <span className="small">{l.summary}</span>
            </li>
          ))}
        </ul>
      </>
    );
  }
  return (
    <div ref={ref} className="popover ft-pop" style={style} role="dialog" aria-label={`${POP_KIND[kind]}${item?.key ? ` ${item.key}` : ''}`}>
      <div className="pop-head">
        <span className="pop-kind">{POP_KIND[kind]}</span>
        <button className="pop-close" onClick={() => onClose(true)} aria-label="Close">×</button>
      </div>
      {body}
    </div>
  );
}

function Detail({ f, IssueLink }) {
  const { incident, cause, lesson, learners } = f;
  return (
    <div className="ft-detail">
      <p className="ft-step">
        <span className="ft-step-k">Caused by</span>
        {cause ? (
          <span>
            <IssueLink k={cause.key} /> {cause.summary} <span className="muted">· shipped {fmtDate(cause.at)}{cause.flagged ? ', flagged' : ', not flagged'}</span>
          </span>
        ) : (
          <span className="muted">No change in this project is linked as its cause.</span>
        )}
      </p>
      <p className="ft-step">
        <span className="ft-step-k">Incident</span>
        <span>
          <IssueLink k={incident.key} /> {incident.summary} <span className="muted">· {fmtDate(incident.at)}</span>
        </span>
      </p>
      <p className="ft-step">
        <span className="ft-step-k">Lesson</span>
        {lesson ? <span className="ft-quote">“{lesson.text}”</span> : <span className="muted">No lesson written. Later changes were flagged only because the area broke.</span>}
      </p>
      <div className="ft-step">
        <span className="ft-step-k">Flagged later</span>
        {learners.length ? (
          <ul className="ft-learners">
            {learners.map((l) => (
              <li key={l.key}>
                <IssueLink k={l.key} /> {l.summary}{' '}
                <span className="muted">
                  · {l.open ? `open, ${VERDICT[l.verdict] ?? 'not checked'}` : `shipped ${fmtDate(l.at)}`}
                  {l.continuesTo ? ` · then caused ${l.continuesTo}` : ''}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <span className="muted">Nothing yet. No later change touched this area while the incident counted as recent.</span>
        )}
      </div>
    </div>
  );
}

export function FamilyTree({ timeline, openChanges = [], openPending = false, IssueLink, onOpen = () => {} }) {
  const tree = useMemo(() => familyTree(timeline, openChanges), [timeline, openChanges]);
  const rows = useMemo(() => layout(tree.families), [tree]);
  // nothing is dimmed until someone picks a family (open changes load separately, so a default pick would jump)
  const [selected, setSel] = useState(null);
  const [pop, setPop] = useState(null);
  const lastNode = useRef(null);
  const closePop = React.useCallback((refocus) => {
    setPop(null);
    if (refocus) lastNode.current?.focus();
  }, []);
  if (!tree.families.length) return <p className="muted">No incident is linked to a change here or has flagged a later one yet, so there is no family to draw.</p>;

  const rowOf = new Map(rows.map((r) => [r.f.incident.key, r]));
  // loop-back arcs: a learner (row i) that later caused the incident of row j
  const loops = rows.flatMap((r) =>
    r.f.learners
      .map((l, i) => ({ l, from: r, i, to: l.continuesTo && rowOf.get(l.continuesTo) }))
      .filter((x) => x.to && x.to.y > x.from.y),
  );
  const height = rows.length ? rows[rows.length - 1].y + rows[rows.length - 1].h + 12 : 80;
  const inFamily = (key) => !selected || key === selected;
  const selFamily = tree.families.find((f) => f.incident.key === selected);

  return (
    <section className="ft" aria-labelledby="ft-title">
      <div className="fb-head">
        <div>
          <h3 id="ft-title" className="fb-title">How each incident taught the next change</h3>
          <p className="muted small fb-sub">
            {tree.loops
              ? `${tree.loops} full loop${tree.loops === 1 ? '' : 's'}: a change caused an incident, and what the team learned flagged a later change.`
              : 'No full loop yet: no incident has flagged a later change.'}
            {tree.openFlagged ? ` ${tree.openFlagged} open change${tree.openFlagged === 1 ? ' is' : 's are'} flagged by a past incident right now.` : ''}
            {openPending ? ' Checking open changes…' : ''}
          </p>
        </div>
      </div>
      <div className="ft-chart">
        <svg viewBox={`0 0 ${W} ${height}`} role="group" aria-label="Incident family tree. Select a node to see its family.">
          <defs>
            <marker id="ft-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L8,4 L0,8 z" className="ft-arrowhead" />
            </marker>
          </defs>
          <g className="ft-cols" aria-hidden="true">
            <text x={COL.cause}>Change that caused it</text>
            <text x={COL.incident}>Incident</text>
            <text x={COL.lesson}>What the team learned</text>
            <text x={COL.learner}>Later changes it flagged</text>
          </g>
          {rows.map((r) => {
            const { f } = r;
            const on = !!selected && selected === f.incident.key;
            const dim = !inFamily(f.incident.key);
            const top = r.mid - NODE_H / 2;
            const hasLesson = !!f.lesson;
            const anyLearner = f.learners.length + f.more > 0;
            const fromX = COL.lesson + LESSON_W;
            const pick = (kind, x, y, w = NODE_W, item = null) => (e) => {
              lastNode.current = e?.currentTarget ?? null;
              const same = pop && pop.kind === kind && pop.f.incident.key === f.incident.key && pop.item?.key === item?.key;
              setSel(same ? null : f.incident.key);
              setPop(same ? null : { kind, f, item, x, y, w });
            };
            return (
              <g key={f.incident.key} className={`ft-row${on ? ' active' : ''}`}>
                {f.cause && <path className={`ft-edge ft-edge-cause${dim ? ' dim' : ''}`} d={curve(COL.cause + NODE_W, r.mid, COL.incident, r.mid)} markerEnd="url(#ft-arrow)" />}
                {(hasLesson || anyLearner) && <path className={`ft-edge${hasLesson ? '' : ' ft-edge-area'}${dim ? ' dim' : ''}`} d={curve(COL.incident + NODE_W, r.mid, COL.lesson, r.mid)} markerEnd="url(#ft-arrow)" />}
                {f.learners.map((l, i) => (
                  <path
                    key={l.key}
                    className={`ft-edge ft-edge-flag${l.via === 'area' ? ' ft-edge-area' : ''}${dim ? ' dim' : ''}`}
                    d={curve(fromX, r.mid, COL.learner, r.learnerY[i] + NODE_H / 2)}
                    markerEnd="url(#ft-arrow)"
                  />
                ))}
                {f.more > 0 && <path className={`ft-edge ft-edge-flag ft-edge-area${dim ? ' dim' : ''}`} d={curve(fromX, r.mid, COL.learner, r.learnerY[f.learners.length] + NODE_H / 2)} markerEnd="url(#ft-arrow)" />}
                {f.cause ? (
                  <Node x={COL.cause} y={top} kind="cause" title={f.cause.key} sub={trunc(f.cause.summary, 26)} label={`${f.cause.key} ${f.cause.summary}, caused ${f.incident.key}`} active={on} dim={dim} onSelect={pick('cause', COL.cause, top, NODE_W, f.cause)} />
                ) : (
                  <text x={COL.cause + 10} y={r.mid + 4} className={`ft-none${dim ? ' dim' : ''}`}>No linked cause</text>
                )}
                <Node x={COL.incident} y={top} kind="incident" title={f.incident.key} sub={trunc(f.incident.summary, 26)} label={`Incident ${f.incident.key} ${f.incident.summary}`} active={on} dim={dim} onSelect={pick('incident', COL.incident, top, NODE_W, f.incident)} />
                {hasLesson ? (
                  <Node x={COL.lesson} y={top} w={LESSON_W} kind="lesson" title="Lesson" sub={`“${trunc(f.lesson.text, 28)}”`} label={`Lesson from ${f.incident.key}: ${f.lesson.text}`} active={on} dim={dim} onSelect={pick('lesson', COL.lesson, top, LESSON_W)} />
                ) : anyLearner ? (
                  <Node x={COL.lesson} y={top} w={LESSON_W} kind="lesson ghost" title="No lesson written" sub="area broke, so flagged" label={`${f.incident.key}: no lesson written; later changes were flagged because the area broke`} active={on} dim={dim} onSelect={pick('ghost', COL.lesson, top, LESSON_W)} />
                ) : (
                  <text x={COL.lesson + 10} y={r.mid + 4} className={`ft-none${dim ? ' dim' : ''}`}>No lesson written yet</text>
                )}
                {f.more > 0 && (
                  <Node
                    x={COL.learner}
                    y={r.learnerY[f.learners.length]}
                    kind="learner more"
                    title={`+${f.more} more`}
                    sub="area broke, so flagged"
                    label={`${f.more} more changes flagged because the area broke after ${f.incident.key}`}
                    active={on}
                    dim={dim}
                    onSelect={pick('more', COL.learner, r.learnerY[f.learners.length])}
                  />
                )}
                {f.learners.map((l, i) => (
                  <Node
                    key={l.key}
                    x={COL.learner}
                    y={r.learnerY[i]}
                    kind={l.open ? 'learner open' : 'learner'}
                    title={l.open ? `${l.key} · open` : l.key}
                    sub={trunc(l.summary, 26)}
                    label={`${l.key} ${l.summary}, flagged because of ${f.incident.key}${l.open ? ', still open' : ''}`}
                    active={on}
                    dim={dim}
                    onSelect={pick('learner', COL.learner, r.learnerY[i], NODE_W, l)}
                  />
                ))}
              </g>
            );
          })}
          {loops.map(({ l, from, i, to }) => {
            const ym = from.learnerY[i] + NODE_H / 2;
            const xr = W - 8;
            const x2 = COL.cause + NODE_W / 2;
            const y2 = to.mid - NODE_H / 2;
            const gy = to.y - ROW_GAP / 2; // the empty gap just above the row it continues into
            const on = inFamily(from.f.incident.key) || inFamily(to.f.incident.key);
            return (
              <g key={`${l.key}-${to.f.incident.key}`} className={`ft-loop${on ? '' : ' dim'}`} aria-hidden="true">
                <path d={`M${COL.learner + NODE_W},${ym} H${xr - 6} Q${xr},${ym} ${xr},${ym + 6} V${gy - 6} Q${xr},${gy} ${xr - 6},${gy} H${x2 + 6} Q${x2},${gy} ${x2},${gy + 6} V${y2}`} markerEnd="url(#ft-arrow)" />
                <text x={COL.incident + NODE_W / 2} y={gy - 5}>{`${l.key} shipped, then caused ${to.f.incident.key}`}</text>
              </g>
            );
          })}
        </svg>
        {pop && <Popover pop={pop} height={height} onOpen={onOpen} onClose={closePop} />}
      </div>
      <ul className="ft-cards">
        {tree.families.map((f) => (
          <li key={f.incident.key}>
            <Detail f={f} IssueLink={IssueLink} />
          </li>
        ))}
      </ul>
      <div className="ft-selected" aria-live="polite">
        {selFamily ? <Detail f={selFamily} IssueLink={IssueLink} /> : <p className="muted small">Select any box to follow one incident: what caused it, what the team learned, and which changes that lesson flagged.</p>}
      </div>
      <div className="fb-legend small muted" aria-hidden="true">
        <span><i className="lg-arc lg-arc-cause" /> caused</span>
        <span><i className="lg-arc" /> flagged by a lesson</span>
        <span><i className="lg-arc lg-arc-missed" /> flagged because the area broke</span>
        <span><i className="lg-arc lg-arc-loop" /> the same change later caused an incident</span>
      </div>
    </section>
  );
}
