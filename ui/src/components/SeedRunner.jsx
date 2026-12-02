import React, { useEffect, useState } from 'react';
import { call } from '../api.js';

/** Runs the demo seeder step by step (each step is one resolver call) and shows progress. */
export default function SeedRunner({ onDone }) {
  const [status, setStatus] = useState(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    call('seedStatus').then(setStatus).catch((e) => setError(e.message));
  }, []);

  const run = async (restart = false) => {
    setConfirming(false);
    setRunning(true);
    setError(null);
    try {
      let s = await call('seedNext', { restart });
      setStatus(s);
      while (!s.state?.done && !s.state?.error) {
        s = await call('seedNext');
        setStatus(s);
      }
      if (s.state?.error) setError(s.state.error);
      else onDone?.(s.state);
    } catch (e) {
      setError(e.message);
    } finally {
      setRunning(false);
    }
  };

  if (!status) return error ? <div className="notice error">Couldn't read demo status: {error}</div> : <div className="muted small">Checking demo status…</div>;
  const st = status.state;
  const next = st?.next ?? 0;

  return (
    <div className="seed">
      <ol className="seed-steps">
        {status.steps.map((step, i) => (
          <li key={step.id} className={st?.done || i < next ? 'done' : running && i === next ? 'active' : ''}>
            <span className="seed-mark" aria-hidden="true">{st?.done || i < next ? '✓' : running && i === next ? '…' : ''}</span>
            {step.label}
          </li>
        ))}
      </ol>
      {error && <div className="notice error">{error}</div>}
      {st?.done && confirming ? (
        <div className="actions reset-confirm" role="group" aria-label="Confirm demo reset">
          <span className="small">
            Retire the current demo issues and pages and load a fresh copy? Old items stay readable, marked <code>[stale demo]</code>. Accepted risks on them are cleared.
          </span>
          <button className="btn btn-primary" onClick={() => run(true)}>Reset demo</button>
          <button className="btn" onClick={() => setConfirming(false)}>Cancel</button>
        </div>
      ) : st?.done ? (
        <div className="actions">
          <span className="small">Demo loaded. Start with <strong>{st.heroKey}</strong>.</span>
          <button className="btn btn-primary" onClick={() => onDone?.(st)}>Open {st.heroKey}</button>
          <button className="btn" onClick={() => setConfirming(true)}>Reset demo…</button>
        </div>
      ) : (
        <div className="actions">
          <button className="btn btn-primary" onClick={() => run(false)} disabled={running}>
            {running ? 'Working…' : st && (next > 0 || st.error) ? 'Resume' : 'Load demo scenario'}
          </button>
        </div>
      )}
    </div>
  );
}
