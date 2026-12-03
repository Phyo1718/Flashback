# Flashback

**Drag back to the day before your last outage, and watch the warning you missed light up.**

Flashback replays a team's own incident history from Jira, JSM and Confluence, proves on that history what it would
have caught, then checks every new change against it: _"What do we already know that says this could break, and who
accepted that risk?"_

Built on Atlassian Forge for Codegeist 2026 (Apps for Software Teams). Runs on Atlassian: no egress, no remote
backend, no external LLM.

**Try it without installing:** [phyo1718.github.io/Flashback](https://phyo1718.github.io/Flashback/). This is the judge
sandbox: the app's real screens and engine run in your browser on the synthetic Stagedoor demo data. Nothing is sent
anywhere.

## Problem

Most outages come from changes to a live system. Reviewers see the code, not the context: this area broke in
July, its runbook is out of date, the owner isn't watching the change. That context already lives in Jira, JSM and
Confluence, but nobody has time to dig for it, and nobody records who accepted the risk.

## What it does

On every Jira issue, Flashback gives a verdict, **Blocked**, **Ship with care** or **Ready**, decided by explicit
rules rather than an opaque score. Every finding links to its evidence.

| Check | Default | Looks at |
|---|---|---|
| Active fire | must | Open incidents in the same area right now |
| Unfinished dependency | must | "Blocked by" links that aren't done |
| Owner not involved | should* | Component lead isn't assignee or watcher |
| Lessons learned | should | Postmortem lessons relevant to this change |
| Area broke before | should | Recent incidents in the area without lessons |
| Stale runbook | should | Runbook "Last reviewed" date too old |
| No rollback plan | should | Description or subtasks lack a rollback |

\* Escalates to must when the area has recent incident history.

The **ripple map** draws the search itself, ring by ring from the change outward: _what broke_ (incidents), _what we
learned_ (each postmortem hangs off its own incident, plus runbooks) and _who_ (the owner, related changes, and a seal
for every accepted risk showing who accepted it and why). Nodes are coloured by what the checks found. You see how deep the search went, not just
its conclusion. The map is the way in: select a node (mouse or keyboard) to see its findings and jump
to them, hover a finding to light up its evidence, and filter by Must fix / Review / Accepted. After release, the panel
switches from "can this ship?" to "what did shipping it do?" and names the incident the change caused.

**Accountability.** Fix buttons act directly: add the owner, turn postmortem lessons into a checklist subtask, create a
runbook review task. Risks that are acceptable get acknowledged with a reason, and **Mark as released** records the
release. Every action lands in a risk ledger. When an incident is later linked to the change that caused it ("is caused
by"), the incident shows the whole story: _checked on 2 Dec, Maya accepted "runbook out of date": "walked through it",
released with verdict Ready_. An optional workflow validator blocks the shipping transition while a must-fix is open,
and fails open if Flashback itself errors.

**The Flashback timeline** opens the Release Radar: the project's history as a seismograph, with releases as ticks
coloured by the verdict they had when they shipped, incidents as quakes, and arcs from each incident to the release that
caused it. Drag the handle (or press ▶ Play, or use ←/→) back to any day and the blast map rebuilds with only what the
team knew that day: before "Same seat sold to two fans", the release that caused it was already flagged, quoting the
earlier postmortem ("Any change to seat availability must be load-tested at on-sale traffic"). A running counter shows
how many incidents Flashback would have warned about so far.

**Release Radar** (project page, next to Board and List) has five tabs: the **Flashback** timeline, the **Learning
loop**, every open change sorted by risk, the project's ledger, and **Accuracy**. The **Learning loop** is an incident
family tree: for each incident, the change that caused it, the lesson the team wrote, and the later changes that lesson
flagged (shipped or still open); when a flagged change later caused an incident itself, an arc carries the chain into
that incident's row. On demo data it shows 4 full loops, ending at the open hero change TIX-40. **Accuracy** adds a
**what-if** panel: move the "recent incident" window (30 to 365 days) or switch checks off, and recall and precision
recompute in the browser from the checks each change fired as of its release day (no fetch). The ledger opens with **risk receipts**: every accepted risk as a receipt (who, why,
when) stamped with how it turned out: _Bit back_ (the change caused an incident within 30 days), _Incident nearby_
(same area, not linked), _Held up_, or _Watching_. Only risks accepted before release get an outcome.
**Replay** Replay re-runs the checks on the changes that
caused past incidents, using only the data that existed before each release, and shows which incidents would have been
flagged, with the quoted lessons, or an honest reason for a miss. Only checks based on what the team already knew
count, not generic hygiene. Above it, a **scorecard** covers the last 25 shipped changes: a confusion matrix (flagged at
ship × caused an incident) with drill-down, recall, precision, which checks earned their keep and which only added
noise, and what happened after each accepted risk (incidents in the same area within 30 days of release, marked as
cause only when linked). The incident panel shows the same join from the other side. Rovo and MCP get the same numbers
via `evaluate-project`.

**Rovo agent and MCP tools.** The same four actions power a Rovo agent ("Flashback" in Rovo chat) and an MCP server
for external AI clients such as Claude Code: `check-change`, `explain-finding`, `replay-incident` and
`acknowledge-finding`. They all call the same engine, so the panel, Rovo and Claude Code give the same verdict. The AI
only explains: it cannot add, drop or soften findings, and accepting a risk needs the user's own reason and is recorded
under their name ("via AI assistant"). Tools run as the user; if an external client's call can't (a known Preview
consent gap), Flashback falls back to app access only after Jira confirms the caller may browse that issue.

Connect Claude Code: an admin enables "Expose tools to MCP-compatible apps" for the app in Atlassian Administration →
Connected apps, then `claude mcp add --transport http precedent https://mcp.atlassian.com/forge/<appId>` and `/mcp`.

## Architecture

```
src/engine/     pure rule engine — checkChange(ctx) → verdict + findings (no Forge imports, unit-tested)
src/data/       gathers context over Jira / JSM / Confluence REST (asUser: viewers only see what they may see)
src/seed/       step-wise demo seeder (each step fits the 25 s resolver limit, resumable via KVS)
ui/             Custom UI (React + Vite): issue panel, blast map, admin page
ui/sandbox/     judge sandbox: the same UI with @forge/bridge swapped for an in-memory world built from the seed
                scenario; resolvers answer from it with the same engine (src/engine/replayModel.js is shared with
                the Forge Radar resolver)
```

One engine serves every surface. Rules decide; the UI explains.

## Run it

Prerequisites: Node 24, [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/), and an
Atlassian Cloud site with Jira, JSM and Confluence where you are an admin.

```bash
npm install && npm --prefix ui install
npm test                      # engine unit tests (node:test)
npm run build                 # build the Custom UI
forge register                # first time only: creates your own app id
forge deploy -e development
forge install                 # pick your site; repeat for Jira and Confluence
```

Sandbox only (no Atlassian site needed): `npm --prefix ui run sandbox` (dev server) or `npm --prefix ui run
build:sandbox` (static files in `ui/sandbox-dist`). `.github/workflows/sandbox.yml` publishes it to GitHub Pages on
every push to `main`.

Then open **Jira settings → Apps → Flashback → Load demo scenario**. It creates Stagedoor, a fictional concert-ticketing team: a
ticketing project (TIX), an incidents project with past incidents linked to their causing changes, and a Confluence space with
runbooks and postmortems. Every demo item is labelled `flashback-demo` and marked as synthetic data.

**Reset demo** (same page) runs the story again from Blocked. Old demo issues and pages are retired, not deleted:
they get a `[stale demo]` prefix and a `flashback-stale` label, so no check finds them (sites seeded before the rename keep `precedent-*` labels; reset handles both). Their accepted risks and
ledger entries are cleared, and the Confluence space is reused. Tip for a clean board: filter `labels != flashback-stale`.

## Results (demo site)

- The seeded hero change, _"Shorten seat hold from 10 to 3 minutes before Friday's stadium on-sale"_, is **Blocked**:
  the last change to seat holds sold the same seat to two fans, and Flashback quotes that postmortem's lesson.
  The search covers the incidents, pages and owner of `booking`.
- **Same verdict in three places** for the hero change: issue panel, Rovo chat, and Claude Code via MCP.
- **Replay: 4 of 5** incident-causing changes would have been flagged. The miss is the first incident in
  `booking` (the on-sale queue crash): there was nothing earlier to learn from.
- **Scorecard on demo data:** recall 4/5 (80%), precision 4/10 (40%) over 17 shipped changes; two seeded acceptances
  show their outcome (one followed by the incident it caused a day later, one by an unrelated incident in the same area).
- Full loop verified on the demo site: Blocked → fix → fix → acknowledge → Ready → released, and the follow-up
  incident shows the recorded history.
- 117 tests (`npm test`): verdict rules, every check, acknowledgement, as-of reconstruction, lessons parsing, replay, incident
  backlink, release gate, map ↔ finding links, post-release wording, reset scope, Radar ordering and ledger scope, AI tool output.

## Data and privacy

All reads and writes run as the current user, so Jira and Confluence permissions apply. App state lives in Forge
storage on Atlassian. The seeder only ever assigns the person running it as owner; it never mentions other real
users.
