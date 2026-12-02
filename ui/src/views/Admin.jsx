import React from 'react';
import { router } from '@forge/bridge';
import SeedRunner from '../components/SeedRunner.jsx';
import SettingsForm from '../components/SettingsForm.jsx';
import Coverage from '../components/Coverage.jsx';

export default function Admin() {
  return (
    <div className="pc admin">
      <h2>Precedent</h2>
      <p className="muted">Stops risky releases using what your company already knows, and records who accepted the risk.</p>

      <SettingsForm />
      <Coverage />

      <section className="card">
        <h3 className="section-title">Release gate (optional)</h3>
        <p className="muted small">
          The issue panel works on its own. To also block the transition that ships work while a must-fix is open, attach the Precedent validator once per workflow:
        </p>
        <ol className="steps small">
          <li>Open the project's workflow (Project settings → Workflows → Edit).</li>
          <li>Select the transition that ships work, e.g. <em>Done</em> or <em>Released</em>.</li>
          <li>Add rule → Validators → <strong>Precedent release check</strong>, then publish.</li>
        </ol>
        <p className="muted small">If Precedent ever fails, the gate lets the transition through. It never locks a team out of its workflow.</p>
        <button className="link small" onClick={() => router.open('/jira/settings/issues/workflows')}>Open workflows</button>
      </section>
      <section className="card">
        <h3 className="section-title">Demo scenario</h3>
        <p className="muted small">
          Creates a fictional Payments team so you can try Precedent in two minutes: a Payments project, an incidents project with seven past incidents, and a Confluence space
          with runbooks and postmortems. Everything is labelled <code>precedent-demo</code>.
          Reset retires the previous demo and loads a fresh one, so you can run the story again from Blocked.
        </p>
        <SeedRunner onDone={(s) => s.heroKey && router.navigate(`/browse/${s.heroKey}`)} />
      </section>
    </div>
  );
}
