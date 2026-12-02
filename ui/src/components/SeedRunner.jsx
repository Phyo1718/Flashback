import React, { useEffect, useRef, useState } from 'react';
import { call } from '../api.js';

/** Runs the demo seeder step by step (each step is one resolver call) and shows progress. */
export default function SeedRunner({ onDone }) {
  const [status, setStatus] = useState(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const runningRef = useRef(false);

  useEffect(() => {
    call('seedStatus').then(setStatus).catch((e) => setError(e.message));
  }, []);

  const run = async (restart = false) => {
    if (runningRef.current) return; // a double click must not start a second seeding loop
    runningRef.current = true;
    setConfirming(false);
    setRunning(true);
    setError(null);
    // Show the restart at once: the first step (retiring the old demo) can take a while before it reports back.
    if (restart) setStatus((p) => ({ ...p, state: { ...p?.state, next: 0, done: false, error: null } }));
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
      runningRef.current = false;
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
      {running ? (
        <div className="actions" role="status">
          <button className="btn btn-primary" disabled>Working…</button>
          <span className="muted small">Step {Math.min(next + 1, status.steps.length)} of {status.steps.length}. Keep this page open.</span>
        </div>
      ) : st?.done && confirming ? (
        <div className="actions reset-confirm" role="group" aria-label="Confirm demo reset">
          <span className="small">
            Load a fresh copy? Old demo items stay readable, marked <code>[stale demo]</code>.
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
          <button className="btn btn-primary" onClick={() => run(false)}>
            {st && (next > 0 || st.error) ? 'Resume' : 'Load demo scenario'}
          </button>
        </div>
      )}
    </div>
  );
}
