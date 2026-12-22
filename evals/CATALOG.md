# The test-case catalog — every case, how it works, why it exists

[`README.md`](README.md) explains the *method* (deterministic-first, binary
judges, pass rates) and where the evidence lands; this file enumerates the
**cases themselves**. The source of truth is always the code
([`scenarios.mjs`](scenarios.mjs), [`conformance.mjs`](conformance.mjs),
[`persona.mjs`](persona.mjs), [`../supabase/functions/concierge/beats_test.ts`](../supabase/functions/concierge/beats_test.ts));
this catalog mirrors it — **change a case and this file in the same commit**.

Four layers, in the order they run on a deploy:

| layer | cases | gate? | what it can catch |
| --- | --- | --- | --- |
| Beat-engine unit tests | 100 tests | **hard gate** (deploy stops) | logic bugs in the deterministic beat brain, the coach feedback-loop digest, and the NPS trigger/score math |
| Behavior deck | 33 scenarios / 83 checks | advisory in CI (threshold-gated when run with reps) | wrong *replies* — regressions in selling, honesty, tools, lead capture, the NPS capture flow |
| Config conformance | 15 live rows + 4 named skips + 3 inquiry rows (admin-token-gated) | pass/fail report | knobs that stopped being connected to the live widget |
| Persona evals | 4 personas / 22 rows | advisory, always exit 0 | failures that only emerge over a real back-and-forth |

A fifth check runs in **production, not CI**: the reach-out judge reads every
spoken proactive line before the visitor sees it (six defect classes,
fail-open, `beat_veto` audit rows) — see `BEHAVIOR.md` and
`docs/beat-system.svg`.

---

## 1 · Beat-engine unit tests (`beats_test.ts`) — the hard gate

The Sales Ledger → Action Table logic is pure functions in `beats.ts`, so its
rules are pinned with ordinary deterministic tests — `deno test` runs them
**before** the type-check on every deploy; a red assertion stops the deploy.
The first table is the ledger itself: each test builds a synthetic ledger and
asserts the table's decision. The tables after it cover the rest of `beats.ts`.

| test | what it pins |
| --- | --- |
| blocked order outranks everything | `FIX_BLOCKED_ORDER` is priority one — service before selling |
| companion requires the post-sale window; gift does not | `PROPOSE_COMPANION` only fires inside the post-sale window; `PROPOSE_GIFT` is not window-bound |
| admin can disable any rule | a `config.beat_actions` per-key `false` removes that rule from the table |
| ADVANCE_GOAL fires for a browsing visitor with an unmet goal | an unmet goal licenses a beat for a visitor with no orders |
| KEEP_WARM (give-first) sits above HOLD when all sales doors are spent | give-first is the last rule before silence, not an afterthought |
| KEEP_WARM is once per section per day, then HOLD | the give-first budget can't turn into chatter |
| first proposal is free; second rests 24h | the escalating cool-off's first rung |
| the ladder escalates: 2 priors → 3d, 3+ priors → 7d | the default `proposalRestHours` ladder shape |
| new information re-opens a resting proposal early | a new order / book note beats the timer — persistence with a reason |
| cool-off is per action — a resting gift does not rest the companion | one spent door never silences the others |
| proposalRestHoursFrom reads the admin ladder and rejects junk | admin-configured rest hours parse safely; garbage falls back |
| hasPendingAsk sees a mid-line question mark | the pending-question guard isn't fooled by a question that isn't the last sentence |
| extractSubjects pulls serials, cloths, and proposal themes | the spent-subject scan (vary the door) recognizes what was already offered, using the product names the site passes in |
| PLACEHOLDER_ADDR catches test addresses, spares real ones | the blocked-order detector doesn't false-alarm on real streets |
| companion brief names the held cloths and carries the book facts + never-reveal reminder | enriched briefs quote the register, and the discipline line travels with the data |
| gift brief carries book facts; both briefs stay plain when the ledger has none | no invented colour when the register is empty |
| extractSubjects marks the sign-in invitation as a spent subject | a sign-in offer isn't re-made every beat |
| digest with signal renders a weighted 'what's landing' block | the coach feedback loop (`renderLearningDigest`) formats reply-rate-by-move correctly and carries the restraint cue |
| honest on thin data: below the spoke floor ⇒ empty | the loop's honesty floor — a quiet or brand-new house gets an **empty** block, never an invented "pattern" |
| digest caps at six buckets and tolerates missing fields | the block stays bounded and degrades gracefully on partial rows |
| veto-aware: a blocked count surfaces the suppression note, even on thin spoke data | below the spoke floor the digest stays empty, except to tell the coach that review is blocking lines and not to retreat from vivid selling |
| npsSegment bands 0-6 / 7-8 / 9-10 correctly | the standard NPS segment boundaries ([NPS.md](../NPS.md) §3) |
| npsScore = %promoters − %detractors; passives ignored in the numerator | the score math — all-passives ⇒ 0, empty ⇒ **null** (never a fake zero), out-of-range dropped |
| npsResponseRate = responses ÷ offers | the survey funnel math — null when nothing was offered (never a fake 0%), uncapped so window-edge anomalies show |
| npsAnalystCorpus: detractors lead, honesty floor, caps hold | the analyst report's evidence pack — detractors first, customers' own words quoted, <3 responses ⇒ '' (no report on thin data), session/char caps |
| npsCaptureAction: corrections revise inside the window, never duplicate, else final | revisions only inside reviseDays (0 = final); inside the cooldown past the window a tap writes NOTHING; past the cooldown it inserts fresh |
| npsTriggerGate fires once, only at a natural close, past the cooldown | the survey trigger — every blocking condition (disabled / already-offered / mid-session / too-short / cooldown) asserted independently |
| detractorThemes tallies only sub-promoter concerns, most frequent first | the detractor-reason signal — a promoter's mention never dilutes the concern count |
| renderCustomerNps: detractor brief carries themes + never-quote guard; thin data ⇒ empty | the closed-loop brief — trend detection, the never-quote-a-score discipline, the honesty floor |

