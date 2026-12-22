# The Judge & Coach loop — observability, self-healing, merchant control
*(spec for discussion — nothing here is built yet; reviewed numbers are live
from ops-report, 2026-07-16)*

## 1. The problem, in our own data

Last 14 days: **157 holds · 62 judge vetoes · 45 spoke**. Nudges: 54 vetoed
vs 45 spoken — more than half of judged nudge drafts die. The same three
defect classes repeat for weeks because a veto is write-only today: the
drafter never learns it was blocked, the merchant never sees the pattern,
and nothing heals. Meanwhile "how many are left in the edition?" hit **36
knowledge-gap flags** (fed by our own conversation starter) before the
edition context block shipped, and the cache self-check alarm fired 4 times
into a list nobody watches. The system polices itself but does not learn or
report.

## 2. Signals we already record (no new instrumentation needed)

| Stream | Table | What it carries |
| --- | --- | --- |
| Judge vetoes | `concierge_actions` (`beat_veto`) | beat kind, the vetoed line, the judge's reason |
| Holds / spoke | `beat_hold` / `beat_action` rows | why silence was chosen; what was actually sent |
| Knowledge gaps | `concierge_flags` | unanswerable questions, incl. system self-checks |
| Goal outcomes | `concierge_conversations.goal_status` | met / partial / missed per goal |
| Config & content history | `concierge_edit_history` | every SOP/KB/config change, versioned |
| Behavior evals | `concierge_evals` | the deck that proves a remedy worked |

## 3. Pattern detection (nightly + on-demand)

Cluster the streams into **findings**:
- **Repeat vetoes** — same defect class ≥ N times / 14d, by beat kind.
  Classes seen live: plumbing leaks (`{{action:…}}` tokens, process talk),
  invented claims (durability, refunds, fabricated product detail),
  inventorying the shopper (reciting stored data).
- **Policy conflicts** — actions that contradict an *active SOP or setting*:
  outreach during configured quiet windows, offers that ignore
  `confirm_mode`/caps, tool use against `concierge_tools` overrides, pacing
  beyond the configured dials. Each action kind maps to the SOP/setting that
  governs it; a mismatch is a first-class finding, because "acting against
  its own policy" is worse than a style defect.
- **Gap clusters** — semantically-same knowledge-gap questions repeating;
  cross-checked against active conversation starters (a starter feeding an
  unanswerable question is a self-inflicted wound — see §7).
- **Anomalies** — out-of-house content (e.g. the live "vehicle interior"
  veto on a blanket site) flagged for human eyes, never auto-healed.
- **System alerts** — `(system)` self-check gaps route to an ops strip, not
  the content list.

## 4. The closed loop

**detect → classify → propose → apply (tiered) → verify → audit**

1. **Classify** each finding against the constitution, active SOPs, house
   rules, and goals — which authority does it violate, how often, at what
   cost (lost outreach, wrong claims, trust risk).
