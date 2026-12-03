import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Panel from '../src/views/Panel.jsx';
import Radar from '../src/views/Radar.jsx';
import { session } from './session.js';
import '../src/styles.css';
import './sandbox.css';

// Judge sandbox shell: a minimal Jira-like frame around the app's real components (issue panel, Release Radar).
// Routes live in the hash (#/browse/TIX-40, #/radar) so links can be shared and the back button works.

const REPO = 'https://github.com/Phyo1718/Flashback';

function parse(hash) {
  const m = hash.match(/^#\/browse\/([A-Z][A-Z0-9]*-\d+)$/);
  if (m && session.has(m[1])) return { view: 'issue', key: m[1] };
  if (hash === '#/radar') return { view: 'radar' };
  return { view: 'issue', key: 'TIX-40' };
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

function Issue({ k }) {
  const i = session.issue(k);
  session.setIssue(k);
  const incident = i.labels.includes('incident');
  const [desc] = i.description.split('\n\n— Synthetic');
  return (
    <div className="sb-issue">
      <article className="sb-issue-main">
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
        <Panel key={k} context={{ extension: { type: 'jira:issuePanel', issue: { key: k } } }} />
      </aside>
    </div>
  );
}

function Guide({ route }) {
  return (
    <ol className="sb-guide small">
      <li className={route.view === 'issue' && route.key === 'TIX-40' ? 'here' : ''}>
        <a href="#/browse/TIX-40">TIX-40</a> wants to shorten the seat hold before a stadium on-sale. See why it is blocked, then add the owner as reviewer with one click.
      </li>
      <li className={route.view === 'radar' ? 'here' : ''}>
        Open the <a href="#/radar">Release Radar</a> and press Play: the incident history replays, and the warnings light up before the incidents.
      </li>
      <li>
        Open <a href="#/browse/INC-14">INC-14</a> (no lessons yet), write one, and watch TIX-40 quote it.
      </li>
    </ol>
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
        <a className="sb-brand" href="#/browse/TIX-40">
          Flashback <span className="sb-chip">Sandbox</span>
        </a>
        <nav className="sb-nav" aria-label="Sandbox pages">
          <a href="#/browse/TIX-40" aria-current={route.view === 'issue' ? 'page' : undefined}>
            {route.view === 'issue' ? route.key : 'TIX-40'}
          </a>
          <a href="#/radar" aria-current={route.view === 'radar' ? 'page' : undefined}>
            Release Radar
          </a>
        </nav>
        <button className="btn btn-subtle sb-reset" onClick={() => session.reset()}>
          Reset
        </button>
      </header>
      <div className="sb-note small">
        <strong>Try Flashback without installing it.</strong> Stagedoor is a fictional ticketing company: all data is synthetic. The
        app’s own engine and screens run in your browser; nothing is sent anywhere. <a href={REPO}>Source on GitHub</a>.
      </div>
      <main className="sb-main" key={gen}>
        <Guide route={route} />
        {route.view === 'radar' ? (
          <section aria-label="Release Radar" className="sb-radar">
            <h1 className="sb-h1">Release Radar</h1>
            <Radar context={{ extension: { type: 'jira:projectPage', project: { key: 'TIX' } } }} />
          </section>
        ) : (
          <Issue key={route.key} k={route.key} />
        )}
      </main>
    </>
  );
}

createRoot(document.getElementById('root')).render(<Shell />);