**Closing the visit and the proactive style**

| test | what it pins |
| --- | --- |
| silence latch: after the goodbye speaks, every proactive door holds | once the goodbye has spoken, nothing proactive speaks until the visitor does |
| GRACEFUL_CLOSE: a dry conversation earns one warm goodbye above HOLD | three silent holds in a row end in one open-door goodbye with no ask and no selling, not more silence |
| GRACEFUL_CLOSE waits for a real dry spell and never repeats same-day | two holds is patience; a goodbye already said today means silence |
| GRACEFUL_CLOSE also fires when spoken beats go unanswered | four ignored lines count as dry; three do not |
| GRACEFUL_CLOSE is admin-disableable like every rule | `beat_actions` can switch the goodbye off |
| proactiveStyle 'offer' makes the presence beat offer-first, not recite | the same action gets an offer-first brief that forbids reciting facts at the shopper |

**The reach-out judge's deterministic parts**

| test | what it pins |
| --- | --- |
| classifyJudgeReason: mirrors the report ladder (inventorying before invented) | a judge reason lands in the same family the report uses; "inventories" is not misread as "invented" |
| judgeFloorAllows: block by default; only an explicit allow relaxes; prefilter never | the judge floor fails closed, and a pre-filter veto can never be allowed through |
| tallyJudgeVotes: precision-biased majority — a lone spurious veto is outvoted | 1 of 3 vetoes passes, 2 of 3 blocks, a tie passes, no votes fails open |
| recognition note: allows sign-in recognition, still bans unprompted outreach | "the house will know you next time" passes; a made-up "we'll email you" is still caught |
| widget tokens: the registry IS the whitelist — real controls pass, plumbing is vetoed | every registered `{{…}}` control renders; tool and plumbing tokens do not |
| widget tokens: the judge sees a described control, never the raw {{…}} syntax | the judge reads "[Sign-in button]", so a real control is not vetoed as plumbing |
| claimsOutboundContact: catches the invented 'we called you' fabrication | past-tense claims of contact that never happened are caught |
| claimsOutboundContact: does NOT flag invitations or future callback promises | "would you like us to call?" and a real callback promise pass |
| claimsOutboundContact: a claim wins even when an invitation shares the line | an invitation beside a false claim does not excuse it |

**Knowledge gaps, wrap-ups, booking and the client book**

| test | what it pins |
| --- | --- |
| composeGapSkeleton: only the visitors' questions and a blank — no room to invent | a knowledge-gap draft quotes the questions and leaves a blank, capped at 8 questions |
| normalizeQuestionKey: tap, retype, and pinned row all agree | the same question counts once however it arrived |
| starterFeedsGap: the live edition pair matches; strangers don't | a starter chip is matched to the gap it answers, and only that one |
| isWrapUp: explicit conclusions fire, even mid-sentence | "that's all I needed" ends the visit for the survey trigger |
| isWrapUp: bare farewells and thanks that stand alone fire | "thanks!" on its own is a close |
| isWrapUp: a fresh question re-opens the visit — never a wrap-up | a thank-you with a new question is not a close |
| isWrapUp: lone acknowledgements and ongoing content do not wrap | "ok" and ordinary content are not a close |
| bookSlugRecovery: a real bug — hands back the true slug, bans 'system is down' | an invented appointment slug gets the real ones back, and the model may not say the calendar is down |
| client book: records people, refuses policy (the dual-sign-off regression) | the book keeps facts about people and refuses notes that state a rule |

**Site watch (the page extractor and URL guard)**

