// Demo/system labels Flashback writes on Jira issues and Confluence pages (visible to users, hence branded).
// Pre-rename sites carry the legacy `precedent-*` labels: reset and filters match both so old data still retires.
export const DEMO_LABEL = 'flashback-demo';
export const STALE_LABEL = 'flashback-stale';
export const LESSONS_LABEL = 'flashback-lessons';
export const LEGACY_DEMO_LABEL = 'precedent-demo';
export const LEGACY_STALE_LABEL = 'precedent-stale';
export const LEGACY_LESSONS_LABEL = 'precedent-lessons';

export const DEMO_LABELS = [DEMO_LABEL, LEGACY_DEMO_LABEL];
export const STALE_LABELS = [STALE_LABEL, LEGACY_STALE_LABEL];
export const LESSONS_LABELS = [LESSONS_LABEL, LEGACY_LESSONS_LABEL];

/** JQL: exclude retired demo issues (old and new stale label). */
export const NOT_STALE_JQL = `(labels is EMPTY OR labels not in (${STALE_LABELS.map((l) => `"${l}"`).join(', ')}))`;
