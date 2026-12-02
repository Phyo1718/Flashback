import React, { useEffect, useMemo, useState } from 'react';
import { call } from '../api.js';

const LEVELS = [
  ['must', 'Must fix'],
  ['should', 'Review'],
  ['off', 'Off'],
];
const NUMBERS = [
  ['windowDays', 'Recent incident window', 'days'],
  ['lessonsWindowDays', 'Lessons stay relevant for', 'days'],
  ['staleDays', 'Runbook is stale after', 'days'],
];

const toRows = (mapping = {}) => Object.entries(mapping).map(([project, area]) => ({ project, area }));
const fromRows = (rows) => Object.fromEntries(rows.filter((r) => r.project.trim() && r.area.trim()).map((r) => [r.project.trim().toUpperCase(), r.area.trim()]));

/** Check levels, windows, incident JQL and project → area mapping. Saved together; the server validates. */
export default function SettingsForm({ onSaved }) {
  const [checks, setChecks] = useState(null);
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [rows, setRows] = useState([]);
  const [status, setStatus] = useState(null); // { kind: 'error'|'success', text }
  const [saving, setSaving] = useState(false);

  const load = (s) => {
    setChecks(s.checks);
    setSaved(s.config);
    setDraft(s.config);
    setRows(toRows(s.config.areaMapping));
  };
  useEffect(() => {
    call('getSettings').then(load).catch((e) => setStatus({ kind: 'error', text: e.message }));
  }, []);

  const patch = useMemo(() => {
    if (!draft) return {};
    const p = {};
    // send the whole map: the store replaces `levels` as one value
    if (Object.entries(draft.levels).some(([id, l]) => saved.levels[id] !== l)) p.levels = draft.levels;
    for (const [k] of NUMBERS) if (draft[k] !== saved[k]) p[k] = draft[k];
    if ((draft.incidentJql ?? '') !== (saved.incidentJql ?? '')) p.incidentJql = draft.incidentJql ?? '';
    if (draft.allowMustAcknowledge !== saved.allowMustAcknowledge) p.allowMustAcknowledge = draft.allowMustAcknowledge;
    const mapping = fromRows(rows);
    if (JSON.stringify(mapping) !== JSON.stringify(saved.areaMapping ?? {})) p.areaMapping = mapping;
    return p;
  }, [draft, saved, rows]);
  const dirty = Object.keys(patch).length > 0;

  if (!draft) return status ? <div className="notice error small">{status.text}</div> : <div className="muted small">Loading settings…</div>;

  const set = (k, v) => {
    setStatus(null);
    setDraft((d) => ({ ...d, [k]: v }));
  };
  const setRow = (i, k, v) => {
    setStatus(null);
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  };

  const save = async () => {
    setSaving(true);
    setStatus(null);
    try {
      const s = await call('saveSettings', { settings: patch });
      load(s);
      setStatus({ kind: 'success', text: 'Saved. Panels use the new settings on their next check.' });
      onSaved?.(s.config);
    } catch (e) {
      setStatus({ kind: 'error', text: e.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <section className="card">
        <h3 className="section-title">Checks</h3>
        <p className="muted small">
          <strong>Must fix</strong> blocks the release until fixed. <strong>Review</strong> can be fixed or accepted with a reason. Owner not involved becomes must-fix
          when the area broke before.
        </p>
        <div className="settings-grid">
          {checks.map((c) => (
            <React.Fragment key={c.id}>
              <label id={`lvl-${c.id}`}>{c.name}</label>
              <div className="seg" role="group" aria-labelledby={`lvl-${c.id}`}>
                {LEVELS.map(([v, label]) => (
                  <button key={v} className={`lvl-${v}`} aria-pressed={draft.levels[c.id] === v} onClick={() => set('levels', { ...draft.levels, [c.id]: v })}>
                    {label}
                  </button>
                ))}
              </div>
            </React.Fragment>
          ))}
        </div>
        <div className="fields-row">
          {NUMBERS.map(([k, label, unit]) => (
            <label className="field small" key={k}>
              {label}
              <span>
                <input type="number" min="1" value={draft[k]} onChange={(e) => set(k, e.target.value === '' ? '' : Number(e.target.value))} /> {unit}
              </span>
            </label>
          ))}
        </div>
        <label className="field small">
          Which issues are incidents (JQL, combined with the area)
          <input type="text" placeholder="labels = incident" value={draft.incidentJql ?? ''} maxLength={500} onChange={(e) => set('incidentJql', e.target.value)} />
        </label>
        <label className="check-row">
          <input type="checkbox" checked={!!draft.allowMustAcknowledge} onChange={(e) => set('allowMustAcknowledge', e.target.checked)} />
          Allow accepting must-fix findings with a reason
        </label>
      </section>

      <section className="card">
        <h3 className="section-title">Area mapping</h3>
        <p className="muted small">
          Precedent finds a change's area from its first component, then an <code>area:&lt;name&gt;</code> label. For projects without either, map the whole project to
          one area. The area must match incident components and the <code>area-&lt;name&gt;</code> label on runbooks.
        </p>
        {rows.map((r, i) => (
          <div className="map-row" key={i}>
            <input type="text" aria-label="Project key" placeholder="PAY" value={r.project} maxLength={20} onChange={(e) => setRow(i, 'project', e.target.value)} />
            <input type="text" aria-label="Area" placeholder="checkout-api" value={r.area} maxLength={60} onChange={(e) => setRow(i, 'area', e.target.value)} />
            <button className="btn btn-subtle" aria-label={`Remove mapping ${r.project}`} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
              Remove
            </button>
          </div>
        ))}
        <div className="actions">
          <button className="btn btn-subtle" onClick={() => setRows((rs) => [...rs, { project: '', area: '' }])}>Add mapping</button>
        </div>
      </section>

      <div className="save-bar">
        <button className="btn btn-primary" disabled={!dirty || saving} onClick={save}>{saving ? 'Saving…' : 'Save settings'}</button>
        {dirty && !saving && (
          <button className="btn btn-subtle" onClick={() => load({ checks, config: saved })}>Discard</button>
        )}
        {status && <span className={`notice small ${status.kind}`} role="status">{status.text}</span>}
      </div>
    </>
  );
}