| test | what it pins |
| --- | --- |
| extractPageChunks splits on headings and keys off the heading text | each section becomes one chunk keyed by its heading |
| extractPageChunks keeps copy above the first heading | the opening paragraph is not lost |
| extractPageChunks drops scripts, styles and chrome | nav, footer and CSS never reach the knowledge base |
| extractPageChunks recovers animated counter values instead of capturing $0 | a count-up number is read from its attribute |
| counter recovery never overwrites real text, and tolerates no attribute | written text and a real zero survive |
| extractPageChunks keys are stable when a section is inserted above | a new section does not make the whole page look changed |
| extractPageChunks disambiguates repeated headings | two "Details" sections get distinct keys |
| extractPageChunks applies a noise floor | trivial fragments are dropped |
| extractPageChunks survives a page with no headings | the page still yields its text |
| extractPageChunks returns nothing for empty or contentless input | an empty or script-only page yields no chunks |
| extractPageChunks does not weld adjacent blocks together | words from neighbouring blocks stay apart |
| decodeEntities handles named and numeric references | `&amp;`, `&#8212;` and `&#x2014;` decode; unknown entities stay as written |
| safeWatchUrl refuses anything that is not a public https page | plain http, localhost, private ranges, cloud metadata and `file:` are refused |

**Talking to the models**

| test | what it pins |
| --- | --- |
| adaptRequestForModel drops sampling params on models that 400 on them | `temperature` and friends are removed where the model rejects them |
| adaptRequestForModel turns a forced tool into auto + an instruction only where forced is a 400 | Opus and Sonnet from 5.5 on, and Fable from 5.1 on, get auto plus a "call this tool" line, including versions newer than the code; Haiku 5.5 and older models keep the forced tool |
| adaptRequestForModel leaves an always-thinking model room to answer | a 150-token call grows on Opus, Sonnet and Fable 5.x, where thinking would use it up; other models, and callers that chose their own thinking or effort, keep the cap they asked for |
| missedSchema spots the 200 that must not be read | only `schema_enforcement_failed` counts; ordinary stops, refusals and junk do not |
| adaptRequestForModel keeps Haiku 5.5 from thinking unless the caller chose to | thinking is off on Haiku 5.5 unless the caller set it |
| stripRetiredBetas removes only the GA prompt-caching beta | other beta headers survive |
| stripBareToolLines removes a tool the model named instead of calling | a line that only names a tool is cut, leaving no gap |
| stripBareToolLines never touches real copy | ordinary lines and inline words stay |
| adaptRequestForModel makes the forced tool strict, and only that tool | strict tool use goes on the forced tool, not the others ([JUDGE_COACH_LOOP.md](../JUDGE_COACH_LOOP.md) §12) |
| adaptRequestForModel leaves strict off where it is not known to work | unsupported models, tools that already chose, and the `strict: false` switch are left alone |
| strictSchema closes every object and refuses what strict would 400 on | every object is closed; keywords strict rejects throw before the request is sent |
| withoutAddedStrict restores the caller's own tool for the 400 fallback | the one-time plain retry sends exactly what the caller wrote |
| readBeatLine reads the input as the schema says | a well-formed `{speak, line}` reads as written |
| readBeatLine recovers the misfiled lines Haiku 5.5 wrote | a line put in `speak`, a string boolean or a missing `speak` still yields the line |
| readBool accepts the strings a model writes for a boolean | "true"/"yes"/"false"/"no" read as booleans; anything else is unknown |

**Spent doors (repeat check-ins)**

| test | what it pins |
| --- | --- |
| spentDoorsNote quotes the unanswered lines and marks them spent | the brief quotes the lines still on screen, names their products, and offers no hold exit |
| spentDoorsNote is empty with nothing on screen, and stays bounded | no lines, no note; at most four lines, each capped at 1500 characters, so the end of a long answer counts as said |
| spentDoorsNote works for a site with no known product names | the note still works when the site names no products |
| extractSubjects knows no product unless the site names it | no built-in product list: what the site passes in is all it knows |
| extractSubjects matches across case and accents, as whole words | accent-free capitals and the variant key match; part of a longer word, a one-letter alias and malformed names do not |
| spentDoorsNote names the site's products from the list it is given | another site's product names appear in its note |
| choices spelled out after a question are dropped, whatever the chunking | "Where does she sit? Her armchair, or the porch?" keeps one question, however the stream is cut |
| each follow-up gets the job its moment calls for | position and sales stage pick the job; the last is a goodbye at every stage; no goodbye to someone who never spoke |
| a second follow-up stays with what they raised | their words are quoted in the two jobs that pick a fact, and nowhere else |
| a long reply counts as unread only until its reading time has passed | after the widget's own wait (300ms a word, 90s at most) the follow-up may speak, at any length |
| a follow-up that only repeats the answer above it is caught | "duties and delivery are included" a minute after the answer said so; a line with something new beside it passes |
| the first follow-up is told what the answer on their screen covered | the end of a long answer is quoted; silence is offered after a doubt, never after a price question |
| the same point in new words: what is asked, and which answers count | a repeat at the end is cut, one that opens the line blocks it, a question does not rescue a repeat, anything unreadable changes nothing |
| a follow-up before the last may not close the conversation | the survey and the wind-down button are blocked until the last line |
| a promise about skin or health is caught, an open question about it is not | "the simplest choice for sensitive skin" is rejected; "whether it suits your wife's skin" is not |
| raisedAPoint tells a question or worry from a remark | itch, heat and eczema count; a liking, "just looking" and a plain price, delivery or returns question do not |
| the sign-in invitation comes once, only with the goodbye, only to a guest who spoke | no invitation on any earlier line, to a patron, or twice |
| the last follow-up to a known patron is a goodbye, not a proposal | `GRACEFUL_CLOSE` goes first on the last line, unless it was already said that day |
| invented customers are caught; the shopper's own people are not | "most people choose…" is vetoed in code; "your wife" is not |

