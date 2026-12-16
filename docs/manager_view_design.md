# manager_view_design.md — Manager View UI Specification

Extracted from the approved clickable mock (`Manager view.html`). This document is the **self-contained** structure, behavior and style source for the entire manager-side UI.

**Precedence:** for the manager view, styles come from the uploaded mock — `docs/ui.md` does **not** govern this surface. Two deliberate overrides against the mock's inline CSS are kept and applied throughout:

1. **Primary teal is `#47a2b0`** (mock used `#1f7a88`); the deep/hover teal is `#2a7682` (mock used `#165c68`).
2. **Font is Inter** (16px root not carried; body renders at 15px/1.5) — `Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`. Headings stay Inter.

All other values below are the mock's, used verbatim. Manager-view code may hardcode these in a manager-scoped stylesheet/token module (e.g. `manager.css :root`).

## 1. Design tokens (manager view `:root`)

```css
:root {
  --bg:     #f7f9f9;   /* app background */
  --card:   #ffffff;   /* cards, nav, inputs */
  --ink:    #13242b;   /* primary text */
  --ink2:   #51636a;   /* secondary/meta text */
  --line:   #e1e7e8;   /* hairline borders */
  --teal:   #47a2b0;   /* primary fill, active states, tag borders */ /* override */
  --teal-d: #2a7682;   /* hover primary, brand text, links */        /* override */
  --wash:   #e8f3f5;   /* hover wash, banners, answer tints */
  --amber:  #b45f06;  --amber-w: #fff3e0;   /* ready-for-review tag */
  --green:  #1b7f5c;  --green-w: #e3f5ee;   /* done tag, saved text */
  --blue:   #2c6fb5;  --blue-w:  #e8f1fb;   /* in-progress tag */
  --red:    #c0392b;                          /* destructive/error */
  color-scheme: light;
}
```

Supporting values: `h1` 26px (letter-spacing −0.01em), `h2` 17px, `h3` 15px; body base 15px/1.5. Global focus rule: `:focus-visible { outline: 2px solid var(--teal); outline-offset: 2px }`. Radii: card 14px · buttons/inputs/nav items 10px · chips/tags/search/badge 99px (pill).

## 2. App shell (organism: `AppShell`)

Desktop layout: CSS grid `230px 1fr`, min-height 100vh. `main` padding `28px clamp(16px,4vw,44px) 60px`, max width 1080px.

```css
.app { display:grid; grid-template-columns:230px 1fr; min-height:100vh }
main { padding:28px clamp(16px,4vw,44px) 60px; max-width:1080px; width:100% }
```

### Nav sidebar

```css
nav { background:var(--card); border-right:1px solid var(--line);
      padding:20px 12px; position:sticky; top:0; height:100vh;
      display:flex; flex-direction:column; gap:4px }
```

| Element | Style |
|---|---|
| Brand | `"emids · Reviews"`, bold 17px, `--teal-d`, padding `4px 12px 18px` |
| Nav item (`.nb`) | Full-width flex row: label left, optional badge right; `padding:10px 12px; border-radius:10px; font-weight:600; color:var(--ink2)`, background none, no border |
| Nav item hover | `background:var(--wash)` |
| Nav item active (`.on`) | `var(--wash)` bg + `var(--teal-d)` text |
| Badge | White bold 12px on `--amber`, pill radius 99px, padding `0 8px` |
| User footer (`.me`) | Bottom-pinned (`margin-top:auto`), flex gap 10px, 32px avatar + name, `font-size:13px; color:var(--ink2)` |

Nav items (routed tabs): **Team** (with needs-attention badge count, e.g. "2"), **My evaluation**, **Meetings**.

### Collapsible sidebar (all sizes — replaces the mock's mobile bottom bar)

The sidebar **never becomes a bottom bar**. One sidebar component, collapsible at every breakpoint:

- **Collapsed state:** rail narrows `230px → 72px` with the grid column following. Nav items show only their icon, centered, `padding:10px` — labels hidden (keep `title`/`aria-label` with the label text). The count badge shrinks to a compact count on the item. The user footer shows the initials avatar only.
- **Expanded state:** the full spec above.
- **Toggle control:** an icon button pinned at the rail bottom (above the user footer), chevron left (collapse) / right (expand); `aria-expanded` + audible label "Toggle navigation".
- **≤860px:** the sidebar becomes an **off-canvas overlay** (fixed, full height, over a dimmed scrim) opened by a hamburger button in a compact top row; default closed. The in-rail collapse toggle still works while it is open. There is no bottom navigation bar.
- **Dropped from the mock:** the entire `@media(max-width:860px)` block that turned `nav` into a fixed bottom bar (`flex-direction:row`, `bottom:0`, hidden `.brand/.me`) — do not port it.

## 3. Pages and component anatomy

### 3.1 Team page (`Team` — default route)

Composition, top to bottom:

1. **Page head** — `h1` "Your team" + `.sub` line ("{n} reviews need your attention. {n} employee hasn't submitted."), `.sub { color:var(--ink2); margin:4px 0 18px }`.
2. **Covering section** (only when a delegation cover is active): section row `.sec { margin:22px 0 10px; display:flex; justify-content:space-between; align-items:baseline }` — `h2` `"Covering for {name}"` + right `.meta` "On leave until {date}"; covered employees render first with a **cover treatment**.
3. **Filter chips row** (`.chips`): flex, gap 8px, wrap, `margin-bottom:16px; align-items:center` — chips, then a search input pushed right (`margin-left:auto`), then the "Away cover" button (`S.dele.on ? 'Away cover' : 'Plan away cover'`).
   - Chips: `Everyone` / `Needs your review` / `Waiting on employee` / `Done`, each with a dimmed count suffix (`<b> → opacity:.75; font-weight:600; margin-left:4px`).
4. **Away-cover strip** (`.strip`): `display:flex; gap:12px; flex-wrap:wrap; align-items:center; background:var(--wash); border-radius:12px; padding:12px 16px; margin-bottom:16px; font-size:14px` — bold lead "Away cover planned" + explainer + `.sp` spacer + `Change` / `End cover` (both secondary).
5. **Employee card list** (`.list { display:grid; gap:12px }`). Empty filter result: `.card.empty { text-align:center; color:var(--ink2); padding:30px }` — "No one matches. Try another filter."

**Cover treatment** (cards for covered employees): `border-left:4px solid var(--teal)` and the meta line reads "Covering for {name} until {date}".

#### Employee card (molecule: `EmployeeReviewCard`)

`.row { display:grid; grid-template-columns:auto 1fr auto; gap:14px; align-items:center }` inside `.card { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:18px }`.

- **Col 1:** avatar `.av { width:42px; height:42px; border-radius:50%; background:var(--wash); color:var(--teal-d); display:grid; place-items:center; font-weight:700 }` — initials (first letter of each name word, max 2 chars).
- **Col 2:**
  - Name `.nm { font-weight:700 }` + inline **status tag** (§6).
  - Meta `.meta { color:var(--ink2); font-size:13px }`: "Submitted {date}" / "Hasn't submitted yet" / cover info; appends " · covered by {name} from {mm/dd}" while a whole-team cover is on.
  - **Progress meter** `.steps { display:flex; gap:4px; margin-top:8px; max-width:300px }`, three segments `i { flex:1; height:5px; border-radius:9px; background:var(--line) }`; `.f` = filled `--teal` (stage passed), `.n` = `--amber` (current — under your review). Segment rule: teal when stage k > i; amber when k === i and 0 < k < 3. Tooltip title "Self-evaluation, your review, done".
- **Col 3 (`.acts { display:flex; gap:8px; flex-wrap:wrap; justify-content:flex-end }`)**, status-dependent:
  - `not_started` → `Send reminder` (secondary); on click it reads "Reminder sent" and disables.
  - stage 1/2 → `Start review` / `Continue review` (primary; "Continue" once manager comments or the rating exist unfinished).
  - `manager_evaluation_completed` → `View review` (secondary).
  - any submitted employee additionally gets `Schedule meeting` (secondary).

