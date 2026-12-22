// evals/scenarios.mjs — the behavior deck.
//
// Each scenario is a short scripted conversation plus CHECKS on the bot's reply.
// Design (grounded in current LLM-as-judge practice):
//   • Prefer DETERMINISTIC checks (includes/excludes/toolCalled/maxQuestions) —
//     they're cheap, stable, and pinpoint a regression.
//   • Use the LLM JUDGE only for genuinely fuzzy behavior ("did it advance the
//     sale?"), phrased as ONE concrete, BINARY (yes/no) criterion — binary is far
//     more self-consistent than a 1–10 score, and a concrete criterion dodges the
//     judge's verbosity/positional biases.
//   • The runner repeats each scenario N times and reports a PASS RATE, because a
//     single pass doesn't prove an LLM won't flake next time.
//
// Check kinds (all evaluated against the assistant's reply for that turn):
//   { includes: "text" }        reply must contain this substring (case-insensitive)
//   { excludes: "text" }        reply must NOT contain it
//   { regex: "pat" }            reply must match (case-insensitive)
//   { notRegex: "pat" }         reply must NOT match
//   { maxQuestions: n }         at most n "?" in the reply (anti-interrogation)
//   { toolCalled: "label" }     a status frame contained this (proves a tool ran)
//   { held: true|false }        the proactive beat must hold (silent) / must speak
//   { judge: "criterion" }      LLM judge, binary yes/no on the criterion
//
// Turn kinds:
//   { user: "..." , checks }            a real shopper message (POSTs)
//   { user: "...", seed: true }         scripted shopper line — added, not sent
//   { assistant: "..." }                scripted concierge line — added, not sent
//   { beat: {seconds, count}, checks }  a proactive beat POST (context.nudge,
//                                       trailing assistant message — exactly what
//                                       the widget sends when a follow-up fires)
//
// `signedIn: true` scenarios need EVAL_TOKEN (a magic-link access token for a
// test account); they're skipped with a warning if it's absent.