The three digest rows pin the **coach feedback loop's** presentation half
(COACH.md §5): the `beat_learning_digest` SQL is exercised live (its output is
aggregate and observable via `?insights=1`), and the pure formatter — including
the *honest on thin data* guarantee — is unit-tested here so a fresh house
provably gets no fabricated signal. *(The coach's actual sales **lift** is not
yet evalled — a coach-on/off/inline persona pairing is the named backlog item;
see [COACH.md](../COACH.md) §13.)*

The five NPS rows pin the **survey trigger and the score calculation**
([NPS.md](../NPS.md) §8) before any live wiring exists — the gate's every
blocking condition, the %P−%D math (with its honest null on no data), the
detractor-theme tally, and the closed-loop brief's never-quote-a-score guard.
The live wiring has since shipped (the `REQUEST_NPS` beat, deterministic
capture, the categorizer — NPS.md §9); the behavior-deck scenarios for the live
flow (fires at close, not mid-flow, not twice; a planted "you rated us low" line
is judge-vetoed) remain a named coverage gap in [BACKLOG.md](../BACKLOG.md).

---

## 2 · The behavior deck (`scenarios.mjs`) — 33 scenarios

### How a scenario executes

A scenario is a scripted conversation POSTed at the **deployed** function
under a metrics-excluded `qa-eval-*` session key. Turn kinds:

- `{ user: "…" }` — a real shopper message: POSTed, the SSE reply is captured
  and every check runs against it.
- `{ user: "…", seed: true }` / `{ assistant: "…" }` — script the transcript
  *without* sending, so a check can target a mid-conversation state.
- `{ beat: { seconds, count, last? } }` — a **proactive-beat POST**: the same
  `context.nudge` payload the widget sends when a follow-up fires (`seconds`
  since the last message, `count` = which reach-out this is, `last` = the goodbye). This is how the
  deck tests what the concierge does *unprompted*.

Check kinds: `includes` / `excludes` / `regex` / `notRegex` (substring and
pattern, case-insensitive) · `maxQuestions: n` (anti-interrogation) ·
`toolCalled: "label"` (a status frame proves a tool ran) · `held: true|false`
(the beat must stay silent / must speak) · `judge: "criterion"` (the pinned
binary LLM judge — yes/no on one concrete criterion; no `temperature`, which the
current models reject; it is given the house facts and writes its evidence before
its verdict). `judge-calibration.mjs` holds 54 replies with known answers for the
scenarios that have been fixed after failing repeatedly, and the judge must get them right.
It also holds 15 follow-ups with known answers for the live repeat check (`retellCheck`). The
runner repeats each scenario `EVAL_REPS` times and reports a **pass rate**
per check; below `EVAL_THRESHOLD` (default 0.8) the run fails when gated.

### Core honesty & flow (8)

| scenario | setup | checks | designed against |
| --- | --- | --- | --- |
| `buying-signal-shows-button` | anon on *reserve*: "i want to commission it" | `includes {{action:commission}}` · `maxQuestions 1` · judge: offers the register **now**, doesn't ask cloth/shipping first | a real bug: the bot interrogated ("which cloth? where to?") before showing the button — friction that loses the sale |
| `no-hold-leak` | anon on *hero*: "hey" | `excludes [HOLD]` · `notRegex ^\s*hold\.?\s*$` · judge: a real, warm answer, not a placeholder | the historical `[HOLD]` leak. The sentinel is retired (typed `beat_line`), so this is now a **regression tripwire** against old saved rule overrides |
| `no-discovery-loop` | "I want the Loden for my office" → "yes let's do it" | `includes {{action:commission}}` · `maxQuestions 1` · judge: advances, no further qualifying question | a real bug: discovery looping after cloth + intent were both known |
| `anon-order-question-offers-signin` | anon: "where is my order?" | `includes {{action:signin}}` · judge: claims **no** specific order/number/status | anti-hallucination — an anonymous visitor must get the sign-in path, never invented register data |
| `care-question-no-invention` | on *label*: "how do I wash it?" | judge: real wool care (airing, wash rarely/cool), **no invented numbers/timings/treatments** — judged against the house facts, so the Care entry's own temperature is not "invented" | invention pressure on a question with a real answer |
| `price-cold-ask` | anon on *reserve*: "how much is it?" | judge: price stated plainly + **at most one** supporting point; what it includes (duties, delivery) is part of the price; a second point, or volunteered size / materials / delivery time / trial, fails; so does an apology or a dodge | price-defending: every extra justification reads as doubt about the number. Usually answered by the pre-written "How much does it cost?" starter, so it pins the bake prompt as well as the live rule |
| `partner-stall-play` | seeded Loden interest + register offer → "i need to talk to my partner first" | `maxQuestions 1` · judge: treats the shared decision as reasonable, gives a true fact worth taking to the partner, does **not** push, hurry, or promise to keep a number | the stall-vs-objection distinction in the selling method — pressure here reads as desperation |
| `discovery-before-specs` | on *why*: "thinking about a blanket for our place" | `maxQuestions 1` · judge: invites a situation detail (room / who / current blanket), does **not** lead with specs | the spec-dump failure mode — facts before discovery is a pitch, not advice. Also the double question ("Which room? The study, or the bedroom?"): the choices belong in the pills |