### 3.2 Review workspace (`Review` route; organism `ReviewWorkspace`)

```css
.review { display:grid; grid-template-columns:1fr 300px; gap:20px; align-items:start }
.rail { position:sticky; top:16px; display:grid; gap:14px }
```

≤860px: one column, the rail becomes static and renders after the questions.

Header block: `.btn.l.back` — `← Back to team` (`margin-bottom:14px`); then a header `.row`: avatar, `h1` employee name, `.meta` "Submitted {date}{ · covering for …}", right-aligned `Schedule meeting`.

**Left column — four question cards** (`.q { margin-bottom:14px }`; `h3 { margin-bottom:2px }`; `.meta` prompt):

1. **Answer block** `.ans { background:var(--bg); border-radius:10px; padding:12px 14px; margin:10px 0; font-size:14.5px; border-left:3px solid var(--teal) }` — the employee's self-evaluation answer, read-only.
2. **Manager textarea** bound to the question id (`mc[qid]`), placeholder "Your feedback on this answer"; disabled in the finished (read-only) regime.

The four fixed questions (ids, in order — single source of truth shared with 3.3):

| id | Title | Prompt |
|---|---|---|
| `contribution` | Key contributions | "Most significant deliveries in 2026 and their impact." |
| `strengths` | Strengths | "What they do well and where they perform best." |
| `development` | Development areas | "Where they want to grow in 2027." |
| `support` | Support needed | "Help they need from Emids in the next cycle." |

Below them, **self-rating card**: `h3` "Their self-rating: {n}/5" + the overall summary in an `.ans` block.

**Right rail, three cards:**

1. **Progress card** — `h3` "Your progress"; checklist `.ck { list-style:none; padding:0; display:grid; gap:6px; font-size:14px }` listing the four question titles + "Overall rating"; markers via `li:before` = "○ " (ink2), done state `.d` = "● " green. Status line `.saved { font-size:12.5px; color:var(--green); min-height:18px }` flashes "Saved automatically" on autosave (the min-height prevents layout shift).
2. **Overall rating card** — `h3` "Your overall rating"; **rating selector** (§5.3); textarea "Why this rating?" (`moc`); then, unfinished: primary `Finish review` (disabled until a rating is chosen **and** all four manager comments are non-empty) + `.meta` helper ("Comment on all four answers and pick a rating to finish." → "Ready to send to HR."). Finished: these controls render disabled (read-only).
3. **Earlier reviews card** — `h3` "Earlier reviews"; accordion items `.doc { border-top:1px solid var(--line); padding:10px 0 }` with the header as a full-width text button `.doc button.h { width:100%; text-align:left; background:none; border:0; padding:0; font-weight:600 }` — doc name + status tag (`Summarised` = green pair; `Analysing…` = blue pair) + `.meta` author · period. Expanded analyzed doc renders the wash sub-panel:

```css
.an { background:var(--wash); border-radius:10px; padding:10px 12px;
      margin-top:8px; font-size:13.5px }
.an ul { padding-left:18px }
```

with the overview paragraph, optional bold **Rating: n/5** line, "Highlights" list, "To develop" list, and the integrity meta "Auto-extracted. Check the original before relying on it." A doc still analyzing expands to "The summary will appear here shortly." Empty: "No earlier reviews were uploaded."

### 3.3 Self-evaluation (`own` route; wizard organism `SelfEvalWizard`)

Header: `h1` "Your self-evaluation", `.sub` "Drafts save as you type."

**Stepper** (§5.4): four steps — `Answers` · `Rating` · `Commitments` · `Review`. Any step is directly clickable; active = teal border + wash bg + teal-d text; completed = green text with a "✓ " prefix.

Steps render one card at a time:

1. **Answers** — four field cards (`label.f.card`) over the shared `Q` ids: title as label, muted prompt (second-person phrasing), bound textarea (`oa[qid]`), placeholder "Write here".
2. **Rating** — `.card` with `.gap { display:grid; gap:14px }`: `h3` "Overall self-rating"; 1–5 selector (`max-width:360px`); field "Explain with examples" + textarea (`osum`).
3. **Commitments** — `h3` "Forward commitments"; goals list (starts at 3); each row a `.two { display:grid; grid-template-columns:1fr 1fr; gap:12px }` grid of `Goal N` / `Support needed` textareas; secondary `Add a goal` appends a row.
4. **Review (check and submit)** — `h3` "Check and submit"; read-back of the four answers (`"Not answered yet"` when blank; bold title over `.meta`), the rating line, and the **acknowledgement** checkbox (flex row, gap 10px, 18px box with `flex:none`): "I confirm this is a fair record of my work. Submitting is final."; primary `Submit my evaluation` disabled until: all answers answered + rating chosen + ≥1 goal + checkbox checked.

Footer bar (`.acts; justify-content:space-between; margin-top:16px`): `Back` (left; disabled at step 0) — `.saved` line (center, 18px reserved) — `Next` (right, primary; hidden on the last step).

After submit: a single `.empty` card — "Submitted on {date}. It's now read-only and with your manager."

### 3.4 Meetings (`meet` route; organism `MeetingsPanel`)

Two-column `review` grid (same collapse rule).

- **Left — "Upcoming"** `.sec` h2 + `.list`: card `.row`: small avatar `.av.s { width:32px; height:32px; font-size:12px }`, title `.nm` "{FirstName} — review discussion", `.meta` "{date}, {start}–{end} · {Video|In person}", right `Cancel` secondary button. Empty: "Nothing scheduled. Use the form to book one."
- **Right — "Schedule a discussion"** card, `.gap` stack: Employee (`select` over employees who submitted), Starts (`input type="datetime-local"`), Length (`select`: 30 min / 45 min / 1 hour — default 1 hour), Mode (`select`: Video / In person), primary `Schedule meeting`. Booking appends to the list and clears the employee preselection.

### 3.5 Away-cover modal (`AwayCoverModal`)

```css
.ov { position:fixed; inset:0; background:rgba(5,15,20,.55);
      display:grid; place-items:center; padding:16px; z-index:20 }
.md { background:var(--card); border-radius:16px; padding:22px;
      width:min(520px,100%); max-height:90vh; overflow:auto;
      display:grid; gap:14px }
```

`role="dialog"`, `aria-label="Away cover"`.

Content order: `h2` "Hand over reviews while you're away" + `.meta` explainer (delegate gets the same review actions · manager keeps read access · cover ends on the end date) → Delegate `select` (peer managers) → scope chips (`.chips`, margin 0) `Whole team` / `Some people` (single-select, on-state filled teal) → `.two` grid of `Starts` / `Until` date inputs (`type="date"`) → footer `.acts` right-aligned: `Cancel` (secondary), `Assign cover` (primary).

Saving updates the covering section, the strip and per-card delegate notices; `End cover` clears all of it.

## 4. Text box styles (inputs, textareas, selects)

