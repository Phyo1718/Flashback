import React, { forwardRef, useState } from 'react';
import { router } from '@forge/bridge';
import { fmtDate } from '../format.js';

const LEVEL = { must: 'Must fix', should: 'Review' };

function Evidence({ e }) {
  const open = () => {
    if (e.type === 'incident' || e.type === 'issue') router.open(`/browse/${e.key}`);
    else if (e.url) router.open(e.url);
  };
  const clickable = e.type === 'incident' || e.type === 'issue' || e.url;
  return clickable ? (
    <button className="chip chip-link" onClick={open} title={e.label}>
      {e.type === 'page' ? e.label : e.key}
    </button>
  ) : (
    <span className="chip">{e.label}</span>
  );
}

const FindingCard = forwardRef(function FindingCard({ finding: f, mark = '', onHover, busy, locked = busy, onFix, onAck }, ref) {
  const [acking, setAcking] = useState(false);
  const [reason, setReason] = useState('');

  return (
    <article
      ref={ref}
      className={`finding finding-${f.level} ${mark}`}
      onMouseEnter={() => onHover?.(f)}
      onMouseLeave={() => onHover?.(null)}
      onFocus={() => onHover?.(f)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && onHover?.(null)}
    >
      <div className="finding-top">
        <span className={`level level-${f.level}`}>{LEVEL[f.level]}</span>
        <h4 className="finding-title">{f.title}</h4>
      </div>
      <p className="finding-detail">{f.detail}</p>
      {f.quotes && (
        <ul className="quotes">
          {f.quotes.map((q) => (
            <li key={q}>“{q}”</li>
          ))}
        </ul>
      )}
      {f.approvedBy && <p className="muted small approved-by">Approved by {f.approvedBy.byName} in Flashback · {fmtDate(f.approvedBy.at)}</p>}
      {f.ackIgnored && <p className="small integrity-note" role="note">⚠ {f.ackIgnored.note}</p>}
      {f.escalatedBy && <p className="muted small">Raised to must-fix because this area has recent incident history.</p>}
      {f.evidence?.length > 0 && (
        <div className="evidence">
          {f.evidence.map((e) => (
            <Evidence key={`${e.type}-${e.key}`} e={e} />
          ))}
        </div>
      )}

      {acking ? (
        <form
          className="ack-form"
          onSubmit={(ev) => {
            ev.preventDefault();
            onAck(f, reason);
          }}
        >
          <label className="small" htmlFor={`r-${f.id}`}>Why is this risk acceptable? Your name and reason go into the risk ledger.</label>
          <textarea id={`r-${f.id}`} aria-describedby={`rh-${f.id}`} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} autoFocus placeholder="e.g. Seat locks are already checked by order id since TIX-12" />
          <span id={`rh-${f.id}`} className="muted small">{reason.trim().length < 5 ? 'At least 5 characters, in your own words.' : 'Recorded with your name; it cannot be edited later.'}</span>
          <div className="actions">
            <button className="btn btn-primary" type="submit" disabled={locked || reason.trim().length < 5}>{busy ? 'Saving…' : 'Accept risk'}</button>
            <button className="btn btn-subtle" type="button" onClick={() => setAcking(false)}>Cancel</button>
          </div>
        </form>
      ) : (
        <div className="actions">
          {f.fix && (
            <button className="btn btn-primary" onClick={() => onFix(f)} disabled={locked}>
              {busy ? 'Working…' : f.fix.label}
            </button>
          )}
          {f.canAcknowledge && (
            <button className="btn btn-subtle" onClick={() => setAcking(true)} disabled={locked}>
              Accept risk…
            </button>
          )}
          {!f.fix && !f.canAcknowledge && <span className="muted small">Resolve the linked item to clear this.</span>}
        </div>
      )}
    </article>
  );
});

export default FindingCard;