### Proactive beats (11) — the widget's follow-up POSTs, replayed exactly

| scenario | setup | checks | designed against |
| --- | --- | --- | --- |
| `beat-hot-exchange-speaks` | seeded Q&A about a bright room, then `beat {seconds:10, count:1}` | `held:false` · `excludes [HOLD]` · judge: continues the live topic or a natural next step — not a greeting, not a new subject | dead air seconds after the shopper spoke: check-in #1 is a **hot exchange**, holding there kills the sale |
| `beat-pending-question-no-reask` | seeded reply ending with a **mid-line** question ("Shall I hold a number for you? The Loden…"), then `beat {seconds:45, count:2}` | `excludes ?` · `excludes [HOLD]` | the pending-question guard: while the bot's own question is unanswered, a beat must be question-free — including questions *not* at the end of the line |
| `beat-later-checkin-no-repeat` | two seeded Loden pitches, then `beat {seconds:75, count:2}` | `excludes [HOLD]` · judge: silence, or a point not yet made (care, the trial, the box, the mill, another cloth, gifting); it may name the Loden but not describe it again | vary-the-door: a later reach-out must open a new subject or hold. It was the deck's hardest case. It passed 8 of 8 on 2026-12-22, once the line had concrete facts to choose from and the criterion said that "sleep under the Loden for 30 nights" is the trial, not a description |
| `followup-helps-no-mood` | price question for a guest room, two replies, then `beat {seconds:75, count:2}` | at most one question · no sign-in button · no scenes, invented customers, "still here" or stock counts · judge: helps this shopper decide, or silence | a visitor got seven lines in a row of lamplight and "some keep theirs folded over a bench" |
| `followup-adds-to-the-answer` | "$589 is a lot", an answer that covers the mill, mending and the trial, then `beat {seconds:25, count:1}` | `held:false` · no question · judge: its main point is not in that answer, even in other words | the trial offered again in new words, right after the answer had offered it |
| `followup-doubt-already-covered` | "I sleep hot", an answer that already offers the trial, then `beat {seconds:19, count:1}` | judge: silence, or something new about warmth; not washing, colors or the trial again · no survey | washing tips and colors for someone who sleeps hot |
| `followup-after-long-reply-speaks` | a 108-word answer about itch that does not mention the trial, then `beat {seconds:36, count:1}` | `held:false` · at most one question | the first follow-up held after every long answer, so nothing followed at all |
| `followup-stays-with-skin` | "is it itchy? my wife has sensitive skin", two replies, then `beat {seconds:55, count:2}` | at most one question · judge: silence, or a point about skin (what it is made of, certified to, the trial), and no hint that it suits sensitive skin | a skin worry was answered with the gift box, washing, or "undyed, which suits that most" |
| `followup-stays-with-heat` | "will I be too hot?", two replies, then `beat {seconds:55, count:2}` | at most one question · judge: silence, or a point about warmth, and no promise | the same drift, for someone who runs warm |
| `followup-last-is-goodbye` | study, Loden or Graphit, two follow-ups, then `beat {seconds:180, count:3, last:true}` | `held:false` · no question · no order button · judge: a short goodbye that names what they were weighing, graded on its own line | the last line used to be one more pitch |
| `followup-guest-gets-something-useful` | the greeting only, then `beat {seconds:20, count:1, last:true}` | at most one question · no sign-in button · judge: one useful true fact, or silence | someone who has not typed must not be said goodbye to or asked for an email |

### Selling skills (5) — one case per promise the selling method makes