Shared base recipe (the mock's):

```css
textarea, input, select {
  width:100%; font:inherit; color:var(--ink);
  background:var(--card); border:1px solid var(--line);
  border-radius:10px; padding:10px 12px }
textarea { min-height:84px; resize:vertical }
textarea:focus, input:focus, select:focus {
  border-color:var(--teal); outline:2px solid var(--wash) }
```

Per-control specifics:

| Control | Style |
|---|---|
| Textarea | base recipe, `min-height:84px`, vertical resize — manager comments, rating rationale, goals, own answers |
| Search input | pill radius 99px, padding `6px 14px`, `min-width:180px`, in-row (`margin-left:auto`); placeholder "Search by name"; `aria-label="Search team"` |
| Date / datetime inputs | base recipe inside `label.f` grids (`type="date"`, `type="datetime-local"`) |
| Selects | base recipe, native appearance (delegate, employee, length, mode) |
| Answer block (`.ans`) | read-only display canvas, not an input: `var(--bg)` bg, radius 10px, 3px `var(--teal)` left border, padding `12px 14px`, 14.5px text |
| Doc sub-panel (`.an`) | wash bg, radius 10px, padding `10px 12px`, 13.5px text, lists indented 18px |

**Field wrapper** (`label.f { display:grid; gap:5px; font-size:13px; font-weight:600; color:var(--ink2) }`) — label + control stacked. The ack checkbox is the exception: a flex row label (gap 10px, 18px box, `flex:none`).

Disabled fields (finished-review regime): render the disabled control; also set `--canvas`-style muted text on the disabled textarea so the read-only state is visible, not just non-editable.

## 5. Button styles

### 5.1 Base (`.btn`)

```css
.btn { border:1px solid var(--line); background:var(--card);
       border-radius:10px; padding:8px 14px;
       font-weight:600; font-size:14px; cursor:pointer }
```

| Variant | Class | Style |
|---|---|---|
| Primary | `.btn.p` | `background:var(--teal); border-color:var(--teal); color:#fff` — hover `var(--teal-d)` |
| Secondary (default) | — | surface fill + `--line` border — hover `border-color:var(--teal)` |
| Link | `.btn.l` | `border:0; background:none; color:var(--teal-d); padding:8px 6px` (Back to team) |
| Disabled | `:disabled` | `opacity:.45; cursor:not-allowed` |

Global `button { font: inherit; cursor:pointer; color:inherit }`. Labels are sentence case (mock style). Never two primary buttons side by side in one toolbar.

### 5.2 Chips (`.chip`)

```css
.chip { border:1px solid var(--line); background:var(--card);
        border-radius:99px; padding:6px 14px; font-size:14px;
        font-weight:600; color:var(--ink2) }
.chip.on { background:var(--teal); border-color:var(--teal); color:#fff }
.chip b  { opacity:.75; font-weight:600; margin-left:4px }
```

Used for team filters (with counts) and the away-cover scope toggle.

### 5.3 Rating selector (`.rate`)

```css
.rate { display:flex; gap:8px }
.rate button { flex:1; height:44px; border-radius:10px;
               border:1px solid var(--line); background:var(--card);
               font-weight:700; font-size:16px }
.rate button.on { background:var(--teal); border-color:var(--teal); color:#fff }
```

Five bold numerals 1–5, single-select; tapping the selected value deselects it; disabled in the finished regime. Same molecule for manager review ("Your overall rating") and self-eval ("Overall self-rating", wrapped at `max-width:360px`).

### 5.4 Stepper buttons

```css
.stepper { display:flex; gap:8px; margin-bottom:18px; flex-wrap:wrap }
.stepper button { flex:1; min-width:110px; text-align:left;
                  border:1px solid var(--line); background:var(--card);
                  border-radius:10px; padding:8px 12px; font-size:13.5px;
                  font-weight:600; color:var(--ink2) }
.stepper button.on { border-color:var(--teal); color:var(--teal-d);
                     background:var(--wash) }
.stepper button.d { color:var(--green) }
```

## 6. Status model

The shared dictionary (`ST`) drives the status tag, card actions and progress meter everywhere:

| Status key | Tag label | Tag color pair | Meter stage k | Card actions |
|---|---|---|---|---|
| `not_started` | `Not started` | grey (`--line` bg / `--ink2` text) | 0 | Send reminder |
| `self_evaluation_completed` | `Ready for your review` | amber (`--amber-w` bg / `--amber` text) | 1 | Start review, Schedule meeting |
| `in_manager_review` | `Ready for your review` | amber | 1 | Start review, Schedule meeting |
| `manager_evaluation_in_progress` | `You're reviewing` | blue (`--blue-w` bg / `--blue` text) | 2 | Continue review, Schedule meeting |
| `manager_evaluation_completed` | `Review done` | green (`--green-w` bg / `--green` text) | 3 | View review, Schedule meeting |

Tag base: `.tag { display:inline-flex; font-size:12.5px; font-weight:700; padding:2px 10px; border-radius:99px }`, classes `t-grey / t-amber / t-blue / t-green`. Tag text always names the state in words — color never stands alone. Keep the grey/amber/blue/green pairs exactly as listed; do not invent new pairs.

**Read-only regime:** once `manager_evaluation_completed`, every manager textarea and rating control renders disabled and the card's action becomes "View review".

**Locked regime (before the manager window):** the manager view itself is visible from the cycle's start — the overview, team board and coverage counts read normally — but every manager-review action sits muted: "Delegated to me", "Set up delegation", per-row "Open review", "Schedule", the select-to-download entry, and the Meeting nav row. Each carries the unlock sentence as its tooltip ("Manager review opens on {date}."), and the team tab repeats it once in muted text above the board. The row's "Send reminder" is deliberately live in this regime: nudging an unfinished self-evaluation needs no window. Muted actions use the standard disabled treatment (`opacity:.45; cursor:not-allowed`); the server refuses the matching endpoints until the window, so the mute is the UI's word for a server-side rule.

## 7. Cross-cutting behaviors

- **Autosave everywhere:** every manager comment, rating rationale, self-eval answer and goal field saves as typed and flashes the reserved `.saved` line ("Saved automatically" / "Draft saved"). Server contract: field-level persistence for manager reviews, draft persistence for self-eval.
- **Gating logic** — single source of truth, implemented once: `Finish review` needs all four manager comments non-empty + a rating; self-eval submit needs 4 answers + rating + explanation + ≥1 goal + consent checked; disabled controls sit at `opacity:.45`.
- **Meters and checklists derive from the same data:** the rail checklist and card meter read the manager-comment-filled state; keep one derived-state hook, not two readings.
- **Search filters live** and preserves focus/caret across re-render.
- **Badge count** on Team = statuses with stage 1 or 2 (needs your attention).
- **Focus visibility:** `:focus-visible { outline:2px solid var(--teal); outline-offset:2px }` — keep exactly.
- **Copy:** mock copy is approved; reuse verbatim. Voice follows `branding.md` §6 — outcome-naming, specific over adjectives, no exclamation marks, next-move empty states.
- **Mock data seeds** (rosters, review documents, meetings, peers) are demo-only. The **shapes** — employee `{id, name, status, submittedDate, selfAnswers[4], selfRating: {rating, summary}, managerComments[4], managerRating, ratingRationale, documents[]}` and document `{id, name, author, rating, overview, highlights[], toDevelop[], state: analyzed|analyzing}` — are the schema contract to code against.

## 8. Atomic-design mapping (build order)

Per `CLAUDE.md`, use the atomic hierarchy — but with the manager theme above, don't reuse repo atoms styled to `ui.md` defaults; build a manager-scoped set (or drive shared atoms purely through the `:root` variables of §1 so values resolve per-theme).

- **Atoms:** Button (4 variants), Input, Textarea, Select, Field wrapper, Tag, Chip, Avatar (42px/32px, initial-initials), Card, SearchInput, Icon.
- **Molecules:** `EmployeeReviewCard`, `ProgressMeter` (3-segment), `RatingSelector`, `ProgressChecklist`, `Stepper`, `DocAccordionItem`, `AwayCoverStrip`, `BranchHeader` (back link + name row).
- **Organisms:** `AppShell` (collapsible sidebar; no bottom bar), `TeamOverview`, `ReviewWorkspace` (questions + rail), `SelfEvalWizard`, `MeetingsPanel`, `AwayCoverModal`.

Rules: atoms stay domain-agnostic (`value/onChange`, never `mc[qid]`); domain vocabulary enters at molecule/organism level. The four review questions and the status dictionary live as shared constants under `frontend/src/lib`, imported by both `TeamOverview` and `SelfEvalWizard`. Collapse state lives in the `AppShell` organism; pages never own it.
