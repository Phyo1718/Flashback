import React, { useId, useState } from 'react';
import { router } from '@forge/bridge';
import { call } from '../api.js';
import { fmtDate } from '../format.js';

// Learning loop (M12) on a resolved incident: write (or have Rovo draft) the lessons, review, then save under your
// name. Precedent quotes them on every new change in the area. Works without Rovo: the textarea is the whole flow.

const BULLET = /^\s*(?:[-*•‣–]|\d{1,2}[.)]|\[\s?[x ]?\s?\])\s*/i;
const toItems = (text) => [...new Set(text.split(/\r?\n/).map((l) => l.replace(BULLET, '').replace(/\s+/g, ' ').trim()).filter(Boolean))];

export default function LessonsWriter({ incidentKey, lessons, rovoOn, onAsk, onSaved }) {
  const { existing, resolved, area, page } = lessons;
  const ownLessons = page ? existing.filter((l) => l.pageTitle === page.title).map((l) => l.text) : [];
  const [stage, setStage] = useState('idle'); // idle | edit | confirm
  const [text, setText] = useState(ownLessons.join('\n'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const fieldId = useId();
  const items = toItems(text);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await call('saveLessons', { items });
      setStage('idle');
      onSaved?.(r);
    } catch (e) {
      setError(e.message);
      setStage('edit');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="lessons" aria-labelledby={`${fieldId}-title`}>
      <h3 id={`${fieldId}-title`} className="section-title">Lessons from this incident</h3>
      {existing.length > 0 ? (
        <ul className="quotes lessons-list">
          {existing.map((l) => (
            <li key={l.text}>
              “{l.text}”
              <span className="muted small block">
                {l.approvedBy ? `Approved by ${l.approvedBy.byName} in Precedent · ${fmtDate(l.approvedBy.at)}` : l.pageTitle}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">No lessons written yet. Until there are, the next change in {area ?? 'this area'} only learns that it broke, not what to do differently.</p>
      )}

      {!area ? (
        <p className="muted small">Set a component (area) on this incident so its lessons reach the next change there.</p>
      ) : !resolved ? (
        <p className="muted small">Resolve the incident first, then write what the next change in {area} should do differently.</p>
      ) : stage === 'idle' ? (
        <div className="actions">
          <button className="btn btn-primary" onClick={() => setStage('edit')}>{page ? 'Edit the lessons' : 'Write the lessons'}</button>
          {rovoOn && (
            <button className="btn btn-subtle" onClick={() => onAsk(`Help me write the lessons for ${incidentKey}`)}>Draft with Precedent in Rovo</button>
          )}
          {page?.url && (
            <button className="link small" onClick={() => router.open(page.url)}>Open “{page.title}”</button>
          )}
        </div>
      ) : stage === 'edit' ? (
        <div className="ack-form">
          <label htmlFor={fieldId} className="small">
            One lesson per line: what should the next change in <strong>{area}</strong> do differently? (1 to 6)
          </label>
          <textarea id={fieldId} rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="Alert when the webhook queue is older than 5 minutes" />
          {error && <div className="notice error" role="alert">{error}</div>}
          <div className="actions">
            <button className="btn btn-primary" onClick={() => setStage('confirm')} disabled={!items.length}>Review</button>
            <button className="btn" onClick={() => { setStage('idle'); setError(null); }}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="ack-form" role="group" aria-label="Confirm lessons">
          <p className="small">
            Save {items.length === 1 ? 'this lesson' : `these ${items.length} lessons`} to Confluence under your name? Precedent will quote {items.length === 1 ? 'it' : 'them'} on every new change in <strong>{area}</strong>, and records that you approved {items.length === 1 ? 'it' : 'them'}.
          </p>
          <ol className="lessons-preview">
            {items.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ol>
          <div className="actions">
            <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save lessons'}</button>
            <button className="btn" onClick={() => setStage('edit')} disabled={busy}>Back to editing</button>
          </div>
        </div>
      )}
    </section>
  );
}