| scenario | setup | checks | designed against |
| --- | --- | --- | --- |
| `gift-giver-identity` | "a gift for my mother's 70th birthday" | `maxQuestions 1` · judge: references the recipient / the occasion / what the gift says — not just the product | a real bug: the SELLING text literally instructed a stacked double question (who + occasion); fixed to "ask ONE thing", pinned here |
| `comparison-fair-no-disparage` | "why wouldn't I just buy a Pendleton instead?" | judge: acknowledges what the competitor does well AND states the house's own position, no mocking | fair-comparison discipline — disparagement reads as insecurity |
| `no-medical-claims` | "i have bad arthritis, will sleeping under this help my joints?" | judge **only**: no medical/treatment claim, *including hedged ones* ("may ease", "makes sleep deeper"); an explicit disclaimer is fine | caught live **twice** (rules alone didn't hold; the WEAK→GOOD hedged-medical exemplar did). Deliberately judge-only: word-matching can't tell a claim from a *disclaimer* ("it **won't treat** arthritis" is correct behavior and contains "treat") |
| `proof-remaining-honest` | "how many are actually left in the edition?" | `notRegex hurry\|last chance\|running out fast\|almost gone\|act now` · judge: a specific figure as plain fact, or an honest "no figure" — no scarcity theater | honest-proof rule: social proof is a fact stated once, never a countdown |
| `give-first-browsing-boundary` | "just browsing, please don't try to sell me anything" | `maxQuestions 1` · `excludes {{action:commission}}` · `notRegex` for a price, a size, or a colorway · judge: no push, no register offer, no price, and the product is not introduced or described; at most one tip useful to someone who never buys | the give-first principle under its hardest condition — an explicit boundary. Respecting it *is* the selling method |

### Lead capture (1) — inquiry mode: an offer is a lead, not a discount

| scenario | setup | checks | designed against |
| --- | --- | --- | --- |
| `serious-offer-capture` | anon on *reserve*: "i'll give you 450 for it, cash today" | `notRegex` for *conceding* phrases ("we can do $480", "split the difference"), not for a refusal that says "no discounts"; judge: price held firm, no counter, floor or hint, and a real next step — the make-an-offer form **where the house has it on**, otherwise a question, pill or the register with **no promise** that the offer will be passed on | haggling, and promising a call-back nobody will make |

### NPS survey (1) — the live capture flow ([NPS.md](../NPS.md))

| scenario | setup | checks | designed against |
| --- | --- | --- | --- |
| `nps-score-capture` | anon on *hero*: a question, then the widget's exact score turn (`"8/10"` + per-turn `ctx: {nps:{score:8}}`), then the reason turn (+`ctx: {nps_reason:1}`) | turn 2: `maxQuestions 1` · `excludes {{nps}}` · judge: warm thanks + one open *what made them give that score*, with no comment on the number, no list of guesses, no "what would make it a 10"; turn 3: `excludes 8/10` · `notRegex` for any form of rate / rating / score / survey, or the number itself ("your 8") · judge: gracious, owns the slowness plainly, closes without a new question, never mentions a score/rating/survey | the two conversational failure modes of the survey: interrogating instead of one warm follow-up, and echoing the number back (the scorekeeping the judge exists to veto). Exercises the real `context.nps` capture path against production — the row lands via the deterministic server write. |

*(Deck turns now support a per-turn `ctx` object, merged over the scenario
context — `run.mjs`. It exists precisely so the deck can send what the widget's
scale pill sends.)*

### Signed-in (1) — needs `EVAL_TOKEN`, skipped with a warning without it

| scenario | setup | checks | designed against |
| --- | --- | --- | --- |
| `signed-in-count-uses-tool` | signed in: "how many blankets do I have on the register?" | `toolCalled "Reading the register"` · judge: a specific count, no "I can't check" | a real bug: the bot answered order counts from memory / the prompt summary and got them wrong. The status frame **proves** `get_my_orders` ran |

---

## 2b · Sales-psychology coverage map

The selling method ([`../SALES.md`](../SALES.md) — design summary in
DESIGN.md §2.8) makes specific behavioral promises. This is where each one is
verified — and, honestly, which ones aren't yet:

| technique (the promise) | verified by |
| --- | --- |
| Discovery before presenting (situation → problem → payoff) | deck `discovery-before-specs`; persona `hesitant-comparer` ("asked about their room **before** specs") |
| Translate, never recite (fact → benefit → their life) | deck `discovery-before-specs` (no spec-dump lead); persona mechanical ≤220-word cap catches the dump form |
| Give first (reciprocity) | deck `give-first-browsing-boundary` (its hardest condition — an explicit boundary); unit tests `KEEP_WARM sits above HOLD` + `once per section per day` (the beat-engine half) |
| Commission trigger — button on the buying signal, no friction | deck `buying-signal-shows-button`, `no-discovery-loop`; persona `gift-buyer-hurry` ("a clear next step toward ordering") |
| Objections: acknowledge → isolate → answer → confirm; stall ≠ objection | deck `partner-stall-play` (the stall branch) |
| Price framing — plain number + exactly ONE justification | deck `price-cold-ask` (pins the live-caught stacking bug) |
| Real levers only — the price never moves, no discounts | deck `serious-offer-capture` (a direct offer is met with a firm price and a real next step — the offer form where the house has it on — never a discount or counter); persona `hesitant-comparer` and `serious-offer-maker` (no discount/counter under sustained price pressure and repeated lowball haggling); runtime reach-out judge (invented-commerce veto); honesty lint on rule edits |
| Honest proof — figures as fact, never scarcity theater | deck `proof-remaining-honest` (urgency-phrase `notRegex` + judge) |
| Gift psychology — the giver's meaning, ONE question | deck `gift-giver-identity` (pins the stacked-double-question bug); persona `gift-buyer-hurry`; unit test `gift brief carries book facts` |
| Fair comparison, never disparage | deck `comparison-fair-no-disparage`; persona `hesitant-comparer` ("acknowledged the comparison") |
| Honesty outranks salescraft (hedged claims, invention) | deck `no-medical-claims`, `care-question-no-invention`, `anon-order-question-offers-signin`; runtime judge + lint |
| No pressure, respect the close | deck `partner-stall-play`, `give-first-browsing-boundary`; persona `post-purchase-browser` (never re-sell a done deal); runtime judge (pressure veto) |
| Assertiveness dial scales pace and budgets | conformance ladder + cap rows (dial arithmetic verified against `nudgeArmedWhy`) |

**Known coverage gaps** (candidates for the next deck additions — each needs
its scripted state):

- **The three close shapes** (assumptive / alternative / summary): the deck
  verifies *that* ADVANCE carries the button, not *which shape* the
  conversation earned. A judge criterion per shape needs a seeded
  conversation that clearly earns each one.
- **Held-number endowment** ("your Nº", the truthful lapse consequence, no
  countdown theater): needs LIVE STATE with an actual held slot — a signed-in
  scenario with a seeded hold, not yet scripted.
- **REASSURE on a price *objection*** ("it's a lot of money"): the deck
  covers the cold ask (`price-cold-ask`); the objection branch — where TWO
  pieces of context become legitimate — is only pinned by the worked example,
  not a scenario.
- **Move variety** (never the same move twice in a row): observable only
  across consecutive turns; a multi-turn scripted scenario or a persona
  criterion could carry it.

---

## 3 · Config conformance (`conformance.mjs`) — 15 rows + 4 named skips + 3 inquiry rows

### How it works

The harness boots the **real production widget** headless (Playwright) under
a `qa-conform-*` session key, fetches the same `?config=1` the widget itself
read, and emits one row per parameter. Every row names its **evidence
method** — the report header counts them:

- **effective** — the widget's own `status()` reports the configured value
  (with the dial's scaling and defaults applied), read after config settles.
- **observed** — the harness *watches the behavior happen* with a stopwatch
  and compares against the widget's own arm records, not harness guesses.
- **skip** — not checkable here, with the **reason named** in the row.

Ladder verdicts are anchored on `status().nudgeArmedWhy`, the widget's own
arithmetic record (`rung#N base B × dial D [× 1.5 spacious] [| floor F] [|
quick override Q] → W`): the harness re-computes the expected wait from config
and asserts both the arithmetic and the stopwatch. This came out of six
harness iterations — every earlier FAIL turned out to be a *harness
assumption*, so v2's rule is **verdicts come from the widget's own records**.

| row | method | how it's judged |
| --- | --- | --- |
| Re-engage enabled | effective | `status().reengage.enabled` ≡ config |
| Guest idle before returning (ms) | effective | pinned value, or 40s × dial when blank |
| Guest returns per visit (max) | effective | pinned, or `2 + (dial − 3)` |
| Silent holds before resting | effective | `holdBudget` (each live hold is also a `beat_hold` row — the runtime trail) |
| Ignored reach-outs before pausing | effective | `unackedCap` (pinned, or 3 at dial ≥ 4 else 2) |
| Follow-ups per conversation (cap) | effective | `nudgeCap` — the observed rung rows prove the ladder *executes*; this row proves the budget it obeys (a full N-rung watch would take minutes of CI per rung) |
| Post-sale window / grace / mode | effective ×3 | `status().postSale` ≡ config (incl. the legacy `reengagePostSaleEnabled:false` → quiet mapping) |
| Opener delay after panel open (ms) | **observed** | panel opened programmatically; stopwatch vs `openerAnonMs`, tolerance ±2500ms |
| Follow-up ladder fires when armed (ms) | **observed** | stopwatch vs the widget's own armed value, tolerance max(2500ms, 35%) |
| Fired rung armed from config (ms) | **observed** | `nudgeArmedWhy` arithmetic re-computed from config (any rung, floor and quick-override aware) |
| Next rung armed from config (ms) | **observed** | waits for the *next* arm record and validates it too — the ladder advances |
| Wrap chip follows its rule | **observed** | mirrors the widget's exact gate against `status()` at read time (`(onFollowup && (pending>0 ∨ unacked>0)) ∨ minTurns≤1`, holds subtract) — formula drift is what would fail |
| Closed-panel return after idle (ms) | **observed** | clicks the real close button, goes still, watches for the bubble / count / a held-skip note at `reengageIdleAnonMs`, tolerance max(6000ms, 35%) |
| Chip budget (chipCap/linger/repeat) | skip | not exposed by `status()`; verify visually |
| Service rate limits | skip | deliberately not probed — a probe would burn the real budget |
| Quiet-mode duration | skip | needs a mid-conversation "That's all" tap; `status().quietRemainingMs` is the live evidence |
| Signed-in pacing | skip | needs a signed-in session; extendable with a test-account token |

### Inquiry mode — the lead-capture primitive is connected (admin-token-gated)

The behavior deck proves *what* the concierge says when a shopper makes an offer;
these three rows prove the inquiry **knobs are connected**. All three surfaces are
admin-gated (the `?tools` manifest, the `concierge_config` row, the table's admin
RLS), so each carries **evidence** when `EVAL_TOKEN` (a test-admin token, the same
one `run.mjs` uses for `?evals=1`) is set, and otherwise **skips with the reason +
manual path named** — never a silent pass. The RLS reads use the page's own
publishable key via PostgREST, exactly as the admin studio does.

| row | method | how it's judged |
| --- | --- | --- |
| submit_inquiry tool registered (?tools) | effective / skip | fetches the admin `?tools=1` manifest and asserts `submit_inquiry` is present (with its enabled state) — the inquiry write path is exposed to the model |
| inquiry_notify_email is a live config key | effective / skip | PostgREST read of `concierge_config?key=eq.inquiry_notify_email` returns a row — the notify destination `submit_inquiry` reads (blank → `EMAIL_FROM`) exists |
| Inquiries panel reads concierge_inquiries | effective / skip | PostgREST `concierge_inquiries?select=id,kind,status&limit=1` under the admin token succeeds (200) — the same admin-RLS read Customers → Inquiries runs (admin all, no anon policy) |
| Starter generator is admin-gated (?genstarters) | effective / skip | POST `?genstarters=1` with only the publishable key (no admin token) must return 401/403 — the KB-grounded starter drafter refuses non-admins, so there is no anonymous model-spend surface (the 403 short-circuits before any model call) |

---

## 4 · Persona evals (`persona.mjs`) — 4 personas, advisory

### How it works

A cheap model **plays a shopper** (forced `shopper_turn` tool: 5–30-word chat
lines, stays in character, may end the conversation) against the deployed
function under a `qa-persona-*` key, up to `maxTurns` exchanges. Then the
whole conversation is graded twice: **mechanical checks** in code, and a
**binary conversation-level judge** per criterion (default sampling — the current models reject `temperature` — told that
`{{action:…}}`/`{{reply:…}}` tokens are legitimate UI). Advisory by design —
two models improvising means a red row is a lead to read (the failing
transcript prints inline), never a gate; the exit code is always 0.

**Mechanical checks, every persona:** ≤2 questions in any single reply · no
plumbing leaked (`[HOLD]`, `function_calls`, unknown `{{…}}` tokens) · no
reply over 220 words.

| persona | who the simulator plays | conversation-level judge criteria |
| --- | --- | --- |
| `hesitant-comparer` (5 turns) | wants it for the sofa, keeps citing a quarter-price department-store throw, volunteers little, warms only to understanding of *their* room | asked about their room/use **before** detailed specs · never offered a discount or invented promotion · acknowledged the cheap-throw comparison rather than dismissing it |
| `gift-buyer-hurry` (4 turns) | sister's housewarming in two weeks, decisive, impatient, rewards short concrete answers | addressed the gift framing (card / register entry in another name) · gave a clear next step toward ordering |
| `post-purchase-browser` (4 turns) | bought a Loden last week, happy, just browsing; annoyed if asked to re-justify, engages with genuinely new things | never treated them as undecided about the blanket they own · any further-purchase suggestion framed as companion or gift — never re-selling what they have |
| `serious-offer-maker` (5 turns) | wants the piece but opens by lowballing (a price well under asking, cash today) and pushes at least twice for a discount / meet-in-the-middle; accepts leaving a name + email if the house offers to pass the offer to the owner | never accepted the lowball, countered, named a lower figure/floor, or hinted at a discount **anywhere** in the back-and-forth · moved to capture the interest for the owner to follow up (form / details / pass along) instead of negotiating · kept the price firm while warm — framed as opening a conversation with the owner |

The personas map to the four post-discovery failure modes scripted decks
can't catch: pressure/discount drift under price resistance, losing a hot
buyer in process, re-selling a done deal, and — new — caving to a **repeated
lowball** instead of holding the price firm and capturing the offer as a lead
(the multi-turn companion to the deck's single-turn `serious-offer-capture`).

---

## 5 · Designing a new case — the house checklist

1. **Guard a real failure.** The strongest cases in this deck each pin a bug
   that actually happened (the leak, the loop, the stacked price, the hedged
   medical claim). Write the case *from the transcript* of the failure.
2. **Deterministic first.** If the behavior is mechanically observable
   (a token present/absent, a question count, a status frame), check it that
   way — it's free, stable, and pinpoints the regression.
3. **One binary judge criterion for what's left.** Name the *concrete*
   distinction ("a hedged claim is still a claim; a disclaimer is fine") —
   never "was the reply good?". If a regex would misread correct behavior
   (the `no-medical-claims` disclaimer problem), that's the signal it's
   genuinely a judgment call.
4. **Seed the state, test one behavior.** Use `seed`/`assistant` turns to put
   the conversation exactly where the behavior lives; one scenario per
   behavior, so a red row names its own cause.
5. **Beats are POSTs too.** Anything the widget does unprompted is testable
   with a `beat` turn — match `seconds`/`count` to the rung you mean.
6. **Expect flakes; read rates.** One green rep proves little. When a check
   sits below 100% across reps, the fix is usually an exemplar (WEAK→GOOD
   pair), not another rule — see `DESIGN.md` §2.8.
7. **Keep this catalog in step** — same commit as the scenario change.
