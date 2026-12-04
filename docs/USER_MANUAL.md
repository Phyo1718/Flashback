# Flashback user manual

Everything you need to understand and use Flashback: what it is, how it works, and step-by-step guides for every
screen. Diagrams are Mermaid and render on GitHub.

**Contents**
1. [What is Flashback?](#1-what-is-flashback)
2. [How it works](#2-how-it-works)
3. [Getting started](#3-getting-started)
4. [Step-by-step guides](#4-step-by-step-guides)
5. [Reference](#5-reference)
6. [FAQ and troubleshooting](#6-faq-and-troubleshooting)
7. [Design decisions](#7-design-decisions)

---

## 1. What is Flashback?

### In one sentence
Flashback is an app inside Jira that checks every change before it ships against everything your team already
learned the hard way, and records who accepted which risk.

> _"What do we already know that says this could break, and who accepted that risk?"_

### The idea in 30 seconds
Most outages are caused by changes: new code, new config, a new setting. The knowledge that would have prevented
them usually already exists: an incident in the same area, a lesson in a postmortem, a runbook nobody updated, an
owner who wasn't told. That knowledge is spread across Jira, Jira Service Management (JSM) and Confluence, and
nobody has time to search it before every release.

Flashback does that search for you on every change and gives one clear answer:

| Verdict | Meaning | What happens |
|---|---|---|
| 🔴 **Blocked** | At least one **must-fix** problem is open | Fix it first. The release button and the optional workflow gate refuse to ship. |
| 🟡 **Ship with care** | Only **review-level** risks are open | Fix them, or accept each one with a written reason under your name. |
| 🟢 **Ready** | Nothing your team knows says this is risky | Ship it. Flashback stays quiet. |

### Why "Flashback"?
Before Flashback asks you to trust it, it **flashes back** through your own history. It rebuilds each past release
with only what the team knew on that day and shows whether it would have warned you before each incident. On the demo
data it would have flagged 4 of the last 5 incidents, and it tells you honestly why it missed the fifth.

### Who it's for

| Person | Question they have | Where Flashback answers it |
|---|---|---|
| Developer | "What am I missing before I ship this?" | Issue panel: verdict, evidence, one-click fixes |
| Release / engineering manager | "What's risky right now, and who accepted what?" | Release Radar: changes by risk, ledger, receipts |
| On-call / SRE | "Did we learn anything from the last incident?" | Incident panel: what was checked; write the lessons |
| Head of engineering | "Does this actually prevent outages?" | Release Radar: Flashback timeline and Accuracy |
| Anyone using AI | "Is this change safe?" | Rovo chat, or Claude Code via MCP: same verdict |

### What Flashback is, and what it isn't

| Flashback **is** | Flashback **isn't** |
|---|---|
| Explicit rules you can read, test and tune | A black-box AI risk score |
| Built on what **your team** wrote | Generic best-practice nagging |
| Evidence-first: every finding links to the real incident, page or person | A guess you have to trust |
| A record of decisions: who accepted which risk, and why | A tool that blocks people without explanation |
| Fully on Atlassian: no data leaves your site | An external service with your data |

### Where it lives

```mermaid
flowchart TB
  subgraph Jira
    P["Issue panel<br/>on every work item"]
    RR["Release Radar<br/>project page, next to Board"]
    AD["Admin page<br/>Jira settings → Apps → Flashback"]
    V["Workflow validator<br/>optional release gate"]
  end
  subgraph Confluence
    B["Byline on runbooks<br/>'out of date since last incident'"]
  end
  subgraph AI["AI assistants"]
    RO["Rovo agent 'Flashback'"]
    MCP["MCP server<br/>Claude Code and other clients"]
  end
  P & RR & AD & V & B & RO & MCP --> ENG(("One engine<br/>checkChange"))
```

---

## 2. How it works

### 2.1 The big picture
Flashback works in a loop. Every incident makes the next release safer.

```mermaid
flowchart LR
  H["1 · History<br/>incidents, postmortems,<br/>runbooks, owners"] --> C["2 · Check<br/>7 rules on every change"]
  C --> V["3 · Verdict<br/>Blocked / Care / Ready"]
  V --> A["4 · Act<br/>fix, or accept with a reason"]
  A --> L["5 · Record<br/>signed risk ledger"]
  L --> S["6 · Ship"]
  S -->|"something breaks anyway"| I["7 · Incident<br/>shows what was known"]
  I --> W["8 · Write lessons<br/>human-approved"]
  W --> H
```

### 2.2 What happens when you open an issue

```mermaid
sequenceDiagram
  participant You
  participant Panel as Flashback panel (browser)
  participant Fn as Forge function (Atlassian)
  participant Data as Jira · JSM · Confluence
  participant Eng as Rule engine
  You->>Panel: open a change
  Panel->>Fn: getCheck(issue)
  Fn->>Data: as YOU: issue, area, owner, incidents,<br/>postmortems, runbooks, links, subtasks
  Data-->>Fn: context
  Fn->>Fn: read accepted risks + ledger, verify signatures
  Fn->>Eng: checkChange(context, accepted risks)
  Eng-->>Fn: verdict + findings + evidence
  Fn-->>Panel: result
  Panel->>You: verdict, ripple map, findings, fix buttons
```

1. **Find the area.** The part of the system the change touches, from the issue's component, an `area:<name>` label,
   or an admin mapping. Example: `booking`.
2. **Gather the context** in that area, **as you**, so you only see what you're allowed to see: past incidents,
   postmortem lessons, runbooks with their "Last reviewed" date, the area owner, dependencies, subtasks.
3. **Run the 7 checks.** Each is a small pure rule that returns a finding or nothing.
4. **Decide the verdict** with one fixed rule (below).
5. **Show it**, with every finding linked to its evidence.

### 2.3 How the verdict is decided

```mermaid
flowchart TD
  A[Open a work item] --> B{Is it an incident?}
  B -- yes --> H["Show the story of the change that caused it:<br/>checked → fixed → accepted → released"]
  B -- no --> C{Does it have an area?}
  C -- no --> N["'Not mapped to an area yet'<br/>+ how to fix"]
  C -- yes --> D[Gather context, run 7 checks]
  D --> E{Any open must-fix?}
  E -- yes --> BL[🔴 Blocked]
  E -- no --> F{Any open review item?}
  F -- yes --> CA[🟡 Ship with care]
  F -- no --> RE[🟢 Ready]
```

- **Open** means not fixed and not accepted. A fixed finding simply stops firing.
- **Escalation:** "Owner not involved" is normally a review item. It becomes **must-fix** when the area also has
  incident history ("Area broke before" or "Lessons learned" fired). A risky area needs its owner.
- **Must-fix items can't be accepted** by default. They need action, not a signature.

### 2.4 The seven checks

| # | Check | Fires when | Level | One-click fix |
|---|---|---|---|---|
| 1 | **Active fire** | An incident in this area is open right now | must | None on purpose: resolve the incident |
| 2 | **Unfinished dependency** | A "blocked by" issue isn't done | must | Ping its assignee |
| 3 | **Owner not involved** | The area owner is neither assignee nor watcher | should → must* | Add owner as reviewer |
| 4 | **Lessons learned** | A past incident in this area has postmortem lessons that are recent (≤ 90 days) or match the change's words (≤ 365 days) | should | Turn lessons into a checklist subtask |
| 5 | **Area broke before** | A serious incident hit this area in the last 90 days and has no written lessons | should | Link the incidents to the change |
| 6 | **Stale runbook** | The area's runbook is older than 180 days, or older than the latest incident | should | Create a runbook-review task |
| 7 | **No rollback plan** | Neither description nor subtasks mention rollback or revert | should | Add a "Verify rollback" subtask |

\* when check 4 or 5 also fired. All levels and time windows can be changed on the admin page.

### 2.5 Flashback replay: proving it on your history
To claim "Flashback would have caught it", the replay must not cheat with hindsight. For every past release it
rebuilds the world **as of that day**: incidents that hadn't happened yet, pages written later and links added later
are all removed. Then it runs the same checks.

```mermaid
timeline
  title The demo story in booking, replayed as of each release
  206 days ago : "Shrink waiting-room pool" ships
               : no earlier incident → no warning (the honest miss)
  200 days ago : INCIDENT "On-sale queue crashed"
  125 days ago : "Upgrade seat-map SDK" ships
               : warned, booking broke before
  120 days ago : INCIDENT "Seat map showed sold seats as free"
               : lesson written, load-test seat changes
  47 days ago  : "Release expired seat holds" ships
               : warned, quotes the seat-map lesson
  40 days ago  : INCIDENT "Same seat sold to two fans"
               : lesson written, re-check the hold is unpaid
  today        : "Shorten seat hold to 3 minutes" is open
               : 🔴 Blocked, quotes both lessons
```

Only checks based on what the team already knew count as a "catch" (lessons, area broke before, active fire,
stale runbook), not generic hygiene like a missing rollback plan.

### 2.6 The accuracy scorecard
Each shipped change is one data point. **Flagged** = it shipped as Blocked or Ship with care. **Caused an incident**
= an incident names it as the cause.

| | Caused an incident | No incident |
|---|---|---|
| **Flagged at ship** | ✅ caught (4) | ⚠ false alarm (6) |
| **Ready at ship** | ❌ missed (1) | ✅ quiet (6) |

- **Recall** = caught ÷ all incidents = 4/5 = **80%**: how many incidents it would have warned about.
- **Precision** = caught ÷ all flags = 4/10 = **40%**: how often a flag was followed by an incident in that change.
  A flag that didn't end in an incident isn't necessarily wrong; the team may simply have been lucky.

The scorecard uses the **recorded** verdict when Flashback was there at release time (from a signed ledger entry),
and the **as-of reconstruction** otherwise (marked with *). The **what-if** panel recomputes these numbers in your
browser when you change the incident window or switch checks off, without a new search.

### 2.7 The risk ledger and tamper evidence
Every fix, accepted risk and release is written to a ledger on the issue. Anyone with edit rights could change Jira
issue properties directly through the API, so Flashback signs what it writes:

```mermaid
flowchart LR
  K["🔑 Ledger key<br/>encrypted Forge variable<br/>only the app can read it"] -.-> S1 & S2 & S3
  S1["Entry 1 · check<br/>sig₁ = HMAC(entry₁)"] --> S2["Entry 2 · accept risk<br/>sig₂ = HMAC(sig₁ + entry₂)"]
  S2 --> S3["Entry 3 · release<br/>sig₃ = HMAC(sig₂ + entry₃)"]
  S3 --> SEAL["Seal<br/>count + last sig"]
```

- Each entry's signature includes the previous signature, so the entries form a **chain**.
- Edit an entry outside Flashback → its signature no longer matches → it and everything after it are marked
  **"Changed outside Flashback: ignored by the verdict"**.
- A forged acceptance never makes a verdict looser. Deleting the whole record only makes it stricter.

### 2.8 The learning loop

```mermaid
flowchart LR
  C1["Change<br/>'Release expired seat holds'"] -->|caused| I1["Incident<br/>'Same seat sold to two fans'"]
  I1 -->|"team writes"| L1["Lesson<br/>'re-check the hold is unpaid<br/>before the seat goes back on sale'"]
  L1 -->|"quoted on"| C2["Open change<br/>'Shorten seat hold to 3 minutes'<br/>🔴 Blocked"]
```

Lessons are saved to a companion Confluence page (not into the old postmortem), so their creation date is when they
were learned, and the replay never uses a lesson before it existed. AI may **draft** lessons; a person **approves**
them; the rules **use** them.

### 2.9 Architecture

```mermaid
flowchart TB
  subgraph Site["Your Atlassian Cloud site: nothing leaves it"]
    subgraph Front["Custom UI (React, in a sandboxed iframe)"]
      P[Issue panel] --- RR[Release Radar] --- AD[Admin] --- BY[Byline]
    end
    RO[Rovo agent]
    MC[MCP server]
    VA[Workflow validator]
    subgraph Back["Forge functions (Node 24)"]
      RES["Resolvers<br/>index.js · service.js"]
      DATA["Data layer<br/>REST as the user"]
      ENG["Pure engine<br/>checks · verdict · replay ·<br/>scorecard · integrity"]
    end
    ST[("Jira issue + app properties<br/>signed acks, ledger, settings")]
    KVS[("Forge KVS<br/>seed progress, replay cache")]
    APIS[(Jira · JSM · Confluence)]
  end
  Front -->|"invoke()"| RES
  RO & MC & VA --> RES
  RES --> DATA --> APIS
  RES --> ENG
  RES <--> ST
  RES <--> KVS
```

- **One engine.** Every surface calls the same `checkChange`, so the panel, gate, Radar, Rovo and Claude Code always
  agree.
- **Runs on Atlassian.** No external servers, no external AI, no data egress.
- **As the user.** Reads use the viewer's permissions.
- **State in Jira.** Flashback runs under two installations (Jira and Confluence); Jira properties are the one store
  both can read.

---

## 3. Getting started

### 3.1 Install (admins)
You need an Atlassian Cloud site with Jira, JSM and Confluence where you are an admin, plus Node 24 and the
[Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/).

```bash
npm install && npm --prefix ui install
npm run build
forge register                 # first time only
forge deploy -e development
forge install                  # choose your site and Jira; run again for Confluence
forge variables set --encrypt FLASHBACK_LEDGER_KEY <at least 32 random characters>
forge deploy -e development    # variables take effect on the next deploy
```

Without the ledger key Flashback still works, but signing is off and the ledger can't detect edits.

### 3.2 Load the demo
1. Go to **Jira settings → Apps → Flashback**.
2. Click **Load demo scenario** and wait for the steps to finish (about a minute).
3. You land on the hero change. Everything created is labelled `flashback-demo` and marked as synthetic data.
4. The Flashback panel is already open on the demo changes and incidents. On any other issue, Jira shows an app's
   panel only after someone clicks the **Flashback** icon under the issue title once (a Forge rule for all apps).

### 3.3 The demo cast
**Stagedoor** is a fictional concert-ticketing company. Friday is a stadium on-sale.

```mermaid
flowchart LR
  subgraph TIX["TIX: ticketing changes"]
    H["🔴 Shorten seat hold<br/>10 → 3 minutes<br/>(hero, open)"]
    G["🔴 Show entry gate on<br/>mobile tickets (blocked by<br/>an unfinished API)"]
    Q["🟢 'Buy tickets' → 'Get tickets'<br/>(quiet contrast)"]
    R["Release expired seat holds<br/>(shipped 47 days ago)"]
  end
  subgraph INC["INC: incidents"]
    D["Same seat sold to two fans<br/>312 duplicate tickets"]
    E["Order emails delayed 40 min<br/>(no lessons yet)"]
  end
  subgraph OPS["TIXOPS: Confluence"]
    PM["Postmortem with lessons"]
    RB["Runbook: booking<br/>last reviewed 150 days ago"]
  end
  R -->|caused| D --> PM
  PM -.->|quoted on| H
  RB -.->|stale| H
  E -.->|write lessons → quoted on| H
```

| Area | What it is | Story role |
|---|---|---|
| `booking` | Waiting room, seat holds, checkout | Hot area: three past incidents, a stale runbook |
| `e-tickets` | QR tickets, wallet, gate info | Earlier incidents with lessons; the blocked-dependency change |
| `event-pages` | Artist and event pages | Quiet area: changes there come out Ready |

---

## 4. Step-by-step guides

Issue keys differ per site, so the guides use issue titles.

### 4.1 Read a verdict
1. Open any change, for example **"Shorten seat hold from 10 to 3 minutes before Friday's stadium on-sale"**.
2. Scroll to the **Flashback** panel (not there? click the Flashback icon under the title once). The header shows the verdict (🔴 **Blocked**), a one-line reason, the
   counts ("1 must fix · 4 to review") and how much was searched.
3. Below are the **findings**, worst first. Each has a level tag, a title, the detail, quoted lessons and
   evidence chips. Click a chip to open the incident, page or person.
4. Not sure why? Click **Ask Flashback why** to open Rovo with the question already written.

### 4.2 Explore the ripple map
The map shows **what was searched**, not just the conclusion.

| Ring | Contains |
|---|---|
| Centre | The change and its area |
| 1 · What broke | Incidents in the area ▲ |
| 2 · What we learned | Postmortems (hanging off their incident) and runbooks ▯ |
| 3 · Who | The owner ●, related changes ■, and a seal for each accepted risk |

Colours: **red** = must fix · **amber** = review · **purple** = accepted · **grey** = checked and fine.

1. Press **▶ Play** for a guided tour: the camera visits each flagged node and explains it.
2. Click a node (or Tab to the map, then use the arrow keys and Enter) to see its details and jump to its finding.
3. Hover a finding card to light up its evidence on the map.
4. Use the filter chips **Must fix / Review / Accepted** to focus.
5. Hover a seal to see who accepted that risk, when and why.

### 4.3 Fix a finding
1. On a finding with a fix, click the fix button, for example **Add &lt;owner&gt; as reviewer** (in the demo, the owner is
   whoever loaded the demo).
2. Flashback re-checks on the server and performs the action in Jira: adds the watcher, creates the subtask, or links
   the issues.
3. The map node turns green and the verdict updates. In the demo, adding the owner turns 🔴 **Blocked** into
   🟡 **Ship with care**.
4. The fix is recorded in the ledger with your name.

Example: on "Lessons learned", click **Turn lessons into a checklist**. A subtask appears with each postmortem lesson
as a checklist item.

### 4.4 Accept a risk
Use this when a review-level risk is real but acceptable.
1. On the finding, click **Accept risk…**.
2. Write why, in your own words (5 to 500 characters). Example: _"Walked through the runbook with on-call today."_
3. Confirm. The finding moves to **Accepted risks**, a purple seal appears on the map, and the ledger records who,
   when and why.

Must-fix findings have no Accept button (unless an admin allowed it).

### 4.5 Release
1. When the verdict is 🟡 or 🟢, click **Release** in the panel footer and confirm.
2. Flashback moves the issue to a Done-category status (it prefers "Released", then "Done") and records the release
   with its verdict and accepted risks.
3. While the verdict is 🔴, the button refuses: _"Fix or resolve the must-fix items first."_
4. After release, the panel switches to **Shipped** and, if an incident is later linked to it, says so.

### 4.6 Turn on the release gate (admins, optional)
1. Go to **Project settings → Workflows → Edit**.
2. Select the transition that ships work (for example **Done** or **Released**).
3. **Add rule → Validators → Flashback release check**, then publish.
4. Now dragging a 🔴 card to Done on the board is refused with the must-fix reason.

If Flashback itself fails, the gate lets the transition through. It never locks a team out.

### 4.7 Look at an incident and write the lessons
1. Open an incident linked to its cause with **"is caused by"**, for example **"Same seat sold to two fans"**.
2. The panel shows the cause's story: when it was checked, what was fixed, who accepted which risk with what reason,
   and the verdict it shipped with.
3. For an incident without lessons, for example **"Order confirmation emails delayed 40 minutes during on-sale"**,
   open **Lessons from this incident**.
4. Write one lesson per line, or click **Draft with Flashback in Rovo** to get a draft from the incident's facts.
5. Review and **save**. The lessons go to a Confluence page under your name and are recorded in the ledger.
6. Open the hero change again: a new **Lessons learned** finding quotes what you just wrote.

### 4.8 Use Release Radar
Open the project (TIX) and click **Release Radar** in the project sidebar, next to Board.

**Flashback tab (the timeline)**
1. The seismograph shows releases as ticks (colour = verdict at ship), incidents as quakes, and arcs from each
   incident back to its cause. A solid arc means Flashback warned before it.
2. Drag the handle to any day, or use **←/→** to jump event by event (Shift for bigger steps).
3. Press **▶ Play** to run through the whole history. The counter shows how many incidents were warned about so far.
4. Use the **Key moments** chips to jump to the day before an incident. Example: before "Same seat sold to two
   fans", the change that caused it shows 🟡 with the seat-map lesson quoted and "7 days later".
5. The mini map below rebuilds with only what was known on that day.

**Learning loop tab**
1. Each row is an incident: the change that caused it → the lesson the team wrote → the later changes that lesson
   flagged.
2. Arcs carry a chain into the next row when a flagged change later caused an incident itself.
3. Click a card to open it.

**Changes by risk tab:** every open change, worst verdict first, with the top reason. Click to open.

**Ledger tab**
1. **Risk receipts** come first: each accepted risk with who, why and when, stamped with how it turned out.
2. Below is the project's full ledger of fixes, acceptances and releases.

| Stamp | Meaning |
|---|---|
| **Bit back** | The change caused an incident within 30 days of release |
| **Incident nearby** | An incident hit the same area within 30 days, not linked as caused by it |
| **Held up** | 30 days passed with no incident in the area |
| **Watching** | Released less than 30 days ago |
| **Not shipped** | The risk was accepted but the change hasn't shipped |

**Accuracy tab**
1. The scorecard: recall, precision, the confusion matrix (click a cell to see its changes), the miss and its reason.
2. **Which checks earned their keep:** how often each check fired and how often that was followed by an incident.
3. **What if we tuned it?** Move the recent-incident window (30, 60, 90, 180 or 365 days) or switch checks off. The
   numbers recompute instantly. Example: 30 days with the rollback check off gives 2/5 and 2/7.

### 4.9 Ask Rovo
1. Open Rovo chat and pick the **Flashback** agent.
2. Try a starter: _"Is this change safe to ship?"_, _"Why is this change blocked?"_, _"How accurate is Flashback on
   TIX?"_, _"Help me write the lessons for this incident"_.
3. Rovo answers from the same engine and links the evidence. To accept a risk through Rovo, you have to give your own
   reason; it is recorded under your name, "via AI assistant".

### 4.10 Use it from Claude Code (MCP)
1. An admin enables **"Expose tools to MCP-compatible apps"** for Flashback in Atlassian Administration → Connected apps.
2. In a terminal: `claude mcp add --transport http flashback https://mcp.atlassian.com/forge/<appId>`, then `/mcp` to
   log in.
3. Ask: _"Check TIX-61 with Flashback before I merge."_ Claude calls `check-change` and gets the same verdict as the
   panel.

### 4.11 Configure (admins)
**Jira settings → Apps → Flashback**
1. **Checks:** set each check to **Must fix**, **Review** or off.
2. **Windows:** how many days count as a "recent" incident (default 90), how long lessons stay relevant (365), the
   maximum runbook age (180).
3. **Area mapping:** map a project key to an area when issues have no component or `area:<name>` label.
4. **Coverage:** shows, per project, how many open issues have an area. Fix gaps with a component, an `area:<name>`
   label or a mapping.
5. **Release gate:** the steps from 4.6, with a button to open workflows.
6. **Demo scenario:** load or reset the demo.

For Confluence pages to be found, label them `area-<name>` plus `runbook` or `postmortem`. Runbooks should contain a
line `Last reviewed: YYYY-MM-DD`.

### 4.12 Check a runbook in Confluence
Open a runbook page labelled with an area. The **Flashback** byline at the top says whether it's up to date, or
"out of date" with its last-reviewed date and the latest incident in its area.

### 4.13 Reset the demo
**Jira settings → Apps → Flashback → Reset demo.** A fresh copy is created, so the story starts from 🔴 again. Old demo
issues are retired, not deleted: they get a `[stale demo]` prefix and a `flashback-stale` label, no check finds them,
and their accepted risks and ledger entries are cleared. For a clean board, filter `labels != flashback-stale`.

### 4.14 Try it without installing
Open **[te-tee.github.io/Flashback](https://te-tee.github.io/Flashback/)**. It runs the real panel, ripple map and
Release Radar with the real engine in your browser, on the same synthetic demo data. Fixes and acceptances work but
are kept only in the page. Nothing is sent anywhere.

---

## 5. Reference

### 5.1 Default settings

| Setting | Default | Used by |
|---|---|---|
| Recent incident window | 90 days | Area broke before, Lessons learned (recent) |
| Lessons window | 365 days | Lessons learned (matching words) |
| Runbook max age | 180 days | Stale runbook |
| Accept must-fix | off | All must-fix findings |
| Receipt outcome window | 30 days | Risk receipts, scorecard |

### 5.2 Where Flashback stores things

| What | Where |
|---|---|
| Team settings | Jira app property `flashback-config` |
| Accepted risks on an issue | Jira issue property `flashback.acks` (signed) |
| Ledger of an issue | Jira issue property `flashback.ledger` (signed chain) |
| Approved lessons | Confluence page next to the postmortem |
| Demo seed progress, replay cache | Forge storage (KVS) |
| Ledger signing key | Encrypted Forge variable `FLASHBACK_LEDGER_KEY` |


### 5.3 Glossary

| Term | Meaning | Demo example |
|---|---|---|
| **Change** | A work item that modifies a live system | "Shorten seat hold to 3 minutes" |
| **Area** | The part of the system it touches | `booking` |
| **Incident** | Something broke in production | "Same seat sold to two fans" |
| **Postmortem** | The write-up after an incident, with lessons | "Postmortem: Same seat sold…" |
| **Runbook** | Emergency instructions for a service | "Runbook: booking" |
| **Finding** | One check that fired, with evidence | "booking owner isn't on this change" |
| **Must fix / Review** | Blocks the release / needs a fix or an accepted risk | |
| **Accepted risk** | A review item someone signed off with a reason | "Walked through it with on-call" |
| **Ledger** | The signed record of fixes, acceptances and releases | |
| **Receipt** | An accepted risk plus how it turned out | "Bit back: 4 days later" |
| **As-of replay** | Re-running the checks with only what was known on a past day | |
| **Ripple map** | The ring diagram of what was searched | |
| **Synthetic data** | Fake demo data, labelled `flashback-demo` | Stagedoor |

---

## 6. FAQ and troubleshooting

**"This change isn't mapped to an area yet."** Give it a component, an `area:<name>` label, or add a project mapping
on the admin page. Without an area, Flashback can't know which history applies.

**The panel says Ready, but I know this area is risky.** Check that the incidents have the `incident` label and the
same component or area label, and that the Confluence pages carry `area-<name>`. The admin page's Coverage section
shows gaps.

**Why can't I accept a must-fix?** On purpose: some risks need action, not a signature. An admin can change a check's
level or allow it.

**A receipt says "Changed outside Flashback".** Someone edited the issue's Flashback data directly through the API.
That entry no longer counts toward the verdict.

**Does the AI decide the verdict?** No. The rules decide. Rovo and Claude Code only explain the same result and can't
drop or soften a finding.

**Does any data leave our site?** No. Flashback runs entirely on Atlassian (Runs on Atlassian eligible): no external
servers, no external AI.

**Will it block us if it breaks?** No. The workflow gate fails open, and the panel never changes your workflow.

---

## 7. Design decisions

| Decision | Why |
|---|---|
| Rules decide, AI explains | Verdicts must be testable and arguable; every finding links evidence. Rovo explains but can't change a verdict. |
| One engine for every surface | Panel, gate, Radar, Rovo, MCP, replay and sandbox call the same `checkChange`, so they never disagree. |
| Pure engine, no Forge imports | Unit-testable without Atlassian (123 tests), and reusable in the browser sandbox. |
| As-of replay | Accuracy claims are only honest if the past is rebuilt without later knowledge. |
| Recall and precision shown, misses explained | Teams should see the false alarms too, and tune the checks that only add noise. |
| Signed, chained ledger | Accountability only works if the record can't be quietly rewritten. |
| State in Jira properties | Jira and Confluence installations have separate storage; Jira is the one place both read. |
| Fixes re-run the check on the server | The browser only sends a finding id, so a client can't trigger arbitrary Jira actions. |
| Reads as the user | Nobody sees incidents or pages they couldn't open themselves. |
| Gate fails open | A bug in an app must never lock a team out of releasing. |
| Lessons on a companion page | The replay uses the page's creation date, so lessons never appear before they were learned. |
| Custom UI with Atlassian design tokens | The timeline, ripple map and loop tree need custom SVG; tokens keep the native look and dark mode. |
