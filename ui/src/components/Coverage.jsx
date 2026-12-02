import React, { useState } from 'react';
import { router } from '@forge/bridge';
import { call } from '../api.js';

/** Coverage hint: how many open issues per software project resolve to an area (and how). */
export default function Coverage() {
  const [rows, setRows] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const run = async () => {
    setLoading(true);
    setError(null);
    try {
      setRows(await call('areaCoverage'));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="card">
      <h3 className="section-title">Coverage</h3>
      <p className="muted small">
        Changes without an area get no history checks. This samples up to 25 open issues in your 10 most active software projects.
      </p>
      {error && <div className="notice error small">{error}</div>}
      {rows && !rows.length && <p className="small">No software projects found.</p>}
      {rows?.length > 0 && (
        <table className="coverage">
          <thead>
            <tr><th>Project</th><th>Have an area</th><th>How</th><th>Without area</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const pct = r.sampled ? Math.round((r.covered / r.sampled) * 100) : 0;
              const how = ['component', 'label', 'mapping'].filter((k) => r.counts[k]).map((k) => `${r.counts[k]} ${k}`).join(', ');
              return (
                <tr key={r.projectKey}>
                  <td title={r.name}><strong>{r.projectKey}</strong></td>
                  <td>
                    {r.sampled ? (
                      <><span className="cov-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>{r.covered}/{r.sampled}</>
                    ) : (
                      <span className="muted">no open issues</span>
                    )}
                  </td>
                  <td className="muted">{how || '—'}</td>
                  <td>
                    {r.missing.length ? (
                      r.missing.map((k) => (
                        <button key={k} className="chip chip-link" onClick={() => router.open(`/browse/${k}`)}>{k}</button>
                      ))
                    ) : (
                      <span className="muted">—</span>
                    )}
                    {r.counts.none > r.missing.length && <span className="muted small"> +{r.counts.none - r.missing.length}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {rows?.some((r) => r.counts.none) && (
        <p className="small muted">Fix gaps by adding a component, an <code>area:&lt;name&gt;</code> label, or a project mapping above.</p>
      )}
      <div className="actions">
        <button className="btn btn-subtle" onClick={run} disabled={loading}>{loading ? 'Checking…' : rows ? 'Check again' : 'Check coverage'}</button>
      </div>
    </section>
  );
}
