// The sandbox's one in-memory session: the world, its resolvers and the current page. Shared by the mock bridge
// (what the UI components call) and the shell (what renders around them).
import { createWorld, createResolvers } from './world.js';

let world = createWorld();
let resolvers = createResolvers(world);
let issueKey = 'TIX-61';
const listeners = new Set();

export const session = {
  get issueKey() {
    return issueKey;
  },
  setIssue(key) {
    issueKey = key;
  },
  resolvers: () => resolvers,
  reset() {
    world = createWorld();
    resolvers = createResolvers(world);
    listeners.forEach((fn) => fn());
  },
  onReset(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  has: (key) => world.issues.has(key),
  issue: (key) => world.issues.get(key),
};

/** Turn a Jira path or key into a sandbox route; anything else (Confluence pages, settings) has no sandbox page. */
export function go(path) {
  if (/\/apps\//.test(String(path ?? ''))) return void (window.location.hash = '#/radar'); // the Release Radar project page
  const m = String(path ?? '').match(/\/browse\/([A-Z][A-Z0-9]*-\d+)/) ?? String(path ?? '').match(/^([A-Z][A-Z0-9]*-\d+)$/);
  if (m && session.has(m[1])) window.location.hash = `#/browse/${m[1]}`;
}
