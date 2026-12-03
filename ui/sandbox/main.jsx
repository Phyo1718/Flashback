import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Panel from '../src/views/Panel.jsx';
import Radar from '../src/views/Radar.jsx';
import { session } from './session.js';
import '../src/styles.css';
import './sandbox.css';

// Judge sandbox shell: a minimal Jira-like frame around the app's real components (issue panel, Release Radar).
// Routes live in the hash (#/browse/TIX-61, #/radar) so links can be shared and the back button works.

const REPO = 'https://github.com/Phyo1718/Flashback';
// shaped like a Forge localId so the panel's "Release Radar" link resolves (session.go maps it to #/radar)
const SANDBOX_LOCAL_ID = 'ari:cloud:ecosystem::extension/00000000-0000-0000-0000-000000000000/00000000-0000-0000-0000-000000000000/static/sandbox';

const STEPS = [
  {
    href: '#/browse/TIX-61',
    label: 'The change',
    sub: 'TIX-61',
    is: (r) => r.view === 'issue' && r.key === 'TIX-61',
    todo: 'TIX-61 wants to shorten the seat hold before Friday’s stadium on-sale. Flashback blocks it. Read why in the panel, then click “Add Robin Ito (demo) as reviewer” and watch the verdict change.',
  },
  {
    href: '#/radar',
    label: 'Release Radar',
    sub: 'replay the history',
    is: (r) => r.view === 'radar',
    todo: 'Press Play. Each tick is a release; a ring means Flashback would have flagged it, and a blue arc means the warning came before the incident. Drag the handle to any day to see what was known then.',
  },
  {
    href: '#/browse/INC-21',
    label: 'Write a lesson',
    sub: 'INC-21',
    is: (r) => r.view === 'issue' && r.key === 'INC-21',
    todo: 'INC-21 was resolved last week, but nobody wrote down what it taught. Write a lesson in the panel and save it, then go back to TIX-61: it now quotes your lesson.',
  },
];

function parse(hash) {
  const m = hash.match(/^#\/browse\/([A-Z][A-Z0-9]*-\d+)$/);
  if (m && session.has(m[1])) return { view: 'issue', key: m[1] };
  if (hash === '#/radar') return { view: 'radar' };
  return { view: 'issue', key: 'TIX-61' };
}

function useRoute() {
  const [route, setRoute] = useState(() => parse(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parse(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

function Issue({ k, route }) {
  const i = session.issue(k);
  session.setIssue(k);
  const incident = i.labels.includes('incident');
  const [desc] = i.description.split('\n\n— Synthetic');
  return (
    <div className="sb-issue">
      <article className="sb-issue-main">
        <StepCard route={route} />
        <p className="sb-crumb small">
          {incident ? 'Stagedoor Incidents' : 'Stagedoor Ticketing'} <span aria-hidden="true">/</span> {k}
        </p>
        <h1 className="sb-h1">{i.summary}</h1>
        <p className="sb-meta">
          <span className={`sb-status ${i.done ? 'done' : 'progress'}`}>{i.done ? 'Done' : 'In Progress'}</span>
          <span className="small muted">Component: {i.area}</span>
          {i.priority && <span className="small muted">Priority: {i.priority}</span>}
        </p>
        <h2 className="sb-h2">Description</h2>
        <p className="sb-desc">{desc}</p>
        <p className="small muted">Synthetic demo data.</p>
        {i.links.length > 0 && (
          <>
            <h2 className="sb-h2">Linked work items</h2>
            <ul className="sb-links">
              {i.links.map((l) => (
                <li key={l.key}>
                  <span className="small muted">{l.relation}</span> <a href={`#/browse/${l.key}`}>{l.key}</a> {session.issue(l.key)?.summary}
                </li>
              ))}
            </ul>
          </>
        )}
      </article>
      <aside className="sb-panel" aria-label="Flashback issue panel">
        <p className="sb-panel-title">Flashback</p>
        <Panel key={k} context={{ localId: SANDBOX_LOCAL_ID, extension: { type: 'jira:issuePanel', issue: { key: k } } }} />
      </aside>
    </div>
  );
}

function StepCard({ route }) {
  const i = STEPS.findIndex((st) => st.is(route));
  if (i < 0) {
    return (
      <div className="sb-step">
        <p className="sb-step-k small">Exploring</p>
        <p className="sb-step-todo">Every issue key is a link. When you are done looking around, pick up the tour again.</p>
        <a className="btn btn-primary sb-next" href={STEPS[0].href}>Back to step 1: {STEPS[0].sub} →</a>
      </div>
    );
  }
  const next = STEPS[i + 1];
  return (
    <div className="sb-step">
      <p className="sb-step-k small">Step {i + 1} of {STEPS.length} · {STEPS[i].label}</p>
      <p className="sb-step-todo">{STEPS[i].todo}</p>
      {next ? (
        <a className="btn btn-primary sb-next" href={next.href}>Next: {next.label} →</a>
      ) : (
        <a className="btn btn-primary sb-next" href={STEPS[0].href}>Back to TIX-61 to see your lesson →</a>
      )}
    </div>
  );
}

function Steps({ route }) {
  return (
    <nav className="sb-steps" aria-label="Sandbox tour">
      <ol>
        {STEPS.map((st, n) => (
          <li key={st.href}>
            <a href={st.href} aria-current={st.is(route) ? 'step' : undefined}>
              <span className="sb-step-n" aria-hidden="true">{n + 1}</span>
              <span>
                <strong>{st.label}</strong>
                <span className="sb-step-sub">{st.sub}</span>
              </span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function Shell() {
  const route = useRoute();
  const [gen, setGen] = useState(0);
  useEffect(() => session.onReset(() => setGen((g) => g + 1)), []);
  useEffect(() => {
    document.title = route.view === 'radar' ? 'Release Radar · Flashback sandbox' : `${route.key} · Flashback sandbox`;
    window.scrollTo(0, 0);
  }, [route]);
  return (
    <>
      <header className="sb-top">
        <a className="sb-brand" href="#/browse/TIX-61">
          Flashback <span className="sb-chip">Sandbox</span>
        </a>
        <button className="btn btn-subtle sb-reset" onClick={() => session.reset()}>
          Reset
        </button>
      </header>
      <div className="sb-note small">
        <strong>Try Flashback without installing it.</strong> Stagedoor is a fictional ticketing company: all data is synthetic. The
        app’s own engine and screens run in your browser; nothing is sent anywhere. <a href={REPO}>Source on GitHub</a>.
      </div>
      <main className="sb-main" key={gen}>
        <Steps route={route} />
        {route.view === 'radar' ? (
          <section aria-label="Release Radar" className="sb-radar">
            <StepCard route={route} />
            <h1 className="sb-h1">Release Radar</h1>
            <Radar context={{ extension: { type: 'jira:projectPage', project: { key: 'TIX' } } }} />
          </section>
        ) : (
          <Issue key={route.key} k={route.key} route={route} />
        )}
      </main>
    </>
  );
}

createRoot(document.getElementById('root')).render(<Shell />);