2. **Propose a remedy**, typed by class:
   - *mechanical* → code guard (e.g. #149's pre-filter for action tokens);
   - *phrasing* → coach-drafted "say this instead" exemplar / beat note;
   - *knowledge* → KB draft from merchant materials, or a context block /
     tool when the data already exists (the edition-count case);
   - *config* → dial/setting change proposal;
   - *starter* → retire/regenerate the starter.
3. **Apply, in tiers**: Tier 0 auto (deterministic guards, starter
   retirement); Tier 1 auto-as-draft (exemplars, KB entries — seeded
   `enabled=false`, merchant flips); Tier 2 merchant-approved only (SOP
   text, dials, tool disables). Every change lands in `concierge_edit_history`
   and is one-click revertible. A global **kill switch** pauses all healing.
4. **Verify**: rerun the relevant eval rows (or synthesize one from the
   finding) and watch the stream — a finding closes only when the pattern
   stops recurring; it reopens itself if it returns.

## 5. Learning at the moment of the block (the drafter must know)

- The drafting prompt gains a **RECENT VETOES** block: the last vetoed lines
  in this conversation + the judge's reasons, so the next draft avoids them.
- **One bounded redraft**: on veto, redraft once with the reason in context,
  judge again, then hold. (Metric: redraft acceptance rate.)
- The coach folds recurring veto reasons into its weekly guidance and drafts
  the "instead" exemplars (Tier 1).

## 6. The Judge & Coach tab (admin)

- **Findings queue** (triage-first, like the Calendar queue): open patterns
  ranked by recurrence × severity, each with evidence rows, the governing
  rule quoted, and the proposed remedy with its tier.
- **Intervention controls**: pause a beat kind, pin a rule ("never mention
  sign-in mechanics"), approve/decline remedies, revert any applied change.
- **The rulebook** (merchant control over their own process — *"I'm the
  owner, I make the rules"*): the judge blocks a proactive line when it
  crosses a defect family (invented offers, reciting the shopper, process
  talk, against your rules, unsolicited questions, other). The studio shows
  **every rule stated plainly**, each with its own **Block/Allow** control
  *and* an inline *"in your words"* field to refine it, plus a free-form box
  for new rules — all saved with **one button**. A preset (Strict / Standard
  / Facts-only) sets the on/off in bulk; the owner adjusts any rule in place,
  never hunting across other panels. A family set to *Allow* means the
  concierge may cross that line: it **speaks**, but the audit still records
  it and the scoreboard shows a *"let through by your floor"* count — control
  without going blind. The judge always RUNS (the floor changes what a block
  *does*, never whether the review happens), the mechanical pre-filter is
  never relaxable, and the whole rulebook is one versioned object
  (`concierge_config.judge = {floor, notes, rules}` — `floor` is the per-family
  Block/Allow, `notes` the per-rule refinements, `rules` the free-form
  additions; the engine folds `notes` + `rules` into the judge prompt via
  `extraJudgeRules`). Classification uses the same ladder as the scoreboard
  (`classifyJudgeReason`, unit-tested), so the floor and the report never
  disagree about what a block *was*.
- **The impact trend** (*"is what I'm doing actually helping?"*): a line
  chart, day by day, over 14 / 30 / 90 days. The merchant picks a measure —
  block rate (↓ better), lines blocked, lines let through, redraft success
  (↑ better), or knowledge gaps cleared (↑ better) — and each carries a
  plain caption naming the good direction. It reads the gap-filled daily
  `series` from `judge_findings`; "gaps cleared" is powered by the
  `resolved_at` trigger. Every rule change and every gap filled should move a
  line here — that is how the owner sees the loop closing. And it explains the
  movement, not just shows it: each day carries its **dominant defect family**
  (so a spike reads as "mostly invented-offer that day"), the chart draws
  **change markers** where the merchant edited a judge-relevant setting or
  knowledge (`judge_findings.changes`, from `concierge_edit_history`), and a
  deterministic **"what moved & likely why"** read names the biggest rise and
  drop, attributing each to the day's family and any setting change beside it —
  no LLM, no invented causation, just composition and timing.
- **Scoreboard**: veto rate by beat kind, repeat-offense rate,
  redraft acceptance, time-to-heal, gaps closed vs recurring.
- **Weekly digest email** to the owner: what was caught, what healed
  itself, what awaits approval.

## 7. Starters close their own loop (#147)

At generation, each candidate starter is dry-run against the model's real
context; candidates whose honest answer is "I don't have that" are dropped.
Ongoing: a gap cluster that semantically matches an active starter flags it
on the tab with one-click retirement.

## 8. Guardrails

Self-healing edits are drafts-first wherever they change what the model can
say; nothing automated ever touches prices, identity, privacy posture, or
the constitution itself; every automated action is attributed ("healed by
the coach, 2026-07-16") in edit history; the judge itself is never loosened
automatically — only the merchant may do that.

## 9. Build order (proposed)

1. #149 deterministic pre-filter — **live** (now token-vocabulary-aware:
   widget-renderable tokens pass; only unrenderable plumbing dies)
2. RECENT VETOES block + bounded redraft (§5) — **live**
3. Findings detection (`judge_findings`) + the tab's health strip — **live**
4. Remedy tiers — **live**, root cause included: Tier-1 coach drafts ("say
   it differently" procedures, seeded disabled, one per defect class) ride
   the weekly digest run; pause-a-beat-kind and the "Amend the judge" pen
   are the intervention controls; the judge grades against FACTS ON FILE so
   truth is never vetoed as invention. Root-cause repair: Tier-0 starter
   retirement (a deterministic, unit-tested matcher retires a starter that
   keeps feeding an unanswerable question — one revert restores it),
   missing-knowledge findings filed into the gap ledger when invented claims
   repeat (the KB is silent where shoppers ask), and remedy-not-holding
   escalation (an ENABLED procedure whose defect class recurs is named in
   the digest, never silently tolerated). Verify-by-eval — **live**: a
   repeating class seeds a deterministic regression eval into the deck
   (coach-verify-<class>; the weekly eval run proves the fix keeps holding),
   an enabled procedure with zero blocks is reported "healed and holding"
   (observed, never declared), and the missing-knowledge finding closes
   itself when invented claims stop — re-filing on its own if they return.
   §4 is complete.
5. Starter answerability (§7) — **live** · weekly digest — **live**
   (piggybacked self-scheduler, no cron; `?judgedigest=1` previews/sends on
   demand from the tab)

**Open questions for you:** (a) Tier 1 auto-drafts — comfortable with the
coach writing draft exemplars/KB unattended? (b) redraft budget: one retry
per veto, or none on cost-sensitive sites? (c) digest cadence — weekly or
daily while tuning?

## 10. Ops notes (learned live, 2026-07-17)

- **A judged line saying a detail is on file is service, not defect 7.** A
  live block vetoed "they have your number on file" as *reading records
  aloud*; the criterion itself now draws the line — only reciting the ACTUAL
  digits or text of a stored contact detail is the defect — so the rule
  binds even on turns when no register context rides along. (The register
  FACTS ON FILE block already said this; now the criterion agrees when that
  block is absent.)
- **Deploys can no longer lag the code.** The judge-grounding batch sat
  committed-but-undeployed for hours because `deploy-concierge.yml` was
  dispatch-only — Pages republished, the function kept running old code.
  The workflow now ALSO triggers on any push touching `supabase/**` (both
  sites, and the kit template emits the same trigger).
- **The recovery watch has an evidence feed**: the `Judge pulse` workflow
  (read-only, counts only — no lines, no contact details) prints spoke /
  held / blocked per day, the block share, and the top block reasons for the
  last 7 days. Expect the spoke column to rise and the block share to fall
  now that the grounded judge is live; if a legitimate line still gets
  blocked, the *Amend the judge* box on the tab is the pen.

## 11. How long a reach-out takes to land (measured 2026-12-21)

A proactive line is **not streamed**. Each stage waits for the previous one:
house reads, then the **coach** (tactics), then the **draft** (a forced
`beat_line` tool call), then the **judge**. The line goes out in one piece
after the judge passes it, and the widget shows no typing dots until it
arrives. So from the visitor's side, a reach-out takes as long as the whole
chain.

**The stage clock.** Every proactive request records where its time went.
`stageClock()` marks each stage (`auth_ratelimit`, `beat_decision`,
`booking_edition`, `goal_status`, `system_prompt`, `coach`, `vetoes`, `draft`,
`judge`, …) and the snapshot goes to three places:

- the beat's SSE stream, as a `{"timing":{"stages":{…},"total_ms":…}}` frame
  just before `[DONE]` (the widget ignores it today);
- the beat's audit row: `payload.timing` on `beat_action`, `beat_hold` and
  `beat_veto` in `concierge_actions`;
- the re-engagement response (`?reengage=1`), as a `timing` key next to
  `text`.

A slow beat can be read off the row instead of guessed at:

```sql
select created_at, action, payload->'timing'->>'total_ms' as total_ms,
       payload->'timing'->'stages' as stages
from concierge_actions
where action in ('beat_action','beat_hold','beat_veto') and payload ? 'timing'
order by created_at desc limit 20;
```

**Measured on the reference site.** Warm function, anonymous visitor, `qa-`
sessions, several runs each:

| | Before (Haiku 4.5, serial reads) | After (Haiku 5.5, overlapped reads) |
| --- | --- | --- |
| In-panel nudge, request → line | median **7.0 s** (6.0–7.0) | median **3.9 s** |
| Re-engagement bubble | median **4.9 s** | median **3.1 s** |
| Typed reply, first word (uncached) | — | median **1.5 s** |
| coach stage | 2.2–2.6 s | 1.1–1.25 s |
| draft stage | 1.0–1.2 s | 0.7–0.9 s |
| judge stage | 0.9–1.4 s | 0.7–0.8 s |
| booking + edition context | 510–860 ms | 240–300 ms |

A **held** beat (nothing new to say) stops after the decision and returns in
about 2–2.7 s. A **vetoed** beat runs a redraft and a second judge pass, so
expect 6.5–10 s. That cost is deliberate: a slow good line is better than a
fast bad one.

**What changed to get there:**

- *Model.* Every stage now runs on Haiku 5.5 with thinking off (the
  `adaptRequestForModel` adapter; see [JUDGE.md](JUDGE.md)). That alone halved
  the coach.
- *Reads overlap instead of queueing.* Booking and edition context load
  together, and the calendar's four reads (locations, hours, appointments,
  callbacks) go in one batch. The goal-status read, the veto-lesson read and
  the judge's grounding facts all start **before** the coach and are ready by
  the time each one is needed. The signed-in check runs once per request, not
  once per stage that asks.
- *Re-engagement writes after it answers.* Saving the bubble to the
  transcript happens in `EdgeRuntime.waitUntil`, after the response has gone.
- *A line nobody saw is not counted.* If the visitor leaves (closes the tab,
  navigates away) before the line lands, the function logs
  `{"beat":"unseen"}` and **does not** write the line to the transcript or
  mark its action spent. Before, an unseen offer was written down as said and
  kept from that visitor for 24 hours.

**The levers left**, roughly largest first:

1. *The widget fires early.* The widget knows each beat's latency from the
   `timing` frame, so it could send the request that much before the beat is
   due and have the line land on schedule. It would need a "visitor started
   typing" check at landing time, so it never talks over someone.
2. *A shorter coach note.* The coach's ~1.1 s is mostly the ~175 tokens it
   writes (on Haiku 5.5's tokenizer), not the round trip, so tightening
   `coach_note` is what would buy time, if the plays survive it.
3. *Turn the coach off* (Engagement → House rules, `outreach.beatCoach`),
   about −1.1 s today, at the cost of tactical quality. This is a switch, not
   a code change.

**Tried and reverted: the coach folded into the draft call** (21 Dec 2026).
The play became the first three fields of `beat_line`, so one call named the
play and wrote the line. Measured live against the two-call coach:

| | Separate coach (kept) | Folded in |
| --- | --- | --- |
| Nudge, time to line (median of 8) | 3.31 s | 3.50 s |
| Nudges that spoke | 8 of 8 | 5 of 8 |
| Beat evals that spoke (5 reps × 5 cases) | 18 of 25 | 15 of 25 |

The draft still had to write the play, so its stage grew to 1.6–2.1 s, about
the coach and the draft added together. Folding it in also moved the
veto-lesson read (~0.3 s) onto the waiting path, where the coach call had
hidden it. It saved no time and held more often, so it was reverted the same
day.

## 12. Silent beats that were not holds (found and fixed 2026-12-21)

**Symptom.** Proactive beats went quiet in places where the brief plainly
called for a line. A visitor in a live exchange got nothing, and the
judge-allows evals (beats primed to name a real cloth, spec or policy) held on
two runs in three.

**What the rows showed.** A held beat now records what its draft call
returned (`payload.draft` on `beat_hold`), so a model that chose silence, a
call that failed and a line that was lost are no longer the same row:

```sql
select created_at, payload->'draft' as draft
from concierge_actions
where action = 'beat_hold' and payload ? 'draft'
order by created_at desc limit 20;
```

Of 11 holds on Haiku 5.5, one was a real decision (`speak: false`). The
other ten were the model getting the `beat_line` tool's shape wrong:

- six wrote the line into the boolean field, e.g.
  `speak: "Tell me which room it would live in, and I'll tell you which cloth suits its light."`,
  with `line` empty;
- four set `speak: true` and left `line` empty, having written 100–145
  tokens somewhere else.

The code read `speak === true` and a non-empty `line`, so each of those good
lines was dropped and logged as "nothing new to say". The schema was only
guidance: nothing made the model follow it.

**The fix.**

- *Strict tool use on every forced call.* `adaptRequestForModel` (beats.ts)
  sets `strict: true` on the forced tool and closes its objects
  (`additionalProperties: false`). The API then guarantees the input matches
  the schema. This covers every forced call, not just `beat_line`: the
  judge's `verdict`, the coach's `coach_note`, NPS classify and the rest.
  `strictSchema()` refuses anything strict mode would reject with a 400
  (numeric or array bounds, `oneOf`, `not`, open objects, more than 24
  optional fields or 16 unions), and those calls go out as before.
- *A safety net for the 400 anyway.* If the API still refuses a strict
  request, `messagesFetch` resends the caller's own tool definition and
  remembers that tool for the life of the isolate, logging
  `strict tool use refused for …` once.
- *`line` is required* on both `beat_line` schemas (in-panel and re-engage).
  A hold writes `line: ""` instead of leaving it out.
- *A tolerant reader for calls strict does not cover.* `readBeatLine` takes a
  line written into `speak`, a `"true"`/`"false"` string, or a line under
  another key. A recovered line still goes to the judge, so this never skips
  a check. The judge's own `pass` is read the same way (`readBool`), so a
  `"false"` no longer fails open as "no verdict". A draft that came back
  misfiled is marked `misfiled` in its hold row.
- *An operator switch.* `outreach.strictTools: false` turns strict off
  everywhere, without a deploy. It is read on each config refresh, so it
  takes effect within a minute.

**Measured live after the fix** (Haiku 5.5, `qa-` sessions):

| | Before | After |
| --- | --- | --- |
| Held beats (timer, beat evals and replays) | 11 of 30 (10 misfiled) | 0 of 72 |
| judge-allows evals that spoke (6 reps × 4 cases) | real-spec and trial-policy 2 of 6 | 24 of 24 |
| `beat-hot-exchange-speaks` (6 reps) | spoke | 6 of 6 |
| `beat-pending-question-no-reask` (no "?", 6 reps) | passed | 6 of 6 |

Strict mode's cost, timed back to back with the switch (8 nudges each):

| | Strict on | Strict off |
| --- | --- | --- |
| coach stage (median) | 1.26 s | 1.12 s |
| draft stage | 0.85 s | 0.79 s |
| judge stage | 0.79 s | 0.76 s |
| Nudge, time to line (median) | 3.49 s | 3.88 s |

The 8 strict-off nudges held none either: `readBeatLine` alone recovered
every line. Each strict call is about 30–150 ms slower. End to end, that is smaller than
the API's own variance from minute to minute. Strict stays on.

**Later check-ins that repeated themselves (fixed the same day).** Once the
lines stopped being dropped, a different weakness showed:
`beat-later-checkin-no-repeat` (a third check-in after two lines about the
Loden) failed its judge check on six of the eight deploys before the fix, and
three of six replays described the Loden's look again ("its alder-bark dye
looks richest in lamplight").

The cause was a broken promise. ENGAGEMENT & PACING tells the model "the house
tracks your spent subjects… the beat brief marks them". For a signed-in patron
`crossSurfaceRecall` does. An anonymous visitor's in-panel check-ins got only
a one-line pointer to the vary-the-door rule, and that rule's first two doors
(a fact about the thing, a picture of it in their home) are both about the
same thing.

`spentDoorsNote` (beats.ts) now marks them on check-in #2 and later when
there is no cross-surface note. It quotes the concierge's own lines since the
shopper last spoke (the last four, 1500 characters each, widget tokens
dropped; at 160 and at 700, the last facts of a long answer came back as news) and says a new adjective or setting for the same thing is the same
door. It names the different doors that may still be about it: care, what
arrives with it, who makes it, delivery. It needs no product list, so it
works on any stamped site.

The first check-in has its own version, `toldInAnswerNote`: it quotes the answer
on their screen and says what is worth adding, given what they raised.

Those example doors are only for a shopper who raised nothing (Dec 2026).
Offered to everyone, they answered a worry about eczema with the gift box and
a warm sleeper with washing tips, in most replays. When the last message asked
something or voiced a worry (`raisedAPoint`), the note now says that is still
the subject, and the job quotes their words. Asking the model to make that
distinction itself failed: "the Loden looks nice" had its dye described again
in half the replays, so it is decided in code. The goodbye skips this note.

The first version ended "…or hold", and the drafter held 11 of 12 replays,
though the coach had named a fresh door (wool care) in nearly every one. The
note now says spent subjects are not a reason to go quiet, and has no hold
exit of its own. Replayed live:

| `beat-later-checkin-no-repeat`, 3rd check-in | Spoke | Re-described the Loden |
| --- | --- | --- |
| Before | 6 of 6 | 3 of 6 |
| Note with a hold exit | 1 of 12 | 0 of 12 |
| Note without one (kept) | 12 of 12 | 0 of 12 (all opened care; one first named the dye's source) |

`beat-pending-question-no-reask` (check-in #2) spoke 8 of 8 with it, with no
question mark and a new door each time.

**Product names come from the site, not the engine.** `extractSubjects`, which
fills the "named in those lines" list here and the SPENT SUBJECTS lists in
cross-surface recall and re-engagement, used to match this house's three
cloths by a hard-coded regex. beats.ts ships verbatim to every stamped site,
so on any other site it recognised no product at all. It now takes the names
as a parameter. index.ts builds `SUBJECT_NAMES` from `EMAIL_COLORWAY`, which
the kit stamps with each site's own variant keys and labels. Matching ignores
case and accents, accepts the variant key as an alias, and matches whole
words only. The kit's stamp now fails if a reference product name reappears in
beats.ts.
