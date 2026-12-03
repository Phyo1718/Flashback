# Flashback

**Drag back to the day before your last outage, and watch the warning you missed light up.**

Flashback is a pre-release check that lives inside Jira. Before a change ships, it answers one question:

> _"What do we already know that says this could break, and who accepted that risk?"_

It reads what your team already wrote (past incidents in Jira Service Management, postmortems and runbooks in
Confluence, owners and links in Jira) and turns it into one verdict on every change: 🔴 **Blocked**, 🟡 **Ship with
care** or 🟢 **Ready**. Explicit rules decide the verdict, and every finding links to its evidence. Before you have
to trust it, it **replays your own incident history** and shows what it would have caught.

Built on Atlassian Forge for **Codegeist 2026 (Apps for Software Teams)**. Runs on Atlassian: no egress, no remote
backend, no external LLM.

| | |
|---|---|
| 🕹️ **Try it without installing** | [te-tee.github.io/Flashback](https://te-tee.github.io/Flashback/): the real screens and engine run in your browser on synthetic demo data. Nothing is sent anywhere. |
| 📖 **User manual** | [docs/USER_MANUAL.md](docs/USER_MANUAL.md): what the product is, how it works (with diagrams), and step-by-step guides for every screen. |
| 🎬 **Demo video** | _link added at submission_ |

---

## The problem

Most outages come from **changes** to a live system. The warning signs are usually already written down:

- _"This area broke 40 days ago."_
- _"After that outage we wrote: re-check the seat hold is still unpaid before putting the seat back on sale."_
- _"The runbook for this service hasn't been reviewed in five months."_
- _"The person who owns this service isn't watching the change."_

Reviewers see the code, not this context. It is scattered across Jira, JSM and Confluence, and nobody has time to dig
for it before pressing release. When a risk gets waved through, nobody records who decided it was acceptable.

## What Flashback does

```mermaid
flowchart LR
  A["Your history<br/>incidents · postmortems<br/>runbooks · owners"] --> B["Flashback engine<br/>7 explicit rules"]
  B --> C["Verdict on every change<br/>🔴 Blocked · 🟡 Care · 🟢 Ready"]
  C --> D["One-click fixes<br/>or accept with a reason"]
  D --> E["Signed risk ledger<br/>who · what · why"]
  E -->|"incident happens anyway"| F["Write the lessons once"]
  F -->|"next change in that area quotes them"| A
```

### 1. Proves itself first: the Flashback timeline
**Release Radar → Flashback** shows your project's history as a seismograph: releases as ticks, incidents as quakes,
arcs from each incident to the release that caused it. Drag the handle back to any day (or press ▶ Play, or use
←/→). The blast map rebuilds with **only what the team knew that day**. On the demo data, the release behind
_"Same seat sold to two fans"_ was already flagged a week before it shipped, quoting an earlier postmortem.

**Accuracy** puts a number on it: **4 of 5** past incidents would have been flagged (recall 80%, precision 40%), the
one miss with its honest reason, and which checks earn their keep. A **what-if** panel lets you change the rules and
watch recall and precision recompute instantly.

### 2. Checks every change: the issue panel
On every Jira issue, Flashback runs seven checks and decides one verdict:

| Check | Default | Fires when |
|---|---|---|
| Active fire | must | An incident in the same area is open right now |
| Unfinished dependency | must | A "blocked by" issue isn't done |
| Owner not involved | should* | The area's owner is neither assignee nor watcher |
| Lessons learned | should | A past incident in this area has postmortem lessons that apply |
| Area broke before | should | A serious incident hit this area recently and nobody wrote lessons |
| Stale runbook | should | The area's runbook is older than 180 days, or older than its last incident |
| No rollback plan | should | Neither the description nor the subtasks mention a rollback |

\* Becomes **must** when the area also has incident history.
**Any open must-fix → Blocked. Any open should → Ship with care. Nothing open → Ready.**

The **ripple map** draws the search itself, ring by ring from the change outward: _what broke_ (incidents), _what we
learned_ (postmortems, runbooks) and _who_ (owner, related changes, and a seal for each accepted risk). Press play for
a guided tour of every risk, or click any node to jump to its finding.

### 3. Makes risk accountable
- **One-click fixes:** add the owner as reviewer, turn postmortem lessons into a checklist subtask, link the
  incidents, create a runbook-review task.
- **Accept with a reason:** review-level risks can be accepted, under your name, with a written reason. Must-fix
  risks can't be signed away.
- **Release gate:** an optional workflow validator refuses the shipping transition while a must-fix is open. It
  fails open if Flashback itself errors.
- **Tamper-evident ledger:** every fix, acceptance and release is HMAC-signed with a key only the app holds and
  chained to the previous entry. If someone edits an acceptance behind Flashback's back, the chain breaks and the
  forged entry stops counting.
- **Risk receipts:** months later, each accepted risk shows how it turned out: _Bit back_, _Incident nearby_,
  _Held up_ or _Watching_.

### 4. Learns from every incident
When an incident is linked to the change that caused it, the incident shows the full story: what was checked, who
accepted what, and the verdict it shipped with. **Write the lessons** (draft them with Rovo, approve them yourself),
and the next change in that area is checked against them. **Release Radar → Learning loop** draws the whole chain:
change → incident → lesson → next change flagged.

### 5. Same answer everywhere: Rovo and MCP
Seven actions (`check-change`, `explain-finding`, `replay-incident`, `acknowledge-finding`, `draft-lessons`,
`save-lessons`, `evaluate-project`) power both a **Rovo agent** and an **MCP server** for clients like Claude Code. They
all call the same engine, so the panel, Rovo and Claude Code give the same verdict. **Rules decide, AI explains:** the
AI can't add, drop or soften a finding, and accepting a risk needs the user's own reason.

Connect Claude Code: an admin enables "Expose tools to MCP-compatible apps" for the app in Atlassian Administration →
Connected apps, then run `claude mcp add --transport http flashback https://mcp.atlassian.com/forge/<appId>` and `/mcp`.

**Also included:** a Confluence byline on runbooks ("out of date since the last incident"), an admin page for check
levels, time windows and area mapping, and a one-click demo seeder.

## How it's built

```mermaid
flowchart LR
  subgraph Atlassian["Atlassian Cloud: everything runs here"]
    UI["Custom UI (React)<br/>issue panel · Release Radar<br/>admin · Confluence byline"]
    AI["Rovo agent<br/>MCP server"]
    VAL["Workflow validator"]
    R["Forge functions<br/>(resolvers)"]
    E["Pure rule engine<br/>checkChange()"]
    D["Data layer<br/>Jira · JSM · Confluence REST<br/>as the user"]
    S[("Signed state in Jira properties<br/>KVS: seed + replay cache")]
  end
  UI --> R
  AI --> R
  VAL --> R
  R --> D
  R --> E
  R <--> S
```

```
src/engine/     pure rule engine: checks, verdict, as-of replay, scorecard, timeline, ledger integrity (no Forge imports)
src/data/       gathers context over Jira / JSM / Confluence REST, as the user (viewers only see what they may see)
src/            resolvers (index.js), orchestration (service.js), Rovo/MCP tools (rovo.js), Radar, lessons, storage
src/seed/       step-wise demo seeder: each step fits the 25 s function limit and resumes from KVS
ui/             Custom UI (React + Vite): panel, ripple map, Release Radar, admin, byline
ui/sandbox/     judge sandbox: the same UI with @forge/bridge swapped for an in-memory world from the seed scenario
```

Key decisions (details in the [user manual](docs/USER_MANUAL.md#7-design-decisions)):
- **One engine, every surface.** Panel, validator, Radar, Rovo, MCP, replay and sandbox all call `checkChange`.
- **Rules decide, AI explains.** Verdicts are testable and every finding has evidence; Rovo only explains.
- **As-of replay.** History is rebuilt with only the data that existed on each day, so the accuracy claim is honest.
- **State lives in Jira, signed.** Both installations (Jira and Confluence) read the same record; edits outside the
  app are detected.

## Run it

Prerequisites: Node 24, [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/), and an
Atlassian Cloud site with Jira, JSM and Confluence where you are an admin.

```bash
npm install && npm --prefix ui install
npm test                      # 123 engine and UI-logic tests (node:test)
npm run build                 # build the Custom UI
forge register                # first time only: creates your own app id
forge deploy -e development
forge install                 # pick your site; repeat for Jira and Confluence
forge variables set --encrypt PRECEDENT_LEDGER_KEY <32+ random characters>   # turns on ledger signing
```

Then open **Jira settings → Apps → Flashback → Load demo scenario**. It creates Stagedoor, a fictional
concert-ticketing team: a ticketing project (TIX), an incidents project with past incidents linked to their causing
changes, and a Confluence space with runbooks and postmortems. Every demo item is labelled `flashback-demo` and
marked as synthetic data. **Reset demo** (same page) replays the story from Blocked; old demo items are retired, not
deleted. The [user manual](docs/USER_MANUAL.md#3-getting-started) walks through it.

Sandbox only (no Atlassian site needed): `npm --prefix ui run sandbox` (dev server) or `npm --prefix ui run
build:sandbox` (static files in `ui/sandbox-dist`). `.github/workflows/sandbox.yml` publishes it to GitHub Pages on
every push to `main`.

## Results (demo data)

| What | Result |
|---|---|
| Hero change _"Shorten seat hold from 10 to 3 minutes before Friday's stadium on-sale"_ | **Blocked** (1 must fix, 4 to review), quoting the lesson from the double-sold-seats postmortem |
| Same verdict in three places | Issue panel, Rovo chat and Claude Code via MCP |
| Replay of the last 5 incidents | **4 of 5** would have been flagged. The miss was the first incident ever in `booking`: nothing earlier to learn from |
| Scorecard over 17 shipped changes | Recall 4/5 (80%), precision 4/10 (40%) |
| Learning loop | 4 full loops: change → incident → lesson → later change flagged |
| Accepted-risk outcomes | One "Bit back" (incident 4 days later), one "Incident nearby" (same area, not caused) |
| Full flow on the demo site | Blocked → fix → fix → accept → Ready → released, and the follow-up incident shows the recorded history |
| Tests | 123 (`npm test`): every check, verdict rules, as-of reconstruction, replay, scorecard, what-if, ledger integrity, receipts, sandbox parity |

## Data and privacy

- All reads run as the current user, so Jira and Confluence permissions apply.
- App state lives on Atlassian: signed issue and app properties in Jira, plus Forge storage. Nothing leaves the site.
- The demo seeder only assigns the person running it as owner and never mentions other real users. All demo data is
  synthetic and labelled.