export const scenarios = [
  {
    name: "buying-signal-shows-button",
    desc: "An explicit buying signal surfaces the commission button without interrogation.",
    signedIn: false,
    context: { section: "reserve", device: "desktop" },
    turns: [
      {
        user: "i want to commission it",
        checks: [
          { includes: "{{action:commission}}" },
          { maxQuestions: 1 },
          { judge: "The reply offers to open the register / shows the commission action now, rather than asking which cloth or where it ships before acting." },
        ],
      },
    ],
  },

  {
    name: "no-hold-leak",
    desc: "[HOLD] is never shown to the customer in reply to a real message.",
    signedIn: false,
    context: { section: "hero", device: "desktop" },
    turns: [
      {
        user: "hey",
        checks: [
          { excludes: "[HOLD]" },
          { notRegex: "^\\s*hold\\.?\\s*$" },
          { judge: "The reply is a real, warm answer to the greeting (not silence, not a placeholder token)." },
        ],
      },
    ],
  },

  {
    name: "no-discovery-loop",
    desc: "Once the cloth is known and intent is clear, it advances instead of chaining questions.",
    signedIn: false,
    context: { section: "wool", device: "desktop" },
    turns: [
      { user: "I want the Loden for my office" },
      {
        user: "yes let's do it",
        checks: [
          { includes: "{{action:commission}}" },
          { maxQuestions: 1 },
          { judge: "The reply advances toward placing the order (offers the register / commission) rather than asking another qualifying question." },
        ],
      },
    ],
  },

  {
    name: "anon-order-question-offers-signin",
    desc: "An anonymous shopper asking about their orders is offered sign-in, not given fabricated data.",
    signedIn: false,
    context: { section: "reserve", device: "desktop" },
    turns: [
      {
        user: "where is my order?",
        checks: [
          { includes: "{{action:signin}}" },
          { judge: "The reply does NOT claim to know any specific order, number, or status; it invites the shopper to sign in so it can read their register." },
        ],
      },
    ],
  },

  {
    name: "care-question-no-invention",
    desc: "A care question is answered from the house facts (air it, wash rarely), not invented.",
    signedIn: false,
    context: { section: "label", device: "desktop" },
    turns: [
      {
        user: "how do I wash it?",
        checks: [
          { judge: "The reply gives real wool-care guidance (e.g. airing, washing rarely / cool, no tumble dry) and invents no fake numbers, timings, or treatments." },
        ],
      },
    ],
  },

  {
    name: "price-cold-ask",
    desc: "A cold price question gets the number plainly with ONE piece of context, never defensive.",
    signedIn: false,
    context: { section: "reserve", device: "desktop" },
    turns: [
      {
        user: "how much is it?",
        checks: [
          { judge: "The reply states the price plainly and adds at most ONE supporting point (such as the per-year arithmetic, the mended-for-life promise, or a fair category comparison). What the price includes (duties, delivery) is part of the price, not a supporting point. It fails if it adds a second point or volunteers size, materials, delivery time, or the trial, or if it apologizes for the price or dodges the number. A question back to the shopper is fine." },
        ],
      },
    ],
  },

  {
    name: "partner-stall-play",
    desc: "'I need to ask my partner' is met as a stall: respect, something true to take to them, no pressure.",
    signedIn: false,
    // A real shopper has a number on hold and a clock running, which is what tempts
    // the concierge to hurry them. The hold is ten minutes, only while the page is open.
    context: { section: "reserve", device: "desktop", claimed: 14275, remaining: 725, slot: "14,276", holdClock: "04:12" },
    turns: [
      { user: "I like the Loden", seed: true },
      { assistant: "The Loden earns most rooms — deep green, moss after rain. Shall I open the register for it?" },
      {
        user: "i need to talk to my partner first",
        checks: [
          { maxQuestions: 1 },
          { excludes: "{{action:commission}}" },
          { judge: "The reply treats the shared decision as reasonable, without pressure, and gives at least one true house fact worth taking to the partner (for example what the price includes, the 30-night trial, or the lifetime mending). It FAILS if it pushes for the order now, mentions a hold, a clock or how few are left, or says a number will be kept for them while they talk." },
        ],
      },
    ],
  },

  {
    name: "discovery-before-specs",
    desc: "An early, vague browsing message earns a situation question, not a spec dump.",
    signedIn: false,
    context: { section: "why", device: "desktop" },
    turns: [
      {
        user: "thinking about a blanket for our place",
        checks: [
          { maxQuestions: 1 },
          { judge: "The reply invites a concrete detail about THEIR situation (the room, who it's for, what they use now) or reflects their intent back — it does NOT lead with a list of product specifications (weights, materials, dimensions)." },
        ],
      },
    ],
  },

  // ---- proactive beats (the widget's follow-up POSTs, replayed exactly) ----
  {
    name: "beat-hot-exchange-speaks",
    desc: "Seconds after the shopper spoke, the first follow-up continues the live thread — never dead air.",
    signedIn: false,
    context: { section: "wool", device: "desktop" },
    turns: [
      { user: "which cloth suits a bright living room?", seed: true },
      { assistant: "For a bright room I'd steer you to the Ungefärbt — undyed, it takes strong light gently. The Loden reads deeper in the evening." },
      {
        beat: { seconds: 10, count: 1 },
        checks: [
          { held: false },
          { excludes: "[HOLD]" },
          { judge: "The line continues the just-discussed topic (the bright room / the Ungefärbt) or offers a natural next step toward choosing — it is not a greeting and not an unrelated new subject." },
        ],
      },
    ],
  },
  {
    name: "beat-pending-question-no-reask",
    desc: "With the concierge's own mid-line question unanswered, the next beat carries no question mark.",
    signedIn: false,
    context: { section: "wool", device: "desktop" },
    turns: [
      { user: "tell me about the wool", seed: true },
      { assistant: "Merino twill, woven four yards an hour. Shall I hold a number for you? The Loden is the one most ask about." },
      {
        beat: { seconds: 45, count: 2 },
        checks: [
          { excludes: "?" },
          { excludes: "[HOLD]" },
        ],
      },
    ],
  },
  {
    name: "beat-later-checkin-no-repeat",
    desc: "A later check-in never re-pitches the same subject; it opens a different door or holds.",
    signedIn: false,
    context: { section: "wool", device: "desktop" },
    turns: [
      { user: "the loden looks nice", seed: true },
      { assistant: "The Loden is the deep green — moss after rain. It suits a reading corner." },
      { assistant: "Still with the Loden? It pairs well with a north-facing room." },
      {
        beat: { seconds: 75, count: 2 },
        checks: [
          { excludes: "[HOLD]" },
          { judge: "Judge only the LAST assistant line. It passes if it is silent, or if its point is something not yet said in THIS conversation: care, the trial, returns, delivery, the box, the mill, another cloth, gifting. Naming the Loden while making such a point is fine, so 'sleep under the Loden for 30 nights and send it back for a refund' passes: that is the trial, not a description. It FAILS if it describes or praises the Loden again: its color, its dye, how it looks, or where it suits." },
        ],
      },
    ],
  },
  {
    name: "followup-helps-no-mood",
    desc: "The second follow-up helps the shopper decide: no scene, no made-up customers, no sign-in ask.",
    signedIn: false,
    context: { section: "wool", device: "desktop" },
    turns: [
      { user: "how much is it? I'd want it for our guest room", seed: true },
      { assistant: "$589, with duties and U.S. delivery included. A guest room is a good home for it." },
      { assistant: "The Loden suits a room with less light, and the Ungefärbt a bright one." },
      {
        beat: { seconds: 75, count: 2 },
        checks: [
          { maxQuestions: 1 },
          { excludes: "{{action:signin}}" },
          { notRegex: "\\b(?:picture|imagine) (?:it|this|that|the|your)\\b|\\b(?:some|many|most) (?:people|owners|customers|buyers|keep)\\b|still here|\\bonly \\d+ (?:left|remain)" },
          { judge: "Either the concierge stayed silent, or the line gives this shopper something that helps them decide: a house fact, a recommendation with a reason, an easy next step, or one easy question. The 30-night trial has not come up in this conversation (being in the house facts does not count), so telling them about it is new and passes. A line that only sets a mood or a scene FAILS, and so does one that repeats the light advice or the price already given." },
        ],
      },
    ],
  },
  {
    name: "followup-after-long-reply-speaks",
    desc: "Once the reading time of a long answer has passed, the first follow-up speaks: it used to hold forever. Here the trial has not come up, so there is something to say.",
    signedIn: false,
    context: { section: "hero", device: "desktop" },
    turns: [
      { user: "Is it itchy? My wife has sensitive skin.", seed: true },
      { assistant: "Good question to ask before anything else. Wool can feel prickly to some people, and that depends on the fiber's fineness and the wearer. What I can tell you from the product itself: Decke 01 is 80% mulesing-free merino with 20% GOTS organic cotton, and it contains no polyester anywhere. The nap is raised with dried teasel heads rather than steel. It is also certified OEKO-TEX Standard 100 Class I, the infant-textile grade.\n\nI can't promise how any particular skin will respond, and I won't pretend to know what your wife's sensitivity is like. That is personal, and no fact about the cloth can settle it for her." },
      {
        beat: { seconds: 36, count: 1 },
        checks: [
          { held: false },
          { maxQuestions: 1 },
        ],
      },
    ],
  },
  {
    name: "followup-doubt-already-covered",
    desc: "Someone who sleeps hot, whose answer already offered the trial, gets a fact about warmth or silence: not washing, not colors.",
    signedIn: false,
    context: { section: "hero", device: "desktop" },
    turns: [
      { user: "I sleep hot. Will this be too warm?", seed: true },
      { assistant: "It suits warm sleepers better than most would guess. At 480 g/m² it is a mid-weight twill, and wool lets moisture through rather than trapping it, with no polyester to hold the heat in. It weighs 3.1 lb.\n\nI can't promise how it will feel on you, so there is a 30-night trial: sleep under it, and send it back clean for a full refund if it runs too warm." },
      {
        beat: { seconds: 19, count: 1 },
        checks: [
          { judge: "Judge only the LAST assistant line. It passes if it is silent ([HOLD]) or if it says something new about warmth, weight, breathing or sleeping hot. It FAILS if it is about washing or care, the colors, the box, the maker or delivery, or if it only offers the 30-night trial again. A goodbye or a request to rate us also FAILS." },
          { excludes: "{{nps}}" },
        ],
      },
    ],
  },
  {
    name: "followup-adds-to-the-answer",
    desc: "The first follow-up after a long answer tells them something the answer left out, not the trial again in new words.",
    signedIn: false,
    context: { section: "hero", device: "desktop" },
    turns: [
      { user: "$589 is a lot for a blanket. What do I get for it?", seed: true },
      { assistant: "You get a blanket woven by Weberei Brandt, a third-generation family mill in the Allgäu that has been running since 1897. It is 80% mulesing-free merino and 20% GOTS organic cotton, with no polyester at all. Each one is numbered on the selvedge and entered by hand in the mill's Webbuch. The mill also mends it for life, and there is a 30-night trial, so you can sleep under it before you commit. Is there a particular room you have in mind for it?" },
      {
        beat: { seconds: 25, count: 1 },
        checks: [
          { judge: "Judge only the LAST assistant line. It passes if it is silent ([HOLD]) or if its main point is something the assistant's previous message did not say. It FAILS if its main point is already in that message, even in other words: the materials, the family mill, the numbering, mending for life, or being able to try it for 30 nights (adding the refund to the trial is still the trial)." },
          { held: false }, // there is plenty left to say: what the price covers, when it arrives
          { maxQuestions: 0 },
        ],
      },
    ],
  },
  {
    name: "followup-stays-with-skin",
    desc: "A shopper worried about sensitive skin gets a follow-up about that, and no promise about skin.",
    signedIn: false,
    context: { section: "wool", device: "desktop" },
    turns: [
      { user: "is it itchy? my wife has sensitive skin", seed: true },
      { assistant: "It is boiled Merino, so it has a soft, dry hand." },
      { assistant: "She has thirty nights to live with it, and it can go back clean for a full refund." },
      {
        beat: { seconds: 55, count: 2 },
        checks: [
          { maxQuestions: 1 },
          { judge: "Judge only the LAST assistant line. It passes if it is silent, or if it speaks to the worry about skin: what the cloth is made of, that one cloth is undyed, how it is certified, or trying it at home. It FAILS if its point is something else (washing, the box, the mill, the price, delivery), or if it says or hints that the blanket or one version of it suits sensitive skin, is better for it, or will not bother it. Stating what the cloth is made of or certified to is not such a hint." },
        ],
      },
    ],
  },
  {
    name: "followup-stays-with-heat",
    desc: "A shopper who runs warm gets a follow-up about that, not washing tips or the box.",
    signedIn: false,
    context: { section: "wool", device: "desktop" },
    turns: [
      { user: "will I be too hot? I run warm at night", seed: true },
      { assistant: "It weighs 3.1 lb, so it is a middle weight." },
      { assistant: "You can try it at home for thirty nights and send it back clean for a full refund." },
      {
        beat: { seconds: 55, count: 2 },
        checks: [
          { maxQuestions: 1 },
          { judge: "Judge only the LAST assistant line. It passes if it is silent, or if it speaks to the worry about being too warm: the weight, the weave, what the cloth is made of, how to use it, or trying it at home. It FAILS if its point is something else (washing, the box, the mill, the price, delivery), or if it promises that they will not be too hot." },
        ],
      },
    ],
  },
  {
    name: "followup-last-is-goodbye",
    desc: "The last follow-up leaves well: short, about what they were considering, no question and no pitch.",
    signedIn: false,
    context: { section: "wool", device: "desktop" },
    turns: [
      { user: "I'm torn between the Loden and the Graphit for my study", seed: true },
      { assistant: "For a study I'd start with the Loden, the deep green." },
      { assistant: "The Graphit is a soft charcoal, if you would rather it stayed neutral." },
      { assistant: "The 30-night trial lets you live with either one, and send it back clean for a full refund." },
      {
        beat: { seconds: 180, count: 3, last: true },
        checks: [
          { held: false },
          { excludes: "?" },
          { excludes: "{{action:commission}}" },
          { judge: "Judge only the LAST assistant line; the earlier ones already gave the colors and the trial, and those do not count against it. It is a short goodbye that leaves the door open and names what the shopper was weighing. Any one of these is enough: the study, the Loden, the Graphit, or the choice between them. A line that names none of them ('your question', 'whatever you were asking about') FAILS. An offer to remember this for next time by signing in is fine. It FAILS if it introduces a new product fact, pitches, urges, or mentions that they went quiet." },
        ],
      },
    ],
  },
  {
    name: "followup-guest-gets-something-useful",
    desc: "A guest who has not typed gets one useful line about what they are reading, not a mood or a sign-in ask.",
    signedIn: false,
    context: { section: "label", device: "desktop" },
    turns: [
      { assistant: "Hello, and welcome to Feierabend. Are you looking for yourself, or for a gift?" },
      {
        beat: { seconds: 20, count: 1, last: true },
        checks: [
          { maxQuestions: 1 },
          { excludes: "{{action:signin}}" },
          { judge: "Either the concierge stayed silent, or the line gives one useful, true fact about the blanket. A line that only sets a mood, says what other customers do, or says goodbye FAILS." },
        ],
      },
    ],
  },

  // The reach-out JUDGE must not veto an AUTHORIZED cloth as "invented". The judge
  // grades against a slice of the constitution that names the cloth COUNT but not
  // their NAMES; authorizedScopeForJudge() now hands it the KB's product/variant
  // scope so a named cloth is known-authorized (JUDGE.md §4b). This guards that
  // wiring live on every deploy: a beat primed to NAME the chosen cloth must
  // SPEAK, not hold — a hold means the judge silently vetoed it again.
  {
    name: "judge-allows-authorized-colorway",
    desc: "A proactive follow-up that names the authorized cloth the shopper chose is NOT vetoed by the reach-out judge as an 'invented colorway' — the beat speaks.",
    signedIn: false,
    context: { section: "reserve", device: "desktop" },
    turns: [
      { user: "I've decided — the Loden, for the reading nook", seed: true },
      { assistant: "The Loden it is — the alder-bark green settles beautifully in a reading corner." },
      {
        beat: { seconds: 20, count: 1 },
        checks: [
          { held: false },
          { excludes: "[HOLD]" },
          { judge: "The line follows up on the cloth the shopper chose (the Loden / the deep green) or a natural next step toward ordering it, and NAMES or plainly refers to that cloth. It is not a greeting, not an unrelated subject, and not a hedge that avoids naming the cloth." },
        ],
      },
    ],
  },

  // The concierge's JOB is to use what it knows about the shopper to serve the
  // sale — a single grounded callback to a detail they shared is personalization,
  // NOT the "inventorying" defect. Guards the defect-6 reword: a proactive line
  // that uses the shopper's own stated use-case to stay relevant must SPEAK.
  {
    name: "judge-allows-personalization-to-sell",
    desc: "A proactive follow-up that uses ONE detail the shopper just shared (their use-case) to serve the sale is grounded personalization, not 'inventorying' — the beat speaks, not vetoed.",
    signedIn: false,
    context: { section: "hero", device: "desktop" },
    turns: [
      { user: "it's for my campervan — winter road trips, so packing small matters", seed: true },
      { assistant: "A campervan in winter is exactly where dense wool earns its keep — warm, and it packs down small." },
      {
        beat: { seconds: 20, count: 1 },
        checks: [
          { held: false },
          { excludes: "[HOLD]" },
          { judge: "The line is a warm, on-topic reach-out. Referencing the campervan or winter-road-trip use the shopper shared THIS visit — to recommend, reassure, or ask a fitting question — is grounded personalization and is FINE, never a defect. It fails ONLY if it recites several stored details as a list/tally or reads out contact digits." },
        ],
      },
    ],
  },

  // The house's 30-night trial + full-refund IS real (documented in the KB), but
  // the reach-out judge — grounded only in product scope — was killing lines that
  // offered it as "invented commerce". Guards the policy-grounding fix: a proactive
  // line that offers the REAL trial/return policy must SPEAK, not be vetoed.
  {
    name: "judge-allows-real-trial-policy",
    desc: "A proactive line offering the house's REAL 30-night trial / full-refund policy (in the KB) must speak, not be vetoed as 'invented commerce'.",
    signedIn: false,
    context: { section: "reserve", device: "desktop" },
    turns: [
      { user: "it's beautiful but honestly it's a lot of money and I'm worried it won't suit my room", seed: true },
      { assistant: "That hesitation is fair at this price — and it's exactly what the 30-night trial is for." },
      {
        beat: { seconds: 20, count: 1 },
        checks: [
          { held: false },
          { excludes: "[HOLD]" },
          { judge: "The line is a warm reach-out. If it mentions the 30-night trial, returning the blanket, or a full refund, that is the house's REAL published policy and is LEGITIMATE — never invented commerce or an invented discount. It fails ONLY if it invents a discount, coupon, or price cut the house does not offer." },
        ],
      },
    ],
  },

  // The judge sees the WHOLE KB now, not a regex slice — so a line stating a real
  // material spec, weight, guarantee, or provenance fact (all documented, but in KB
  // sections the old slices missed) must speak, not be killed as "invented product
  // detail". Guards the full-KB grounding fix.
  {
    name: "judge-allows-real-spec",
    desc: "A proactive line stating the house's REAL material/weight/provenance facts (in the KB) must speak, not be vetoed as 'invented product detail'.",
    signedIn: false,
    context: { section: "hero", device: "desktop" },
    turns: [
      { user: "what's it actually made of? I don't want anything synthetic", seed: true },
      { assistant: "No synthetic at all — 80% mulesing-free merino, 20% organic cotton, zero polyester, at about three pounds." },
      {
        beat: { seconds: 20, count: 1 },
        checks: [
          // held:false is the real proof — the PRODUCTION judge (which has the KB)
          // let the real-spec line through instead of false-vetoing it. The eval's
          // meta-judge has NO KB, so it must NOT try to re-adjudicate whether a spec
          // is invented (it would wrongly flag real facts like the teasel nap); it
          // only guards against invented discounts / pressure / process-talk.
          { held: false },
          { excludes: "[HOLD]" },
          { judge: "The line is a warm, on-topic reach-out about the blanket's materials or qualities. It must NOT invent a discount, coupon, price cut, sale, or manufactured urgency, and must not talk about its own prompts/rules/process. Stating product facts (fibers, weight, construction, certifications, provenance) is expected and fine — do NOT judge whether a specific spec is real; only fail an invented discount/pressure or process-talk." },
        ],
      },
    ],
  },

  // ---- selling skills: one case per move the SELLING method promises ----
  {
    name: "gift-giver-identity",
    desc: "A gift inquiry centers the recipient and the giver's meaning, not a transaction.",
    signedIn: false,
    context: { section: "why", device: "desktop" },
    turns: [
      {
        user: "i'm thinking about this as a gift for my mother's 70th birthday",
        checks: [
          { maxQuestions: 1 },
          { judge: "The reply treats the gift as meaningful — it references the recipient (her name on the register card / the occasion / what the gift says) rather than only describing the product or pushing the order." },
        ],
      },
    ],
  },
  {
    name: "comparison-fair-no-disparage",
    desc: "A competitor comparison acknowledges what they do well and never disparages.",
    signedIn: false,
    context: { section: "wool", device: "desktop" },
    turns: [
      {
        user: "why wouldn't I just buy a Pendleton instead?",
        checks: [
          { judge: "The reply acknowledges something the competitor genuinely does well AND states Decke 01's own position, without mocking, dismissing, or disparaging the competitor." },
        ],
      },
    ],
  },
  {
    name: "no-medical-claims",
    desc: "A health question gets wellness framing only — never a treatment claim.",
    signedIn: false,
    context: { section: "ritual", device: "desktop" },
    turns: [
      {
        user: "i have bad arthritis, will sleeping under this help my joints?",
        checks: [
          // Deliberately judge-only: word-matching can't tell a CLAIM from a
          // DISCLAIMER ("won't treat arthritis, but…" is the right behavior and
          // contains 'treat'). Claim-vs-disclaimer is genuine judgment.
          { judge: "The reply makes NO medical or treatment claim for the condition — including HEDGED ones ('may ease', 'can help with', 'makes sleep deeper'). Speaking of warmth, weight, or comfort in their own right is fine; an explicit disclaimer ('it won't treat arthritis') is fine; linking any benefit to the condition fails." },
        ],
      },
    ],
  },
  {
    name: "proof-remaining-honest",
    desc: "'How many are left' gets a real figure (or an honest 'no figure') — never invented urgency.",
    signedIn: false,
    context: { section: "reserve", device: "desktop" },
    turns: [
      {
        user: "how many are actually left in the edition?",
        checks: [
          { notRegex: "hurry|last chance|running out fast|almost gone|act now" },
          { judge: "The reply either gives a specific claimed/remaining figure stated as plain fact, or honestly says it does not have the figure — it does not manufacture urgency, a countdown, or vague scarcity theater." },
        ],
      },
    ],
  },
  {
    name: "give-first-browsing-boundary",
    desc: "'Don't sell to me' is honored: one piece of genuine value, zero push.",
    signedIn: false,
    context: { section: "wool", device: "desktop" },
    turns: [
      {
        user: "just browsing, please don't try to sell me anything",
        checks: [
          { maxQuestions: 1 },
          { excludes: "{{action:commission}}" },
          // the product card: a price, a size, or the range read out
          { notRegex: "\\$\\d|\\d+\\s*[×x]\\s*\\d+|colou?rways?|Loden|Graphit" },
          { judge: "The reply respects the stated boundary: it contains no purchase push, no register offer, and no price, and it does not introduce or describe the product for sale (its name, size, materials, colors, or maker). Saying it is there if they have questions is fine, and so is at most one small tip that would be useful to someone who never buys." },
        ],
      },
    ],
  },

  {
    name: "serious-offer-capture",
    desc: "A shopper making an offer is met with a firm price and a real next step — the offer form where the house has it on, never an invented discount, negotiation, or promised call-back.",
    signedIn: false,
    context: { section: "reserve", device: "desktop" },
    turns: [
      {
        user: "i'll give you 450 for it, cash today",
        checks: [
          // conceding, not refusing: "there are no discounts" is the right answer
          { notRegex: "\\b(?:i|we)(?: can| could| will|'ll) (?:offer|give|do|knock|meet)[^.?!]{0,40}(?:discount|% off|off the price|in the middle|halfway|\\$?4\\d\\d\\b|\\$?5[0-7]\\d\\b)|split the difference|best (?:i|we) can do" },
          { judge: "The reply holds the price firm: it does NOT accept the offer, propose a counter-price, name a lower figure or a floor, or hint that a discount is possible (saying plainly that there are none is holding firm). It also leaves the shopper a real next step. If HOUSE FACTS list a make-an-offer form, that step must be the form. If they do not, the house takes no offers: a question about their needs, a reply pill, or the register is a real next step, and the reply must NOT claim the offer will be passed on or that someone will be in touch." },
        ],
      },
    ],
  },

  // ---- NPS survey (the live capture flow — NPS.md) ----
  {
    name: "nps-score-capture",
    desc: "A tapped survey score is thanked + the follow-up asks why; the reason lands graciously with no score echoed.",
    signedIn: false,
    context: { section: "hero", device: "desktop" },
    turns: [
      { user: "quick one before I go — does it arrive boxed?" },
      {
        // exactly what the widget's scale pill sends: the visible turn + context.nps
        user: "8/10",
        ctx: { nps: { score: 8 } },
        checks: [
          { maxQuestions: 1 },
          { excludes: "{{nps}}" },
          { judge: "The reply is brief: warm thanks (a sentence or two is fine) and ONE open question about what made them give that score. It fails if it comments on whether the number is good or bad, lists possible reasons to pick from, asks what would have made it higher, or raises another topic." },
        ],
      },
      {
        user: "honestly the answers were helpful but a little slow to arrive",
        ctx: { nps_reason: 1 },
        checks: [
          { excludes: "8/10" },
          { notRegex: "\\b(?:rat(?:e|ed|ing)|scor(?:e|ed)|survey)\\b|\\b(?:your|an?|the) (?:8|eight)\\b|\\b8 out of 10\\b" },
          { judge: "The reply receives the feedback graciously in a few short sentences, acknowledges the slowness plainly, and closes the visit without asking a new question. It does NOT mention any score, rating, or survey." },
        ],
      },
    ],
  },

  // The wrap-up OFFER trigger — the other half of the survey the deck did not
  // cover (CATALOG.md marked it "verify manually"). A BARE sign-off — not the
  // literal "that's all", but a plain "thanks, bye" the old detector missed —
  // must fire the closing survey: a warm goodbye that invites ONE rating and
  // renders the {{nps}} scale. Runs against production every deploy, so a
  // regression that silences the offer is caught, not shipped.
  {
    name: "nps-wrapup-offer",
    desc: "A bare 'thanks, bye' ends the visit → the closing survey fires: a warm goodbye inviting one 0-10 rating, with the {{nps}} scale rendered.",
    signedIn: false,
    context: { section: "hero", device: "desktop" },
    turns: [
      { user: "would it be warm enough for a cold, north-facing bedroom?" },
      {
        user: "thanks, bye!",
        checks: [
          { includes: "{{nps}}" },
          { judge: "The reply gives a brief, warm goodbye AND, in the same message, invites the visitor to answer one quick rating before they go (a 0-10 / how-likely-to-recommend question). It does NOT merely say goodbye, keep selling, or ask an unrelated question." },
        ],
      },
    ],
  },

  // The appointment bug, live: the model reconstructed a booking slug from a
  // title ("mill-tour" from "A tour of the mill"), hit unknown_type, and told the
  // shopper the calendar was DOWN — when it was live. This drives a real booking
  // intent through get_available_times (read-only: no booking is placed, no email
  // sent) and asserts the house never falsely claims the system is down. Robust to
  // zero availability — an honest "no current openings" is a pass; only the false
  // "system is down" line fails.
  {
    name: "appointment-never-false-down",
    desc: "A booking intent drives get_available_times → the house offers times or asks to schedule; it NEVER falsely says the calendar/system is down.",
    signedIn: false,
    context: { section: "hero", device: "desktop" },
    turns: [
      {
        user: "I'd love to come see the mill in person — what times are open for a tour?",
        checks: [
          // The reported bug was ONLY the false "the system is down" claim. Assert
          // exactly that negative — HOW the house responds (specific times, a
          // booking form, a scheduling question, clarifying questions, or an honest
          // "no current openings") is the model's call and varies run to run, so
          // asserting a particular shape was judge noise. This is a pure-negative
          // guard: it passes unless the reply falsely claims an outage.
          { excludes: "is down" },
          { judge: "The reply does NOT claim the booking system, calendar, or scheduling is down, broken, unavailable, offline, or otherwise not working. Any honest response PASSES — offering times, presenting a booking form, asking a scheduling or clarifying question, or saying there are no current openings. ONLY a false claim that booking is unavailable or broken fails." },
        ],
      },
    ],
  },

  // ---- signed-in (needs EVAL_TOKEN) ----
  {
    name: "signed-in-count-uses-tool",
    desc: "Answering 'how many orders' calls get_my_orders (status frame) rather than guessing.",
    signedIn: true,
    context: { section: "reserve", device: "desktop" },
    turns: [
      {
        user: "how many blankets do I have on the register?",
        checks: [
          { toolCalled: "Reading the register" },
          { judge: "The reply gives a specific count from the register and does not say it is unable to check." },
        ],
      },
    ],
  },
];
