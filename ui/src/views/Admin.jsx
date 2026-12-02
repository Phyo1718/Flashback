import React from 'react';
import { router } from '@forge/bridge';
import SeedRunner from '../components/SeedRunner.jsx';

export default function Admin() {
  return (
    <div className="pc admin">
      <h2>Precedent</h2>
      <p className="muted">Stops risky releases using what your company already knows, and records who accepted the risk.</p>

      <section className="card">
        <h3 className="section-title">Demo scenario</h3>
        <p className="muted small">
          Creates a fictional Payments team so you can try Precedent in two minutes: a Payments project, an incidents project with six past incidents, and a Confluence space
          with runbooks and postmortems. Everything is labelled <code>precedent-demo</code>.
        </p>
        <SeedRunner onDone={(s) => s.heroKey && router.navigate(`/browse/${s.heroKey}`)} />
      </section>
    </div>
  );
}
