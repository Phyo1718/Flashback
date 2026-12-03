// Stand-in for @forge/bridge in the judge sandbox (aliased in vite.sandbox.config.js). invoke() answers from the
// in-memory world instead of a Forge resolver; router links move between sandbox pages. No network.
import { session, go } from './session.js';

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export async function invoke(name, payload = {}) {
  await pause(180); // a short, honest beat so loading states render like they do in Jira
  const fn = session.resolvers()[name];
  if (!fn) return { ok: false, error: `“${name}” is not available in the sandbox. Install the app to use it.` };
  try {
    // JSON round trip: the UI gets a copy, exactly like a resolver response, and can never mutate the world
    return { ok: true, data: JSON.parse(JSON.stringify(fn({ ...payload, issueKey: session.issueKey }))) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

export const view = {
  theme: { enable: async () => {} },
  getContext: async () => ({ extension: { type: 'jira:issuePanel', issue: { key: session.issueKey } } }),
  refresh: async () => {},
};
export const router = { navigate: (p) => go(p), open: (p) => go(p) };
export const events = { on: async () => ({ unsubscribe() {} }) };
export const rovo = { isEnabled: async () => false, open: async () => {} };
