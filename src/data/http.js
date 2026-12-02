import { asUser, asApp, route, assumeTrustedRoute } from '@forge/api';

// Thin wrappers that throw readable errors. All product reads/writes run asUser() so Jira/Confluence
// permissions are enforced for whoever is looking (a judge only sees what they may see).

const path = (r) => r?.value ?? String(r); // Route objects stringify as [object Object]

async function handle(res, what) {
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`${what} failed (${res.status}): ${text.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}

const json = (body) => ({
  headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

// Default is asUser. Contexts without a user (workflow validator) switch to asApp for the invocation.
// Forge runs one invocation per runtime at a time, so a module-level flag is safe.
let mode = 'user';
export const runAsApp = () => (mode = 'app');
export const runAsUser = () => (mode = 'user');
const who = () => (mode === 'app' ? asApp() : asUser());

export const jira = {
  get: async (r) => handle(await who().requestJira(r, { headers: { Accept: 'application/json' } }), `GET ${path(r)}`),
  post: async (r, body) => handle(await who().requestJira(r, { method: 'POST', ...json(body) }), `POST ${path(r)}`),
  put: async (r, body) => handle(await who().requestJira(r, { method: 'PUT', ...json(body) }), `PUT ${path(r)}`),
  del: async (r) => handle(await who().requestJira(r, { method: 'DELETE' }), `DELETE ${path(r)}`),
};

// Always asApp: writes to Precedent's own Jira properties (risk ledger, settings). Callers check access first.
export const jiraApp = {
  get: async (r) => handle(await asApp().requestJira(r, { headers: { Accept: 'application/json' } }), `GET ${path(r)}`),
  put: async (r, body) => handle(await asApp().requestJira(r, { method: 'PUT', ...json(body) }), `PUT ${path(r)}`),
  del: async (r) => handle(await asApp().requestJira(r, { method: 'DELETE' }), `DELETE ${path(r)}`),
};

// Forge throws some errors (e.g. NEEDS_AUTHENTICATION_ERR) before any HTTP response; name the call so logs say which.
const tag = (what) => (e) => {
  e.message = `${what}: ${e.message}`;
  throw e;
};
const send = (r, opts) => who().requestConfluence(r, opts).catch(tag(`${opts?.method ?? 'GET'} ${path(r)}`));

export const confluence = {
  get: async (r) => handle(await send(r, { headers: { Accept: 'application/json' } }), `GET ${path(r)}`),
  post: async (r, body) => handle(await send(r, { method: 'POST', ...json(body) }), `POST ${path(r)}`),
  put: async (r, body) => handle(await send(r, { method: 'PUT', ...json(body) }), `PUT ${path(r)}`),
  del: async (r) => handle(await send(r, { method: 'DELETE' }), `DELETE ${path(r)}`),
};

export { route, assumeTrustedRoute };
