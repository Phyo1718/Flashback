import React, { useEffect, useState } from 'react';
import { router } from '@forge/bridge';
import { call } from '../api.js';
import { fmtDate } from '../format.js';

/** Confluence byline popup: is this runbook stale versus incidents in its area? Same rule as check #4. */
export default function Byline() {
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    call('runbookByline')
      .then((data) => setState({ data }))
      .catch((e) => setState({ error: e.message }));
  }, []);

  if (state.loading) return <div className="pc byline muted small">Checking this runbook…</div>;
  if (state.error) return <div className="pc byline"><div className="notice error small">Couldn't check this page: {state.error}</div></div>;

  const b = state.data;
  if (!b) {
    return (
      <div className="pc byline">
        <p className="small muted">
          Precedent checks runbooks labelled <code>runbook</code> and <code>area-&lt;name&gt;</code> against incidents in that area. This page isn't one of them.
        </p>
      </div>
    );
  }

  const inc = b.lastIncident;
  const open = (key) => router.open(`/browse/${key}`);
  const reviewed = (
    <>
      Last reviewed <strong>{fmtDate(b.lastReviewedAt)}</strong> ({b.age} days ago{b.reviewedFromText ? '' : ', from the page edit date'})
    </>
  );

  return (
    <div className="pc byline">
      <div className={`byline-head ${b.stale ? 'is-stale' : 'is-ok'}`}>
        <span aria-hidden="true">{b.stale ? '⚠' : '✓'}</span>
        {b.stale ? 'Stale runbook' : 'Runbook is current'}
      </div>
      {b.stale && b.beforeIncident ? (
        <p className="small">
          {reviewed}, before the latest <strong>{b.area}</strong> incident. Whoever is on call may follow outdated steps.
        </p>
      ) : b.stale ? (
        <p className="small">{reviewed}. Runbooks older than {b.staleDays} days count as stale.</p>
      ) : (
        <p className="small">{reviewed}, after the latest <strong>{b.area}</strong> incident.</p>
      )}
      {inc && (
        <div className="byline-incident small">
          <span className="muted">Latest incident</span>
          <button className="chip chip-link" onClick={() => open(inc.key)} title={inc.summary}>
            {inc.key} · {inc.summary}
          </button>
          <span className="muted">
            {fmtDate(inc.occurredAt)}
            {inc.synthetic ? ' · demo data' : ''}
          </span>
        </div>
      )}
      {b.stale && (
        <p className="small muted">
          To clear this, review the steps and update the line <code>Last reviewed: YYYY-MM-DD</code>. Changes in {b.area} show this runbook as a finding until then.
        </p>
      )}
    </div>
  );
}
