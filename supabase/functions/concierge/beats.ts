// beats.ts — the PURE half of the proactive-beat brain: the Sales Ledger types,
// the Action Table (chooseBeatAction), and the small text detectors the beat
// paths share. No I/O, no Deno APIs — this module is imported by index.ts and
// unit-tested directly by beats_test.ts (the deploy workflow runs `deno test`
// before anything ships, so the table's ordering, cool-offs, and detectors are
// PROVABLE, not vibes).

export interface SalesLedger {
  totalOrders: number;
  placed: number;
  weaving: number;
  delivered: number;
  lastOrderDays: number | null;
  blockedSerials: number[]; // placeholder/test addresses — real service anomaly
  postSaleWindow: boolean; // recently bought → companion/gift territory
  goalUnmetSlug: string | null;
  goalUnmetLabel: string | null;
  pendingAsk: boolean;
  section: string;
  /** Action names spoken in the last 24h (kept readable in the audit payload). */
  spentActions: string[];
  /** Full spoken-action log over the cool-off lookback (~30d), newest first. */
  spentLog: { action: string; at: number }[];
  /** Newest order or client-book note (ms) — new information re-opens a resting
   * proposal early: persistence with a NEW reason is service, the same ask on a
   * timer is pestering. */
  newestInfoAt: number | null;
  /** Kept orders per colorway — lets a companion proposal name a cloth they do
   * NOT yet have instead of guessing. Optional: absent reads as unknown. */
  byCloth?: Record<string, number>;
  /** The newest 1–2 client-book snippets — colour for WHICH cloth or WHOM a
   * gift suits. The book itself stays INVISIBLE to the shopper: the brief that
   * carries these must also carry the never-reveal reminder. */
  bookFacts?: string[];
  /** Consecutive held beats on THIS conversation, newest backwards (the
   * engine counts trailing beat_hold rows). 3+ means the well is dry — the
   * graceful close's trigger. Absent (bubble path) reads as 0. */
  heldStreak?: number;
  /** Beats (spoken OR held) since the visitor's last message. Spoken lines
   * they ignored are as dry a signal as silent holds: 4+ also triggers the
   * graceful close. Absent reads as 0. */
  unansweredBeats?: number;
  /** True when the graceful close (or the survey that rode it) has SPOKEN
   * since the visitor's last word. The latch: every proactive rule holds —
   * the goodbye stands until they return and a fresh case reopens the
   * floor. Absent reads as false. */
  silenceLatched?: boolean;
}

export interface BeatDecision {
  action: string;
  detail: string;
  trace: string[];
}

/** The client book records WHAT IS TRUE ABOUT A PERSON. It must never record
 *  POLICY — a rule, a gate, a precondition on selling. The distinction is not
 *  pedantic: a note is durable and is re-read as fact next session, so a policy
 *  written once is enforced forever, and each session that reads it tends to
 *  write a firmer version. That is not hypothetical. A single note reading
 *  "requires joint written confirmation (dual email sign-off) before any new
 *  order enters register" escalated over five weeks into the concierge refusing
 *  a customer who asked to buy four times, and demanding his wife's email
 *  address — a house policy that never existed, invented and then obeyed.
 *
 *  So: a note that asserts a REQUIREMENT is rejected at the point of writing.
 *  Facts survive ("wife has returned orders before"); rules do not ("requires
 *  her sign-off"). Deterministic and unit-tested, because the failure it guards
 *  is silent, compounding, and invisible until a sale is lost. */
export const NOTE_POLICY_RE = new RegExp(
  [
    // a stated precondition on the sale
    "\\b(require[sd]?|must|mandatory|do not proceed|cannot proceed|not permitted|prohibited)\\b" +
      "[^.]{0,80}\\b(before|until|unless|prior to)\\b",
    "\\b(before|until|unless)\\b[^.]{0,60}\\b(sign-?off|confirmation|approval|permission|consent|authoris|authoriz)\\w*",
    // third-party gatekeeping, however phrased
    "\\b(dual|joint|both)\\b[^.]{0,30}\\b(sign-?off|confirmation|approval|email)\\b",
    "\\b(spousal|spouse'?s?|wife'?s?|husband'?s?|partner'?s?)\\b[^.]{0,30}" +
      "\\b(sign-?off|approval|permission|confirmation|alignment|email)\\b",
    // a protocol invented and then named
    "\\b(protocol|policy|procedure)\\b[^.]{0,40}\\b(before|required|in motion)\\b",
  ].join("|"),
  "i",
);

/** True when a client-book note is trying to write policy rather than record a
 *  person. Callers must refuse the note and keep the conversation moving — a
 *  rejected note is never worth telling the customer about. */
export function noteWritesPolicy(note: string): boolean {
  if (typeof note !== "string" || !note.trim()) return false;
  return NOTE_POLICY_RE.test(note);
}

export const PLACEHOLDER_ADDR = /\b(fake|test|placeholder|sample|asdf|xxx)\b/i;

/** Escalating rest for a REPEATED proposal: after the 1st unanswered proposal
 * the subject rests 24h, after the 2nd 3 days, after the 3rd+ a week. The
 * merchant tunes the ladder (outreach.proposalRestHours); a new order or book
 * note always re-opens it early. */
export const DEFAULT_PROPOSAL_REST_HOURS = [24, 72, 168];

export function proposalRestHoursFrom(outreach: unknown): number[] {
  const o = outreach as Record<string, unknown> | undefined;
  const raw = o?.proposalRestHours;
  if (Array.isArray(raw)) {
    const hours = raw.map(Number).filter((n) => Number.isFinite(n) && n >= 0);
    if (hours.length) return hours;
  }
  return DEFAULT_PROPOSAL_REST_HOURS;
}

function fmtRest(hours: number): string {
  if (hours < 48) return `${Math.round(hours)}h`;
  return `${Math.round(hours / 24)}d`;
}

/** Cool-off gate for proposal-type rules. Returns ok=true when the rule may
 * fire; otherwise why explains the rest, for the audit trace. */
export function proposalGate(
  action: string,
  l: SalesLedger,
  restHours: number[],
  nowMs: number,
): { ok: boolean; why: string } {
  const rows = l.spentLog.filter((r) => r.action === action);
  if (!rows.length) return { ok: true, why: "" };
  const lastAt = rows.reduce((m, r) => Math.max(m, r.at), 0);
  if (l.newestInfoAt !== null && l.newestInfoAt > lastAt) {
    return {
      ok: true,
      why: "re-opened early — new information (an order or book note) since the last proposal",
    };
  }
  const idx = Math.min(rows.length - 1, restHours.length - 1);
  const restMs = Math.max(0, restHours[idx]) * 3600000;
  if (nowMs - lastAt >= restMs) return { ok: true, why: "" };
  const until = new Date(lastAt + restMs).toISOString().slice(0, 16).replace("T", " ");
  return {
    ok: false,
    why: `in cool-off — proposed ${rows.length}× before, rests ${
      fmtRest(restHours[idx])
    } (until ${until} UTC); a new order or book note re-opens it early`,
  };
}

/** A question is pending if ANY line of the trailing assistant run carries a
 * question mark — not only when a line ENDS in one. "Shall I hold one for
 * you? It suits a north room." is still an open question. */
export function hasPendingAsk(trailingRunLines: string[]): boolean {
  return trailingRunLines.some((l) => typeof l === "string" && l.includes("?"));
}

/** One of our own lines as a brief quotes it: no widget tokens, one line, and
 *  long enough to hold a whole answer. Cut at 160, then at 700, the last facts
 *  of a long answer (often the trial) came back a minute later as news. */
const quotable = (l: string) => l.replace(/\{\{[^{}]*\}\}/g, "").replace(/\s+/g, " ").trim().slice(0, 1500);

/** They doubt it will be right for them (itch, too warm, an allergy). */
export function voicesDoubt(lastWords: string | undefined): boolean {
  return DOUBT_RE.test(lastWords ?? "") && !weighsPrice(lastWords ?? "");
}

/** They are weighing the price: after the answer there is always something left to
 *  say, so this first follow-up is not offered silence. */
export function weighsPrice(lastWords: string): boolean {
  return /[$€£]\s?\d|\b(?:pric\w+|cost\w*|expensive|afford\w*|worth|budget)\b/i.test(lastWords);
}

/** The first follow-up's version of spentDoorsNote. Nothing told it what the
 *  answer on their screen had covered, so it offered the same trial again in new
 *  words in about half of the replays. What is left to say depends on what they
 *  raised, and that is decided here. After a price question there is always more,
 *  and offered silence it went quiet in 8 of 8 replays. After a doubt (itch, too
 *  warm) there may be nothing, and made to speak it gave washing tips to someone
 *  who sleeps hot. */
export function toldInAnswerNote(answer: string, lastWords: string): string {
  const said = typeof answer === "string" ? quotable(answer) : "";
  if (!said) return "";
  return ` YOUR ANSWER, still on their screen: "${said}". They have read it. Every fact, offer and policy in it ` +
    "is told, the ones at the end too, and the same point in other words is still the same point. Do not mention " +
    "your answer or what it left out. " + (weighsPrice(lastWords)
      ? "They are weighing the price. Tell them one of these that KNOWLEDGE covers and your answer did not: what " +
        "the price includes, trying it and returning it, repairs, how long it lasts, when it arrives."
      : voicesDoubt(lastWords)
      ? "If your answer did not say how they can try it or return it, tell them that: it lets them settle the " +
        "doubt themselves. If it did, give a fact from KNOWLEDGE that answers the very thing they raised. Only " +
        "when your answer has told them both, hold (set speak to false). Care, colors, the box, the maker, the price and delivery do not answer a " +
        "doubt about how it feels or whether it suits them."
      : "Give them something it leaves out.");
}

/** The brief's SPENT mark for a later check-in: the concierge's own lines
 *  since the shopper last spoke, quoted back, with what they covered marked
 *  spent. ENGAGEMENT & PACING promises "the beat brief marks them"; for a
 *  signed-in patron crossSurfaceRecall does, but an anonymous visitor's
 *  in-panel check-ins got only a pointer to the vary-the-door rule. Live, a
 *  third check-in after two lines about one cloth described the same cloth's
 *  look again half the time ("its dye looks richest in lamplight"): a new
 *  adjective, the same door. Quoting the lines lets the model see the subject
 *  itself, on any site — no product list needed. Empty when there is nothing
 *  on their screen to protect. */
export function spentDoorsNote(
  trailingRunLines: string[],
  names: Array<string | SubjectName> = [],
  raised = false,
): string {
  const lines = trailingRunLines
    .filter((l) => typeof l === "string" && l.trim())
    .slice(-4)
    .map(quotable)
    .filter(Boolean);
  if (!lines.length) return "";
  const named = extractSubjects(lines, names);
  // No hold exit here, on purpose: the first version ended "…or hold", and
  // the drafter held 11 of 12 times while the coach had named a fresh door
  // (care) every time. Spent closes those doors; it is not a reason for
  // silence. The general hold rule (every door truly spent) still applies.
  // The example doors are only for someone who raised nothing: with them, a
  // parent asking about a child's eczema was told about the box.
  return " ALREADY SAID SINCE THEY LAST SPOKE — your own lines, still unanswered on their screen " +
    "(oldest first): " + lines.map((l, i) => `[${i + 1}] "${l}"`).join(" ") + ". Those doors are " +
    "used: do not describe, praise or place the same thing again — a new adjective or a new setting " +
    "for it is the same door. Every fact in them is told, the ones at the end of a long answer too: " +
    "saying one again is not a follow-up." + (named.length ? " (Named in those lines: " + named.join(", ") + ".)" : "") +
    " This is not a reason to go quiet. " + (raised
      ? "What they asked about is still the subject: give a fact on it you have not given yet. Speak that one new line."
      : "This beat's job is a DIFFERENT door, and the same thing may " +
        "be its subject: how it is cared for, what arrives with it, who makes it, how it reaches them — " +
        "or a different thing altogether. Speak that one new line.");
}

/** Whether the visitor's last line is a WRAP-UP — either an explicit "I'm done"
 * (a clear signal even inside a longer sentence) or a BARE farewell/thanks that
 * stands alone. The closing survey rides a genuine goodbye, so a closing that
 * ALSO carries a fresh question ("thanks, but do you ship to Canada?") is NOT a
 * wrap-up: the trailing question re-opens the visit. A lone acknowledgement
 * ("ok", "great") is not a goodbye either — at least one real CLOSER (a thanks,
 * a farewell, an "all set") must be present. Pure and unit-tested so "why did
 * the survey (not) ask?" is a lookup, never a guess. */
export function isWrapUp(text: string): boolean {
  if (typeof text !== "string") return false;
  const t = text.trim();
  if (!t) return false;
  // Explicit conclusion — fires even inside a longer message.
  if (/\b(?:that'?s (?:all|it)(?: for now)?|all done|i'?m (?:all )?done(?: for now)?|nothing else|no more questions)\b/i.test(t)) {
    return true;
  }
  // A bare farewell/thanks only: the WHOLE (short) message is closing words and
  // it asks nothing new. A "?" or any non-closing content disqualifies it.
  if (t.length > 60 || t.includes("?")) return false;
  const ACK = "ok(?:ay)?|alright|all ?right|great|perfect|awesome|cool|wonderful|lovely|brilliant|nice|fab|fantastic|excellent|good";
  const CLOSER =
    "(?:thanks|thank you|thank u|thankyou|thx|ty)(?: so much| very much| a lot| again| heaps)?" +
    "|much appreciated|appreciate(?: it| that)?|appreciated" +
    "|bye+|goodbye|good bye|bye bye|see (?:you|ya)(?: later| around)?|catch you later|later|take care|cheers" +
    "|have a (?:good|great|nice)(?: one| day| night| evening| weekend)?" +
    "|(?:i'?m|im|we'?re|were)(?: all)? (?:good|set|done)|all set|all good|that'?ll be all|good for now" +
    "|no (?:thanks|thank you)|nope|nah";
  const sep = "[\\s,.!…—–-]";
  const re = new RegExp(`^(?:(?:${ACK})${sep}+)*(?:${CLOSER})(?:${sep}+(?:${ACK}|${CLOSER}))*${sep}*$`, "i");
  return re.test(t);
}

/** One of the site's own products, as a line might write it: the display
 *  label, plus aliases such as the variant key ("option-a" for "Option A"). */
export interface SubjectName {
  label: string;
  aliases?: string[];
}

// lower case, accents dropped: "Crème" and "CREME" fold to one form
const foldName = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Extract the concrete SUBJECTS from recent assistant lines — serial numbers,
 * the site's own product names, and the recurring proposal themes — so the
 * spent-subject contract keys on structure instead of a lossy 140-char prefix.
 *
 * `names` is the site's catalogue (index.ts passes SUBJECT_NAMES, built from
 * the stamped variant labels). This used to be a regex of the reference
 * house's three cloths, so every other stamped site matched no product at all. */
export function extractSubjects(lines: string[], names: Array<string | SubjectName> = []): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (s: string) => {
    const k = s.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(s);
    }
  };
  // one whole-word matcher per name; an alias of a single character would
  // match half the alphabet, so those are skipped
  const matchers = names.flatMap((n) => {
    const label = typeof n === "string" ? n : n?.label;
    if (typeof label !== "string" || !label.trim()) return [];
    const forms = [label, ...(typeof n === "string" ? [] : (n.aliases || []))]
      .filter((a): a is string => typeof a === "string")
      .map((a) => foldName(a).trim())
      .filter((a) => a.length >= 2);
    if (!forms.length) return [];
    // a hyphen and a space are the same join ("option-a" / "option a")
    const alt = forms.map((a) => escapeRe(a).replace(/[-\s]+/g, "[-\\s]+")).join("|");
    return [{ label: label.trim(), re: new RegExp(`(?<![\\p{L}\\p{N}])(?:${alt})(?![\\p{L}\\p{N}])`, "u") }];
  });
  for (const line of lines) {
    if (typeof line !== "string") continue;
    for (const m of line.matchAll(/N[ºo°]\s?([\d][\d,.]*)/gi)) {
      push("Nº " + m[1].replace(/[.,]$/, ""));
    }
    const folded = foldName(line);
    for (const n of matchers) if (n.re.test(folded)) push(n.label);
    if (/\bgift\b/i.test(line)) push("the gift proposal");
    if (/\bcompanion\b/i.test(line)) push("the companion proposal");
    if (/\baddress\b/i.test(line)) push("the address subject");
    if (/\{\{action:signin\}\}|\bsign(?:ing)?[ -]?in\b/i.test(line)) {
      push("the sign-in invitation");
    }
  }
  return out;
}

/** A brand's own wording for the two commerce beats. The built-ins speak the
 *  reference house's vocabulary (cloths, rooms, a register card), which is
 *  fine for that house and wrong for everyone else — and a vendored engine
 *  cannot be corrected by editing these, so they come from config. */
export interface ProposalBriefs {
  companion?: string;
  gift?: string;
}

export interface ChooseOpts {
  briefs?: ProposalBriefs;
  restHours?: number[];
  nowMs?: number;
  /** How the give-first/presence beat engages when no sale action qualifies:
   *  'expertise' (default) hands over a piece of house knowledge — right for a
   *  repeat-purchase clientele; 'offer' invites the shopper to SEE or ARRANGE
   *  one concrete thing the page offers (a photo, a video, the documents, a
   *  viewing, an offer) — right for a single-item INQUIRY page, where reciting
   *  facts reads as "inventorying the shopper" and gets vetoed. Set per site via
   *  config.outreach.proactive_style. */
  proactiveStyle?: "expertise" | "offer";
  /** This is the last follow-up of this silence: say goodbye, don't open a door. */
  lastFollowUp?: boolean;
}

/** The Action Table: ordered rules over the ledger. Admin can disable rules
 * via config.beat_actions = { RULE: { enabled: false } } (versioned like every
 * config key). Returns the ONE action this beat performs — or HOLD.
 *
 * KEEP_WARM sits above HOLD by design: when every sales action is spent or
 * resting, the honest move is still PRESENCE — one small, unasked piece of true
 * house expertise (give-first) — not silence. The merchant's live feedback:
 * "too much silence, not enough attempts to engage." Silence is reserved for
 * when even the give-first door was already opened this day on this section. */
export function chooseBeatAction(
  l: SalesLedger,
  overrides: Record<string, { enabled?: boolean }> | undefined,
  opts?: ChooseOpts,
): BeatDecision {
  const now = opts?.nowMs ?? Date.now();
  const restHours = opts?.restHours ?? DEFAULT_PROPOSAL_REST_HOURS;
  const offerFirst = opts?.proactiveStyle === "offer";
  const trace: string[] = [];
  const enabled = (k: string) => !(overrides && overrides[k] && overrides[k].enabled === false);
  const spent = (k: string) => l.spentActions.includes(k);
  // The goodbye stands. Once the close (or its survey) has spoken and the
  // visitor has not answered, nothing else may speak — not KEEP_WARM's fresh
  // daily budget, not a proposal, nothing. True silence until they return.
  if (l.silenceLatched) {
    trace.push("SILENCE_LATCH: the goodbye already spoke since their last word — every door held");
    return { action: "HOLD", detail: "the goodbye stands — silence until the visitor returns", trace };
  }
  const pick = (action: string, detail: string): BeatDecision => {
    trace.push(`${action}: SELECTED`);
    return { action, detail, trace };
  };
  const fail = (k: string, why: string) => trace.push(`${k}: ${why}`);

  // Register colour for the proposal briefs: what they already hold (so a
  // companion names a cloth they do NOT have) and the freshest book facts (so
  // the suggestion fits their life) — with the never-reveal reminder attached,
  // because the client book must never read back as surveillance.
  const clothNote = (() => {
    const parts = Object.entries(l.byCloth ?? {})
      .filter(([, n]) => typeof n === "number" && n > 0)
      .map(([c, n]) => `${n}× ${c}`);
    return parts.length
      ? ` They hold ${parts.join(", ")} — name a variant they do NOT yet have.`
      : "";
  })();
  const bookNote = (l.bookFacts && l.bookFacts.length)
    ? ` The client book notes: ${
      l.bookFacts.map((f) => `"${f}"`).join("; ")
    } — let this shape which cloth or whom it suits, but NEVER quote, cite, or reveal the book itself: knowledge worn lightly, as a good clerk would.`
    : "";

  if (!enabled("FIX_BLOCKED_ORDER")) fail("FIX_BLOCKED_ORDER", "disabled by admin");
  else if (!l.blockedSerials.length) {
    fail("FIX_BLOCKED_ORDER", "no placed order carries a placeholder address");
  } else if (spent("FIX_BLOCKED_ORDER")) {
    fail("FIX_BLOCKED_ORDER", "already raised in the last 24h");
  } else {
    return pick(
      "FIX_BLOCKED_ORDER",
      `Nº ${
        l.blockedSerials.join(", Nº ")
      } still carry placeholder addresses — offer ONCE to take the real ones before the loom starts`,
    );
  }

  const close = (): BeatDecision => pick(
    "GRACEFUL_CLOSE",
    "leave well: one short sentence that names what they were considering and says the door stays open. " +
      "No question, no new fact, no selling",
  );
  // The last follow-up of a silence is a goodbye, whatever else is still unsaid:
  // a proposal nobody answers is what makes the ones before it read as spam.
  if (opts?.lastFollowUp && enabled("GRACEFUL_CLOSE")) {
    if (!spent("GRACEFUL_CLOSE")) return close();
    trace.push("GRACEFUL_CLOSE: already said goodbye in the last 24h");
    return { action: "HOLD", detail: "the last follow-up is a goodbye, and it was already said today", trace };
  }

  if (!enabled("PROPOSE_COMPANION")) fail("PROPOSE_COMPANION", "disabled by admin");
  else if (!l.totalOrders) fail("PROPOSE_COMPANION", "no kept orders");
  else if (!l.postSaleWindow) fail("PROPOSE_COMPANION", "outside the post-sale window");
  else {
    const gate = proposalGate("PROPOSE_COMPANION", l, restHours, now);
    if (!gate.ok) fail("PROPOSE_COMPANION", gate.why);
    else {
      if (gate.why) trace.push(`PROPOSE_COMPANION: ${gate.why}`);
      return pick(
        "PROPOSE_COMPANION",
        (opts?.briefs?.companion ??
          "they bought recently — invite a companion piece for ANOTHER use (never re-sell the one they have).") +
          clothNote + bookNote,
      );
    }
  }

  if (!enabled("PROPOSE_GIFT")) fail("PROPOSE_GIFT", "disabled by admin");
  else if (!l.totalOrders) fail("PROPOSE_GIFT", "no kept orders");
  else {
    const gate = proposalGate("PROPOSE_GIFT", l, restHours, now);
    if (!gate.ok) fail("PROPOSE_GIFT", gate.why);
    else {
      if (gate.why) trace.push(`PROPOSE_GIFT: ${gate.why}`);
      return pick(
        "PROPOSE_GIFT",
        (opts?.briefs?.gift ??
          "invite one bought as a GIFT — the order can carry another name.") + bookNote,
      );
    }
  }

  if (!l.goalUnmetSlug) fail("ADVANCE_GOAL", "no unmet goal");
  else if (!enabled("ADVANCE_GOAL")) fail("ADVANCE_GOAL", "disabled by admin");
  else if (spent("ADVANCE_GOAL:" + l.goalUnmetSlug)) {
    fail("ADVANCE_GOAL", `goal '${l.goalUnmetSlug}' already advanced in the last 24h`);
  } else {
    return pick(
      "ADVANCE_GOAL:" + l.goalUnmetSlug,
      `advance this open goal, tied to the '${l.section || "page"}' section: ${l.goalUnmetLabel}`,
    );
  }

  // Give-first presence: every sales action is spent or resting, but silence
  // is not the only honest option — one small, unasked piece of TRUE house
  // expertise (care, provenance, delivery, what the house stands behind) keyed
  // to where they are reading. Once per section per day; never an ask.
  //
  // The brief below is deliberately brand-NEUTRAL. It used to name this
  // engine's own product ("the box, the mending promise", "general wool
  // knowledge") and shipped that way to a car listing, because the coverage
  // gate's literal scanner lost its place inside this very template literal.
  // Every noun here must describe a SHAPE of fact, never a kind of goods.
  const warmKey = "KEEP_WARM:" + (l.section || "page");
  if (!enabled("KEEP_WARM")) fail("KEEP_WARM", "disabled by admin");
  else if (spent(warmKey)) {
    fail("KEEP_WARM", `already gave the '${l.section || "page"}' ${offerFirst ? "offer-to-show line" : "expertise line"} in the last 24h`);
  } else {
    // Two presence styles. 'offer' (inquiry pages) invites the shopper to SEE or
    // ARRANGE something concrete — never recites facts AT them, which is exactly
    // the "inventorying the shopper" pattern the reach-out judge vetoes.
    const warmDetail = offerFirst
      ? `keep this shopper engaged OFFER-FIRST, not by reciting anything: invite them to SEE or ARRANGE one concrete thing — a specific photo or detail to look at, a video ONLY if one is registered, an in-person viewing, or making an offer — keyed to the '${
        l.section || "page"
      }' section. Name ONE and offer to show or arrange it. ONLY offer what the house has actually made shareable here: NEVER promise a document, image, record, or file (a CARFAX, service invoices, a PDF) is "ready to share" unless it is genuinely available to send in this chat — offering something that isn't set up is a false promise. NEVER recite specs, history, or the shopper's own data back at them, and never tally what is on file; offer to reveal it instead. Warm, brief, one light invitation, no pressure.`
      : `every sales door is spent or resting — GIVE FIRST instead of going quiet: one small, unasked piece of true house expertise keyed to the '${
        l.section || "page"
      }' section (how it is cared for, where it came from, how it arrives, what the house stands behind), warm and brief, no ask, no selling. ONLY a fact the house's own knowledge sections actually state — NEVER write care, handling, condition, or durability guidance from general knowledge of the material or the category; if the house's knowledge is silent here, speak to provenance instead, or hold`;
    return pick(warmKey, warmDetail);
  }

  // The graceful close: several beats in a row have held with nothing new —
  // an endless silent vigil reads as absence, not restraint. One warm goodbye
  // that leaves the door open, once per day, then true silence. (The engine
  // may pair this moment with the closing survey — the NPS gate treats a dry
  // conversation as concluded, with all its other guards intact.)
  const dryWell = (l.heldStreak ?? 0) >= 3 || (l.unansweredBeats ?? 0) >= 4;
  if (!enabled("GRACEFUL_CLOSE")) fail("GRACEFUL_CLOSE", "disabled by admin");
  else if (!dryWell) {
    fail("GRACEFUL_CLOSE", `${l.heldStreak ?? 0} consecutive hold(s), ${l.unansweredBeats ?? 0} beat(s) since their last word — the well is not dry yet`);
  } else if (spent("GRACEFUL_CLOSE")) {
    fail("GRACEFUL_CLOSE", "already said goodbye in the last 24h — now silence really is the answer");
  } else {
    return close();
  }

  trace.push("HOLD: no rule qualified — nothing new and true to say");
  return { action: "HOLD", detail: "every qualified subject is spent or absent", trace };
}

// ── Coach feedback loop — presentation of the "what's landing" digest ────────
// The pure half of the loop (COACH.md §5): turn the raw beat_learning_digest
// jsonb into the private "WHAT'S LANDING LATELY" block the coach weighs — or ""
// when the sample is too thin to be honest signal (a fresh house gets no
// fabricated pattern). Kept here, pure, so it is unit-tested; the DB read lives
// in index.ts (beatLearningBlock).
export interface LearningBucket {
  beat?: string;
  move?: string;
  n?: number;
  reply_rate?: number;
}
export interface LearningDigest {
  window_days?: number;
  total_spoke?: number;
  buckets?: LearningBucket[];
  blocked_total?: number; // reach-out lines the review judge KILLED in the window
  blocked_families?: { family?: string; n?: number }[]; // the top reasons they were killed
}

export function renderLearningDigest(
  digest: LearningDigest | null | undefined,
  minSpoke = 8,
): string {
  if (!digest || typeof digest !== "object") return "";
  const buckets = Array.isArray(digest.buckets) ? digest.buckets : [];
  const totalSpoke = typeof digest.total_spoke === "number" ? digest.total_spoke : 0;
  // The reply-rate block only when there's enough spoken data (below the floor it
  // would be noise). The BLOCKED block below is independent — it matters MOST when
  // little got spoken, because that can be review suppressing the voice.
  let replyBlock = "";
  if (totalSpoke >= minSpoke && buckets.length > 0) {
    const lines = buckets.slice(0, 6).map((b) => {
      const pct = Math.round((Number(b.reply_rate) || 0) * 100);
      return "- " + String(b.move ?? "?") + " on a " + String(b.beat ?? "?") +
        ": " + pct + "% replied (n=" + (Number(b.n) || 0) + ")";
    });
    replyBlock = "[WHAT'S LANDING LATELY — this house's OWN outcomes over the last " +
      (digest.window_days ?? 14) + " days: the share of shoppers who answered within " +
      "half an hour of each kind of proactive line. This is real reaction, not theory.]\n" +
      lines.join("\n") +
      "\nWeigh it: lean toward the moves that are landing and away from the ones that " +
      "aren't; treat a small n as a weak signal, never a rule. Silence after a move is " +
      "itself a signal — if a move keeps getting ignored, a lighter touch (or holding) may beat repeating it.";
  }
  // Veto-aware: a move the review judge keeps killing never SENDS, so it never earns
  // a reply rate — a weak signal above can be SUPPRESSION, not failure. Say so, or the
  // coach quietly abandons the house's own vivid selling for whatever survives review.
  const blocked = typeof digest.blocked_total === "number" ? digest.blocked_total : 0;
  const fams = Array.isArray(digest.blocked_families) ? digest.blocked_families : [];
  let blockedBlock = "";
  if (blocked > 0) {
    const famStr = fams.filter((f) => f && f.family).slice(0, 3)
      .map((f) => String(f.family) + " ×" + (Number(f.n) || 0)).join(", ");
    blockedBlock = "[REVIEW IS ALSO SUPPRESSING MOVES — in this window " + blocked +
      " proactive line" + (blocked === 1 ? "" : "s") + " were BLOCKED by the reviewer before any shopper saw them" +
      (famStr ? " (most often: " + famStr + ")" : "") +
      ". A blocked move is SUPPRESSED, not proof it fell flat: a weak reply rate on a vivid, grounded, TRUE " +
      "selling move can simply mean review kept killing it. Keep reaching for the real, vivid move — the " +
      "recommendation, the sensory picture, the ritual — don't retreat to safe questions because review has " +
      "been strict. If a whole family is over-blocked, that's a rulebook question for the owner, not a signal " +
      "that selling doesn't work here.]";
  }
  return [replyBlock, blockedBlock].filter(Boolean).join("\n\n");
}

// ── NPS — survey trigger, score math, and the customer brief ─────────────────
// Pure so the survey TRIGGER and the SCORE CALCULATION are unit-tested
// (beats_test.ts) — the DB reads/writes, the LLM categorisation, and the beat
// wiring live in index.ts. See NPS.md. The design point: the survey is a beat
// (fire once, at a natural close, gated), and the closed loop reuses the same
// coach/judge/digest machinery as the sales coach.

/** Does an active conversation starter feed this unanswerable question?
 * Order-free token overlap on meaningful words: the gap must share >=60% of
 * its meaningful tokens with the starter, and at least two words (or all of
 * a one/two-word gap). Pure, so Tier-0 starter retirement is provable —
 * a starter is never retired on vibes. */
const STARTER_SMALLS = new Set([
  "the", "and", "are", "for", "you", "your", "what", "how", "that",
  "this", "with", "about", "can", "does", "will", "there", "its",
]);
export function starterFeedsGap(starter: string, gapQ: string): boolean {
  const toks = (s: string) =>
    new Set(s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/)
      .filter((w) => w.length > 2 && !STARTER_SMALLS.has(w)));
  const g = toks(gapQ);
  const st = toks(starter);
  if (g.size === 0 || st.size === 0) return false;
  let hit = 0;
  for (const w of g) if (st.has(w)) hit++;
  if (hit / g.size < 0.6) return false;
  return hit >= 2 || (g.size <= 2 && hit === g.size);
}

/** The exact-match key for a baked starter answer: casefolded, whitespace
 * collapsed, trailing punctuation dropped — so the tap, a retyped copy, and
 * the pinned row all agree. Pure and mirrored nowhere: every writer and
 * reader calls THIS. */
export function normalizeQuestionKey(q: string): string {
  return String(q ?? "").toLowerCase().replace(/\s+/g, " ").trim()
    .replace(/[\s?.!…]+$/u, "");
}

/** The fill-in-the-blank knowledge draft for a gap the model could not
 * ground: only the visitors' own questions plus a blank for the house's
 * answer. Composed HERE, deterministically — never by the model — so an
 * ungrounded draft cannot contain an invented fact. */
/** The judge's defect families. 'invented'/'inventorying'/'plumbing' are
 * the ones a merchant might legitimately want to relax for their own house;
 * a floor never relaxes 'prefilter' (mechanical, always right) — it isn't
 * even offered. Mirror of the judge_findings RPC ladder. */
export type JudgeFamily =
  | "prefilter" | "inventorying" | "invented" | "plumbing"
  | "house_rules" | "etiquette" | "other";

/** Classify a judge veto reason into its defect family. Byte-for-byte the
 * same ladder (same order, same alternations) as the judge_findings RPC —
 * the floor must never disagree with the report about what a block WAS. */
export function classifyJudgeReason(reason: string): JudgeFamily {
  const r = String(reason ?? "");
  if (/^pre-filter:/i.test(r)) return "prefilter";
  // inventorying first: "INVENTORIES the shopper" also contains "invent"
  if (/inventor|recit|read(s|ing)? .{0,12}aloud|stored (data|contact|phone)|records aloud|tally|dossier|scorekeep/i.test(r)) return "inventorying";
  if (/invent|fabricat|unsupported|not authorized|guarantee|refund|discount|not (in|from) house/i.test(r)) return "invented";
  if (/plumbing|template|token|meta|narrat|sign.?in|process talk/i.test(r)) return "plumbing";
  if (/house rules/i.test(r)) return "house_rules";
  if (/question|unsolicited|filler|empty mood|\bscene\b/i.test(r)) return "etiquette";
  return "other";
}

/** Does a proactive line CLAIM the house made an outbound contact — that it
 * already called, phoned, texted, or reached out to the shopper? This is the
 * exact fabrication that leaked live ("I called you Thursday"): an invented
 * outbound-contact claim. Such a claim is TRUE only when a completed ('done')
 * callback is on file; a deterministic pre-filter blocks it otherwise, so a
 * fail-open judge call can never let it through.
 *
 * Two things are deliberately NOT claims: an invitation for the SHOPPER to
 * reach the house ("give us a call", "you can reach us"), and a FUTURE promise
 * of the callback the shopper asked for ("someone will call you") — only the
 * past-tense assertion that a call already happened is caught. */
export function claimsOutboundContact(line: string): boolean {
  const s = " " + String(line ?? "").toLowerCase().replace(/\s+/g, " ") + " ";
  // Invitations for the shopper to contact the house — legitimate, never a claim.
  const invited = /\b(you can|you could|feel free to|give (us|the house|me) a (call|ring)|call us|reach out to us|get in touch with us|contact us|call the (house|shop|studio|mill))\b/;
  // House subject + a PAST/perfect outbound verb.
  const outbound = /\b(i|we|the house|the mill|the shop|the studio|our team|someone here)\b[^.?!]{0,24}\b(called|phoned|rang|texted|messaged|reached out|got in touch|left (you )?(a )?(voice-?mail|message)|tr(ied|ying) (to (call|reach)|calling|reaching) you|followed up (with|by (phone|call)))/;
  // "...called/phoned/... you" — past tense, any subject.
  const calledYou = /\b(called|phoned|rang|texted|messaged|contacted)\s+you\b/;
  const whenICalled = /\b(as|when|since|after)\s+(i|we)\s+(called|phoned|rang|texted|reached out|left|contacted)\b/;
  const claims = outbound.test(s) || calledYou.test(s) || whenICalled.test(s);
  // An invitation with no actual past-tense claim is fine.
  if (invited.test(s) && !claims) return false;
  return claims;
}

/** Does the line say what OTHER customers do ("most people keep theirs…", "some
 * choose…")? Nobody handed the model that, so it is invented social proof, and
 * the model judge still passed "the thing most people notice first". Returns the
 * matched words, so the caller can allow them when the house's own facts say so. */
export function claimsOtherCustomers(line: string): string | null {
  const who = "(?:people|owners|customers|buyers|shoppers|patrons|visitors|folks|families|givers)";
  const does = "(?:keep|buy|choose|pick|give|put|use|leave|love|notice|ask|find|end up|say|tell|want|start)";
  const m = new RegExp(
    `\\b(?:most|many|some|other|a lot of|lots of|plenty of)\\s+(?:of (?:our|the)\\s+)?${who}\\b` +
      `|\\b(?:our\\s+)?${who}\\s+(?:often|usually|tend|always|generally|${does})\\b` +
      `|\\b(?:most|many|some)\\s+${does}\\s+(?:it|theirs|them|one|this)\\b`, "i",
  ).exec(String(line ?? ""));
  return m ? m[0].toLowerCase().replace(/\s+/g, " ") : null;
}

/** Does the line promise something about a person's skin or health ("the simplest
 * choice for sensitive skin", "nothing in it to react to")? The house cannot
 * know that. Weighing it openly is fine: "whether it suits your wife's skin". */
export function promisesForHealth(line: string): string | null {
  const condition = "(?:sensitive[- ]skin\\w*|eczema|allerg\\w+|asthma\\w*|psoriasis)";
  const promise = new RegExp(
    `\\b(?:suits?|suited|best|better|ideal|perfect|safe|safer|safest|simplest|gentle|gentler|gentlest|kinder)\\b[^.?!]{0,30}\\b${condition}` +
      "|\\b(?:nothing|no)\\b[^.?!]{0,40}\\bto (?:react to|irritate)\\b" +
      "|\\b(?:will not|won't|won’t|does not|doesn't|doesn’t) (?:irritate|itch|bother)\\b", "i",
  );
  for (const sentence of String(line ?? "").split(/(?<=[.?!])\s+/)) {
    if (/\b(?:whether|can't|can’t|cannot)\b/i.test(sentence)) continue;
    const m = promise.exec(sentence);
    if (m) return m[0];
  }
  return null;
}

const NUMBER_WORDS: Record<string, string> = {
  two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
  twelve: "12", fifteen: "15", twenty: "20", thirty: "30", forty: "40", fifty: "50", sixty: "60", hundred: "100",
};
const SMALL_WORDS = new Set(("the and for you your yours with that this these those are was were not isn has have had can will its " +
  "from into there their she her hers him his they them which what when who how any all one but would could also just still if " +
  "than then our ours out more most very only same here may might about because over after before").split(" "));

/** The words that carry a sentence, cut to a rough stem: "includes duties" and
 *  "duties included" give the same set. */
function carryingWords(text: string): Set<string> {
  const plain = text.replace(/\{\{[^{}]*\}\}/g, " ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const out = new Set<string>();
  for (const w of plain.split(/[^a-z0-9]+/)) {
    const word = NUMBER_WORDS[w] ?? w;
    if (/^\d+$/.test(word)) out.add(word);
    else if (word.length > 2 && !SMALL_WORDS.has(word)) out.add(word.slice(0, 5));
  }
  return out;
}

/** Does a follow-up tell them only what the lines above it already said? Asked
 *  not to repeat itself, the model still gave "duties and delivery are included"
 *  to someone who had read that a minute earlier, in most replays. A sentence is
 *  a repeat when at least 80% of its carrying words were already used since they
 *  last spoke; the line is one when it has a repeat and nothing new beside it. */
export function repeatsWhatWasSaid(line: string, said: string[]): boolean {
  const told = carryingWords(said.join(" "));
  if (!told.size) return false;
  let repeats = 0;
  for (const sentence of String(line ?? "").split(/(?<=[.?!])\s+/)) {
    const words = [...carryingWords(sentence)];
    if (words.length < 4) continue;
    if (words.filter((w) => told.has(w)).length / words.length < 0.8) return false;
    repeats++;
  }
  return repeats > 0;
}

/** A follow-up that is not the last must not end the conversation: no survey, and
 *  no button that winds it down. The last one, and a close the action table chose,
 *  are not asked. */
export function closesTooEarly(line: string): boolean {
  return /\{\{\s*(?:nps|action:snooze)\b/i.test(line);
}

/** How a follow-up blocked for repeating is recorded. Such a line is only wrong
 *  for the person who has already heard it, so index.ts keeps these out of the
 *  blocked drafts it shows the writer in other conversations. */
export const REPEAT_VETO = "pre-filter: already told them this";

const SENTENCES = new Intl.Segmenter("en", { granularity: "sentence" });

/** A line's sentences, joined back exactly by "". "U.S. delivery" is not an end,
 *  a widget token is never split, and one that follows a sentence stays with it. */
function sentencesOf(line: string): string[] {
  const out: string[] = [];
  for (const { segment } of SENTENCES.segment(String(line ?? ""))) {
    const last = out[out.length - 1] ?? "";
    const insideToken = last.lastIndexOf("{{") > last.lastIndexOf("}}");
    if (out.length && (insideToken || /^\s*(?:\{\{|$)/.test(segment))) out[out.length - 1] += segment;
    else out.push(segment);
  }
  return out;
}

/** The question repeatsWhatWasSaid cannot answer: the same point in new words.
 *  A small model compares each sentence of the draft with our own lines since
 *  they last spoke, and copies out the earlier words before it decides, so the
 *  verdict rests on them. Known answers: evals/judge-calibration.mjs. */
export function retellCheck(line: string, said: string[]): Record<string, unknown> {
  return {
    max_tokens: 400,
    system:
      "You compare a NEW MESSAGE from a shop assistant with the EARLIER MESSAGES the shopper has just read. For each " +
      "numbered sentence of the new message, decide whether it gives them anything they were not already given. " +
      "A sentence REPEATS when its main point is in the earlier messages, even in other words, and even if it adds " +
      "encouragement, a reason to care, or one more detail of the same offer. Earlier: 'It has a five-year warranty.' " +
      "New: 'If anything fails in the first five years, we repair it free, so there is little to worry about.' Repeats. " +
      "A sentence DOES NOT REPEAT when its main point is new: a fact, an answer, a question, a choice to make, or a " +
      "next step that is not in the earlier messages. Being about the same product or the same worry is not a repeat. " +
      "Reply with a single tool call that lists every sentence.",
    tool_choice: { type: "tool", name: "compare" },
    tools: [{
      name: "compare",
      description: "Record, for each sentence of the new message, whether it repeats the earlier ones.",
      input_schema: {
        type: "object",
        properties: {
          sentences: {
            type: "array",
            items: {
              type: "object",
              properties: {
                number: { type: "integer", description: "the sentence's number" },
                main_point: { type: "string", description: "what it tells or offers them, in under 10 words" },
                said_before: { type: "string", description: "the words in the earlier messages that already tell or offer them that, copied exactly; an empty string if there are none" },
                repeats: { type: "boolean", description: "true only if said_before really makes main_point" },
              },
              required: ["number", "main_point", "said_before", "repeats"],
            },
          },
        },
        required: ["sentences"],
      },
    }],
    messages: [{
      role: "user",
      content: "EARLIER MESSAGES:\n" + said.map(quotable).filter(Boolean).map((l) => "- " + l).join("\n") +
        "\n\nNEW MESSAGE:\n" +
        sentencesOf(line).map((s, n) => `${n + 1}. ${describeTokensForJudge(s).trim()}`).join("\n"),
    }],
  };
}

/** What to do with a draft, given that comparison. A repeat at the end is cut and
 *  the rest is sent. Any other repeat blocks the line, and `point` says what was
 *  repeated: allowed to lead into something new, it opened two of three follow-ups
 *  on the live page with the trial or the duties again. A question alone does not
 *  rescue a repeat either. Anything unreadable leaves the line as it was, and a
 *  repeat with no earlier words behind it doesn't count. */
export function readRetell(line: string, input: unknown): { line: string; point: string | null } {
  const rows = (input as { sentences?: unknown } | null | undefined)?.sentences;
  const parts = sentencesOf(line);
  const points = new Map<number, string>();
  for (const r of Array.isArray(rows) ? rows : []) {
    const said = typeof r?.said_before === "string" ? r.said_before.trim() : "";
    if (r?.repeats !== true || !said || !parts[r.number - 1]) continue;
    points.set(r.number - 1, String(r.main_point || said).replace(/\s+/g, " ").trim().slice(0, 90));
  }
  if (!points.size) return { line, point: null };
  const isNewStatement = (s: string, n: number) => !points.has(n) && !/\?/.test(s.replace(/\{\{[^{}]*\}\}/g, ""));
  const point = [...points.values()][0];
  if (!parts.some(isNewStatement)) return { line, point };
  while (points.has(parts.length - 1)) parts.pop();
  // what is left must still say something: not "Take your time with it."
  if (parts.some((_, n) => points.has(n)) || carryingWords(parts.join("")).size < 5) return { line, point };
  return { line: parts.join("").trim(), point: null };
}

/** The floor a merchant may relax. 'prefilter' is mechanical and NEVER
 * relaxable (a malformed token can't be "allowed"); broken output has no
 * family a merchant would loosen either. */
export const FLOOR_FAMILIES: JudgeFamily[] =
  ["invented", "inventorying", "plumbing", "house_rules", "etiquette", "other"];

/** Does the merchant's floor ALLOW a line the judge blocked on this family?
 * Default (no config, or the family unset) = BLOCK — the floor only ever
 * loosens on an explicit merchant choice, never by omission. 'prefilter' is
 * never allowed regardless of config. */
export function judgeFloorAllows(
  family: JudgeFamily,
  floor: Record<string, unknown> | null | undefined,
): boolean {
  if (family === "prefilter") return false; // mechanical — never relaxable
  const v = floor && typeof floor === "object" ? floor[family] : undefined;
  return v === "allow";
}

/** The three named presets, resolved to a per-family policy map. 'standard'
 * blocks every family (today's behaviour). 'facts_only' keeps the honesty
 * families hard (invented, inventorying, house_rules) but lets style/etiquette
 * and plumbing-adjacent lines through. 'strict' is identical to standard here
 * (the judge already blocks all) but names the merchant's intent explicitly. */
export function judgeFloorPreset(name: string): Record<string, "block" | "allow"> {
  const all = (v: "block" | "allow") =>
    Object.fromEntries(FLOOR_FAMILIES.map((f) => [f, v])) as Record<string, "block" | "allow">;
  if (name === "facts_only") {
    return { ...all("block"), etiquette: "allow", plumbing: "allow", other: "allow" };
  }
  return all("block"); // 'strict' and 'standard' both block everything
}

export function composeGapSkeleton(questions: string[]): string {
  const qs = questions.map((q) => String(q ?? "").trim()).filter((q) => q)
    .slice(0, 8).map((q) => `- \u201C${q.slice(0, 200)}\u201D`).join("\n");
  return "Visitors asked, and the concierge had no answer:\n\n" + qs +
    "\n\n**The house's answer** \u2014 replace this line with the facts, then enable:\n\n- \u2026";
}

export type NpsSegment = "promoter" | "passive" | "detractor";

/** Standard NPS banding: 9–10 promoter, 7–8 passive, 0–6 detractor. */
export function npsSegment(score: number): NpsSegment {
  if (score >= 9) return "promoter";
  if (score >= 7) return "passive";
  return "detractor";
}

/**
 * The Net Promoter Score: %promoters − %detractors on a −100..100 scale,
 * rounded. Passives count in the denominator but NEVER the numerator — that is
 * the whole point of the metric. Returns null for an empty set: no responses is
 * not a score of zero, and the difference must stay visible (honest about
 * absence, like renderLearningDigest). Out-of-range scores are ignored.
 */
export function npsScore(scores: number[]): number | null {
  const valid = scores.filter((s) => Number.isFinite(s) && s >= 0 && s <= 10);
  if (valid.length === 0) return null;
  let prom = 0, det = 0;
  for (const s of valid) {
    const seg = npsSegment(s);
    if (seg === "promoter") prom++;
    else if (seg === "detractor") det++;
  }
  return Math.round(((prom - det) / valid.length) * 100);
}

/**
 * Survey RESPONSE RATE — responses ÷ offers, as a whole percent. Null (never a
 * fake 0%) when nothing was offered. Deliberately uncapped: more responses
 * than offers is a data anomaly the dashboard should show, not hide.
 * nps_metrics() in setup.sql mirrors this formula.
 */
export function npsResponseRate(offered: number, responded: number): number | null {
  if (!Number.isFinite(offered) || offered <= 0) return null;
  const r = Number.isFinite(responded) ? Math.max(0, responded) : 0;
  return Math.round((r / offered) * 100);
}

export interface NpsTriggerState {
  enabled: boolean;
  concluded: boolean;              // a natural end reached (order placed / goal met / wrap-up / "that's all")
  alreadySurveyedSession: boolean; // an nps_responses row / offer already exists for this conversation
  sessionDurationMs: number;
  minDurationMs: number;
  lastSurveyedAtMs: number | null; // this customer's most recent submission (any session)
  cooldownMs: number;
  nowMs: number;
}

/**
 * Whether to offer the NPS survey now. A pure gate with the same discipline as
 * proposalGate: fire ONCE, only at a natural close, only for a session worth
 * rating, and never inside the per-customer cooldown. Returns a reason either
 * way so the decision is auditable.
 */
export function npsTriggerGate(s: NpsTriggerState): { ask: boolean; reason: string } {
  if (!s.enabled) return { ask: false, reason: "nps survey disabled" };
  if (s.alreadySurveyedSession) return { ask: false, reason: "already offered this session" };
  if (!s.concluded) return { ask: false, reason: "session not at a natural close" };
  if (s.sessionDurationMs < Math.max(s.minDurationMs, 0)) {
    return { ask: false, reason: "session too short to be worth rating" };
  }
  if (s.lastSurveyedAtMs != null && s.cooldownMs > 0 &&
      s.nowMs - s.lastSurveyedAtMs < s.cooldownMs) {
    return { ask: false, reason: "within the per-customer cooldown" };
  }
  return { ask: true, reason: "session concluded and eligible" };
}

/**
 * What a tapped score should DO (NPS.md — "changing a rating"): revise this
 * conversation's own row, revise the customer's recent row, insert a fresh
 * response — or IGNORE the tap. Revisions are only honored inside the
 * admin-configurable window (`outreach.nps.reviseDays`, 0 = ratings are
 * final); a tap inside the cooldown but past the window writes nothing — it
 * can be neither a correction (window over) nor a new response (the gate
 * never offers inside the cooldown), so a duplicate rating from one person
 * is structurally impossible.
 */
export function npsCaptureAction(s: {
  conversationRowAgeMs: number | null; // null = no row on this conversation
  lastCustomerRowAgeMs: number | null; // null = anonymous, or no prior row
  cooldownMs: number;
  reviseMs: number;                    // 0 = ratings are final once given
}): "revise-conversation" | "revise-recent" | "insert" | "ignore" {
  if (s.conversationRowAgeMs != null) {
    return (s.reviseMs > 0 && s.conversationRowAgeMs < s.reviseMs) ? "revise-conversation" : "ignore";
  }
  if (s.lastCustomerRowAgeMs != null && s.cooldownMs > 0 && s.lastCustomerRowAgeMs < s.cooldownMs) {
    return (s.reviseMs > 0 && s.lastCustomerRowAgeMs < s.reviseMs) ? "revise-recent" : "ignore";
  }
  return "insert";
}

export interface NpsCategoryHit { slug: string; confidence?: number; }

export interface NpsAnalystItem {
  score: number;
  segment?: string;              // derived from the score when absent
  reason?: string | null;        // the customer's own words
  categories?: NpsCategoryHit[];
  transcript?: string[];         // pre-formatted "visitor:/concierge:" lines
  when?: string;                 // ISO date (day precision is enough)
}

/**
 * The analyst's evidence pack — REAL rated sessions rendered for the report
 * writer (the ?npsreport=1 conversational-analytics endpoint). Detractors
 * lead (they carry the actionable signal), then passives, then promoters.
 * Hard caps on sessions and characters keep the model call bounded, and the
 * honesty floor returns '' below minResponses — a report on two data points
 * is an invention, not an analysis.
 */
export function npsAnalystCorpus(
  items: NpsAnalystItem[],
  opts?: { maxSessions?: number; maxChars?: number; minResponses?: number },
): string {
  const o = { maxSessions: 24, maxChars: 24000, minResponses: 3, ...(opts ?? {}) };
  const valid = (items ?? []).filter((i) => i && Number.isFinite(i.score) && i.score >= 0 && i.score <= 10);
  if (valid.length < o.minResponses) return "";
  const rank: Record<string, number> = { detractor: 0, passive: 1, promoter: 2 };
  const segOf = (i: NpsAnalystItem) =>
    (i.segment && rank[i.segment] !== undefined) ? i.segment : npsSegment(i.score);
  const sorted = [...valid].sort((a, b) => rank[segOf(a)] - rank[segOf(b)]);
  const parts: string[] = [];
  let used = 0, n = 0;
  for (const it of sorted) {
    if (n >= o.maxSessions) break;
    const cats = (it.categories ?? []).map((c) => c && c.slug).filter(Boolean).join(", ");
    const lines = [
      `SESSION ${n + 1} — ${it.score}/10 (${segOf(it)})${it.when ? " · " + it.when : ""}`,
      it.reason
        ? `their reason: "${String(it.reason).slice(0, 300)}"`
        : "their reason: (none given)",
      cats ? `categories: ${cats}` : "",
      ...(it.transcript ?? []).slice(0, 12).map((l) => "  " + String(l).slice(0, 240)),
    ].filter(Boolean);
    const block = lines.join("\n");
    if (used + block.length > o.maxChars) break;
    parts.push(block);
    used += block.length;
    n++;
  }
  if (n < o.minResponses) return "";
  return parts.join("\n\n");
}
export interface NpsHistoryItem {
  score: number;
  categories?: NpsCategoryHit[];
  submittedAtMs?: number;
}

/**
 * The actionable half — DETRACTOR REASONS: tally the themes behind
 * less-than-promoter scores (detractors AND passives), most frequent first.
 * This is the "why are they unhappy" signal the coach brief and the dashboards
 * lean on; promoter mentions are excluded so praise never dilutes the concerns.
 */
export function detractorThemes(history: NpsHistoryItem[]): Array<{ slug: string; n: number }> {
  const counts = new Map<string, number>();
  for (const h of history) {
    if (!h || !Array.isArray(h.categories)) continue;
    if (npsSegment(h.score) === "promoter") continue; // only the concerning ones
    for (const c of h.categories) {
      if (!c || typeof c.slug !== "string" || !c.slug) continue;
      counts.set(c.slug, (counts.get(c.slug) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([slug, n]) => ({ slug, n }))
    .sort((a, b) => b.n - a.n || a.slug.localeCompare(b.slug));
}

/**
 * The private, judge-guarded NPS brief the concierge/coach sees for ONE
 * customer (their own history). Leads with segment + trend, then the recurring
 * concerns to address, then a forward-looking play. Empty when the history is
 * too thin to be honest (mirrors renderLearningDigest). Carries the
 * never-quote discipline: the score itself must never be echoed back at the
 * customer — the reach-out judge vetoes scorekeeping, and this is the
 * source-side guard that pairs with it.
 */
export function renderCustomerNps(history: NpsHistoryItem[], minResponses = 1): string {
  const clean = (Array.isArray(history) ? history : [])
    .filter((h) => h && Number.isFinite(h.score) && h.score >= 0 && h.score <= 10);
  if (clean.length < Math.max(minResponses, 1)) return "";
  const ordered = [...clean].sort((a, b) => (a.submittedAtMs ?? 0) - (b.submittedAtMs ?? 0));
  const latest = ordered[ordered.length - 1];
  const prior = ordered.length >= 2 ? ordered[ordered.length - 2] : null;
  const seg = npsSegment(latest.score);
  const rolling = npsScore(ordered.map((h) => h.score));
  let trend = "steady";
  if (prior) {
    if (latest.score > prior.score) trend = "improving";
    else if (latest.score < prior.score) trend = "declining";
  }
  const themes = detractorThemes(ordered).slice(0, 3);
  const lines: string[] = [
    "[NPS — this customer's OWN feedback history. Private: shape your approach with it, " +
    "but NEVER quote a past score, rating, or survey back at them.]",
    `standing: ${seg.toUpperCase()} · latest ${latest.score}/10 (${trend})` +
      (rolling != null && ordered.length > 1 ? ` · rolling NPS ${rolling} over ${ordered.length}` : ""),
  ];
  if (themes.length) {
    lines.push("recurring concerns: " +
      themes.map((t) => `${t.slug}${t.n > 1 ? ` (${t.n}×)` : ""}`).join(", "));
  }
  if (seg === "detractor") {
    lines.push("play it forward: rebuild trust — address the concern proactively, don't defend the score.");
  } else if (seg === "passive") {
    lines.push("play it forward: one genuine improvement on the concern could move them to a promoter.");
  } else {
    lines.push("play it forward: a happy patron — a light, well-timed referral or companion invitation is welcome.");
  }
  return "\n\n" + lines.join("\n");
}

// ── book_appointment slug self-heal ─────────────────────────────────────────
// The reported bug: the model reconstructs a booking type_slug from a human
// TITLE ("mill-tour" from "A tour of the mill"), book_appointment refuses with
// unknown_type, and the model then tells the shopper the calendar/system is
// DOWN — when it is perfectly live. This shapes the recovery the tool hands back
// on an unknown_type/unknown_location refusal: the REAL slugs plus an explicit
// retry-with-a-valid-slug instruction and a hard ban on the false "system is
// down" line. Pure (the caller passes the rows it read from the DB) so the
// contract is unit-tested in beats_test.ts and can never silently regress.
// Returns null for any other reason, so the caller leaves the result untouched.
export type BookSlugRecovery = {
  valid_types: { type_slug: string; title: string }[];
  valid_locations: string[];
  note: string;
};

export function bookSlugRecovery(
  reason: unknown,
  validTypes: { slug: string; title: string }[],
  validLocations: { slug: string }[],
): BookSlugRecovery | null {
  if (reason !== "unknown_type" && reason !== "unknown_location") return null;
  return {
    valid_types: (validTypes || []).map((t) => ({ type_slug: t.slug, title: t.title })),
    valid_locations: (validLocations || []).map((l) => l.slug),
    note: "The type_slug or location_slug is not one the house offers — you likely invented it. " +
      "Call book_appointment AGAIN using EXACTLY a type_slug from valid_types (and a location_slug from " +
      "valid_locations) with the same starts_at. NEVER tell the shopper the calendar/system is down — it " +
      "is live; this was a bad slug.",
  };
}

// ── Canonical widget-token registry — the ONE source of truth ────────────────
// Every {{…}} token the visitor's app renders as real inline UI. The renderable
// pre-filter (RENDERABLE_TOKEN_RE), the reach-out judge's token awareness
// (widgetTokensJudgeNote / describeTokensForJudge), and the studio's token
// reference (served by GET ?tokens=1) ALL derive from this list, so they can
// never drift apart — that drift is what let the judge false-veto a real
// {{action:signin}}. Anything NOT matched here is treated as plumbing and vetoed.
// `pattern` is a regex fragment placed inside ^\{\{( … )\}\}$ ; keep it in lockstep
// with what assets/concierge.js actually renders (a beats test guards the union).
export interface WidgetToken {
  example: string; // canonical form shown in the studio, e.g. "{{action:signin}}"
  pattern: string; // regex fragment matching the token body, e.g. "action:signin"
  label: string; // short name of the control, e.g. "Sign-in button"
  renders: string; // what the widget draws for the visitor
  usage: string; // when the concierge should reach for it
}
export const WIDGET_TOKENS: WidgetToken[] = [
  {
    example: "{{action:signin}}",
    pattern: "action:signin",
    label: "Sign-in button",
    renders: "a “Sign in — the key arrives by mail” button",
    usage: "Close a warm welcome-back to a not-signed-in visitor. Put it on its OWN line.",
  },
  {
    example: "{{action:commission}}",
    pattern: "action:commission",
    label: "Commission button",
    renders: "a “✳ Begin the commission” button",
    usage: "On an unmistakable buying signal — opens checkout from the concierge. Its own line.",
  },
  {
    example: "{{action:snooze}}",
    pattern: "action:snooze",
    label: "Snooze control",
    renders: "an invisible wind-down control that lets a busy visitor defer",
    usage: "Alone on the last line of a goodbye, so the thread can resume later.",
  },
  {
    example: "{{form:<name>}}",
    pattern: "form:[a-z0-9-]{2,40}(:\\d{1,6})?",
    label: "Inline form",
    renders: "an inline form (e.g. the appointment booker)",
    usage: "Collect structured details in-chat — e.g. {{form:appointment}}.",
  },
  {
    example: "{{reply:…}}",
    pattern: "reply:[^{}]{1,200}",
    label: "Quick-reply chip",
    renders: "a tap-to-answer chip carrying the suggested reply",
    usage: "Offer 1–3 easy replies — e.g. {{reply:Tell me about the materials}}.",
  },
  {
    example: "{{nps}}",
    pattern: "nps",
    label: "Rating scale",
    renders: "the 0–10 rating scale",
    usage: "The single rating question at a natural close (handled automatically).",
  },
  {
    example: "{{img:<id>}}",
    pattern: "img:[A-Za-z0-9_-]+",
    label: "Image",
    renders: "an inline image by id",
    usage: "Show a saved image — e.g. {{img:selvedge_number}}.",
  },
  {
    example: "{{video:<id>}}",
    pattern: "video:[A-Za-z0-9_-]+",
    label: "Video",
    renders: "an inline video by id",
    usage: "Show a saved clip — e.g. {{video:mending}}.",
  },
  {
    example: "{{addon:<slug>}}",
    pattern: "addon:[a-z0-9][a-z0-9-]{0,38}",
    label: "Add-on offer",
    renders: "a “＋ add it to your order” pill for a companion piece, at its price",
    usage: "Offer ONE fitting companion piece the visitor can add in a tap — e.g. " +
      "{{addon:care-kit}} — on its OWN line. A tap marks the add as the concierge's own " +
      "recommendation (the register shows it pre-selected).",
  },
];

// A whole line that IS one of these tokens (trimmed) is renderable UI, not plumbing.
export const RENDERABLE_TOKEN_RE = new RegExp(
  "^\\{\\{(" + WIDGET_TOKENS.map((t) => t.pattern).join("|") + ")\\}\\}$",
  "i",
);
const TOKEN_LABELERS = WIDGET_TOKENS.map((t) => ({
  re: new RegExp("^\\{\\{" + t.pattern + "\\}\\}$", "i"),
  label: t.label,
}));

// For the reach-out judge: swap each rendered token for a plain-English description of
// the control it draws, so the model judges the LANGUAGE and can't mistake the raw
// {{…}} syntax for a tool/meta "plumbing" leak (it was told these are legitimate and
// still misfired on one). Non-renderable tokens never reach here — the pre-filter
// vetoes them first — so anything left unmatched is passed through untouched.
export function describeTokensForJudge(line: string): string {
  return String(line || "").replace(/\{\{[^{}]*\}\}/g, (t) => {
    const m = TOKEN_LABELERS.find((x) => x.re.test(t));
    return m ? "[" + m.label + "]" : t;
  });
}

// The judge's WIDGET-CONTROLS note, generated from the registry (never hand-listed,
// so it can't fall out of sync with what actually renders — as the old inline list did,
// which omitted snooze/img/video).
export function widgetTokensJudgeNote(): string {
  return "WIDGET CONTROLS: the visitor's app draws real interactive controls inline. Where the line " +
    "shows a bracketed control — " + WIDGET_TOKENS.map((t) => "[" + t.label + "]").join(", ") +
    " — that is a genuine affordance the app renders for the visitor: customer-facing PRODUCT, never a " +
    "tool/meta/plumbing token. Never veto a line for offering one.";
}

// Majority-vote a set of reach-out judge verdicts (self-consistency). Precision-
// biased: a STRICT majority must vote veto, so a lone spurious veto among passes is
// outvoted and the line survives — matching the design rule that a false veto is the
// worse error. Empty input fails open (pass). When the majority vetoes, the first
// vetoing verdict's reason (and any floor tag) represents the group.
export function tallyJudgeVotes(
  verdicts: { veto: boolean; reason: string; floored?: string }[],
): { veto: boolean; reason: string; floored?: string } {
  const list = (verdicts || []).filter((v) => v && typeof v.veto === "boolean");
  if (!list.length) return { veto: false, reason: "" };
  const vetoes = list.filter((v) => v.veto);
  if (vetoes.length > list.length / 2) {
    const w = vetoes[0];
    return w.floored ? { veto: true, reason: w.reason, floored: w.floored } : { veto: true, reason: w.reason };
  }
  return { veto: false, reason: "" };
}

// Recognition on return is a REAL capability (signing in / leaving an email lets the
// house know the visitor next time), and it is NOT the same as unsolicited outreach.
// The judge kept conflating the two — vetoing legitimate sign-in offers as defect 1
// (meta/plumbing), defect 9 (invented capability), or defect 10 (invented outbound
// contact). This note draws the line so it stops silencing good CTAs while STILL
// catching a fabricated "we'll call/email you" or a completed-callback claim with no
// record behind it.
export const RECOGNITION_JUDGE_NOTE =
  "RECOGNITION IS A REAL CAPABILITY — NOT outreach, NOT meta. Signing in, or leaving an email, lets the house " +
  "RECOGNIZE this visitor when THEY come back and remember their preferences. Offering that is legitimate SERVICE " +
  "describing a real feature — e.g. \"sign in and the house will know you next time\", \"leave your email and I'll " +
  "remember you\", \"so I can serve you as yourself\". NEVER veto these as defect 1 (meta/plumbing narration), " +
  "defect 9 (invented capability), or defect 10 (invented outbound contact): recognition-on-return is exactly what " +
  "signing in does. Separately, the house MAY reference a callback the visitor REQUESTED when the grounding/CALLBACKS " +
  "record shows one — \"the house called you about the tour\" is grounded if a completed callback is on file. What " +
  "REMAINS a defect-10 fabrication: claiming the house will, or did, reach out UNPROMPTED (marketing calls or emails), " +
  "or asserting a specific call/appointment time with no basis in the grounding.";

// ─────────────────────────────────────────────────────────────────────────────
// SITE WATCH — reading a rendered page the way a reader would
//
// The concierge only knows concierge_kb. Copy that lives in hard-coded markup
// or in the CMS is invisible to it, so a page can promise something the bot has
// never heard of. Watching the RENDERED HTML catches both, because both end up
// as markup by the time a browser sees them.
//
// This is deliberately a regex extractor rather than a DOM parse. The job is
// not fidelity — it is a STABLE FINGERPRINT PER SECTION. A parser would give
// prettier text and the same fundamental problem: what counts as a section is a
// judgement call, and headings are the one landmark authors reliably provide.
// ─────────────────────────────────────────────────────────────────────────────

export interface PageChunk {
  key: string;
  heading: string;
  text: string;
}

/** Elements whose contents are never prose. Dropped whole, tags and all. */
const SITE_DROP_TAGS = ["script", "style", "svg", "noscript", "template", "iframe", "canvas"];

// Chrome, not content. A nav carries a cart count and a footer carries a
// copyright year — both change on their own schedule and neither is ever the
// answer to a question, so watching them would mean a draft every January and a
// reviewer who learns to ignore the queue.
const SITE_CHROME_TAGS = ["nav", "header", "footer", "aside"];

const HTML_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘",
  ldquo: "“", rdquo: "”", times: "×", middot: "·", bull: "•",
  Prime: "″", prime: "′", laquo: "«", raquo: "»", lsaquo: "‹", rsaquo: "›",
  deg: "°", trade: "™", reg: "®", copy: "©", euro: "€", pound: "£", frac12: "½",
  eacute: "é", egrave: "è", uuml: "ü", ouml: "ö", auml: "ä", szlig: "ß",
};

export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => safeCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+[0-9]*);/gi, (m, name: string) => {
      const hit = HTML_ENTITIES[name.toLowerCase()];
      return hit === undefined ? m : hit;
    });
}

function safeCodePoint(n: number): string {
  if (!Number.isFinite(n) || n < 0 || n > 0x10ffff) return "";
  try { return String.fromCodePoint(n); } catch { return ""; }
}

/** Slugify a heading into a chunk key — the identity a section keeps across
 *  edits. Derived from the heading rather than position, because inserting a
 *  section at the top would otherwise renumber every section below it and
 *  report the whole page as changed. */
export function chunkKeyFor(heading: string): string {
  const base = decodeEntities(heading)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return base || "section";
}

/**
 * Count-up counters animate from a placeholder to a real figure in JavaScript,
 * so the SERVED html carries the placeholder — almost always `0`:
 *
 *   <div class="bv">$<span id="mktB1" data-count="52506">0</span></div>
 *
 * Read as text that says "$0", and a listing's own market comparison went into
 * a knowledge base as "$0", under the word "Asking". A concierge that quotes
 * the asking price as zero is worse than one that says it does not know.
 *
 * The real number is right there in the attribute, so recover it rather than
 * dropping the element: `data-count` is the common convention, and
 * data-target/data-to/data-value/data-number cover the other count-up
 * libraries. Only a numeric attribute is trusted, and only when the visible
 * text is a bare zero-ish placeholder — an element whose text already says
 * something real is left exactly as authored.
 */
const COUNTER_ATTR = /\sdata-(?:count|target|to|value|number)\s*=\s*["']([-\d.,]+)["']/i;

export function fillCounterPlaceholders(html: string): string {
  return html.replace(
    /<(span|b|strong|em|i|div|td|p)\b([^>]*)>([\s\S]{0,24}?)<\/\1>/gi,
    (whole, _tag, attrs, inner) => {
      const at = COUNTER_ATTR.exec(String(attrs));
      if (!at) return whole;
      // only swap a placeholder: empty, or a bare 0 / 0.00 / 0,00
      const bare = String(inner).replace(/<[^>]*>/g, "").trim();
      if (bare && !/^0(?:[.,]0+)?$/.test(bare)) return whole;
      const real = at[1].trim();
      if (!real || /^0(?:[.,]0+)?$/.test(real)) return whole;
      return `<span>${real}</span>`;
    },
  );
}

function stripTags(html: string): string {
  return decodeEntities(
    fillCounterPlaceholders(html)
      // Block-level ends become spaces so "…done.</p><p>Next…" doesn't weld.
      .replace(/<\/(p|div|li|tr|h[1-6]|section|article|blockquote)>/gi, " ")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]*>/g, ""),
  ).replace(/\s+/g, " ").trim();
}

export interface ExtractOpts {
  /** Sections shorter than this are noise — a stray caption, an empty div.
   *  Drafting a KB entry from six words wastes a reviewer's attention. */
  minChars?: number;
  /** Hard ceiling per section, so one enormous page can't blow the request. */
  maxChars?: number;
  /** Refuse to report on pages with more sections than this. */
  maxChunks?: number;
}

/**
 * Split rendered HTML into heading-delimited sections.
 *
 * Text appearing BEFORE the first heading is kept as an "intro" chunk — on a
 * lot of landing pages the most important sentence on the site sits above the
 * first <h2>, and dropping it would blind the watcher to exactly the copy most
 * likely to be edited.
 */
export function extractPageChunks(html: string, opts: ExtractOpts = {}): PageChunk[] {
  const minChars = opts.minChars ?? 40;
  const maxChars = opts.maxChars ?? 12000;
  const maxChunks = opts.maxChunks ?? 80;
  if (typeof html !== "string" || !html.trim()) return [];

  let body = html.replace(/<!--[\s\S]*?-->/g, "");
  const m = body.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  if (m) body = m[1];
  for (const tag of [...SITE_DROP_TAGS, ...SITE_CHROME_TAGS]) {
    body = body.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi"), " ");
    // An unclosed chrome tag would otherwise swallow the rest of the document.
    body = body.replace(new RegExp(`<\\/?${tag}\\b[^>]*>`, "gi"), " ");
  }

  const parts: Array<{ heading: string; html: string }> = [];
  const headingRe = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
  let last = 0;
  let pending: string | null = null;
  let hit: RegExpExecArray | null;
  while ((hit = headingRe.exec(body)) !== null) {
    const slice = body.slice(last, hit.index);
    if (pending === null) {
      if (stripTags(slice).length >= minChars) parts.push({ heading: "Intro", html: slice });
    } else {
      parts.push({ heading: pending, html: slice });
    }
    pending = stripTags(hit[2]);
    last = hit.index + hit[0].length;
  }
  if (pending === null) {
    // A page with no headings at all is still worth watching — treat the whole
    // body as one section rather than reporting nothing and looking healthy.
    const whole = stripTags(body);
    if (whole.length < minChars) return [];
    return [{ key: "page", heading: "Page", text: whole.slice(0, maxChars) }];
  }
  parts.push({ heading: pending, html: body.slice(last) });

  const out: PageChunk[] = [];
  const seen = new Map<string, number>();
  for (const p of parts) {
    const text = stripTags(p.html).slice(0, maxChars);
    if (text.length < minChars) continue;
    let key = chunkKeyFor(p.heading);
    // Two sections can legitimately share a heading ("Details", "Details").
    // Suffix the later ones so they keep separate identities instead of
    // colliding and looking like one section that keeps rewriting itself.
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    if (n > 0) key = `${key}-${n + 1}`;
    out.push({ key, heading: p.heading.slice(0, 200) || "Section", text });
    if (out.length >= maxChunks) break;
  }
  return out;
}

/**
 * Only public https pages. The sweep runs inside the edge function with the
 * service role in scope, so an admin-set URL is still a request this server
 * makes on someone's behalf — pointed at a loopback or link-local address it
 * becomes a way to read things the internet cannot. Cheap to refuse, and no
 * legitimate storefront lives at 127.0.0.1.
 */
export function safeWatchUrl(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:") return false;
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".internal")) return false;
  if (h === "metadata.google.internal" || h === "169.254.169.254") return false;
  if (/^\[?(::1|fe80:|fc00:|fd)/i.test(h)) return false;
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 192 && b === 168) ||
        (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254)) return false;
  }
  return true;
}

// ── The request contract each model accepts (December 2026) ─────────────────
//
// The 4.7+ and 5.x generations changed what a Messages request may carry, and
// they changed it in ways a FAIL-OPEN call site hides. The reach-out judge and
// the sales coach are both deliberately fail-open: a 400 reads exactly like
// "no verdict" or "no coaching". So pointing them at a model that rejects
// `temperature: 0` does not break anything visibly — it silently ships every
// proactive line UNJUDGED and every draft UNCOACHED.
//
// Every request body passes through adaptRequestForModel() on its way out, so
// the call sites keep stating their INTENT ("must call this tool", "be
// deterministic", "no reasoning pass on a short line") and this one function
// turns that into what the target model accepts. Rules, from the platform's
// migration notes:
//
//   sampling   temperature / top_p / top_k: a 400 on Haiku 5.5, Sonnet 5 and
//              5.5, Opus 4.7, 4.8, 5 and 5.5, Fable and Mythos (any non-default
//              value). Still accepted by Haiku 4.5 and the 4.6 models.
//   tool       a FORCED tool_choice ({type:"tool"} / {type:"any"}) is a 400 on
//              Opus and Sonnet from 5.5 on, and Fable and Mythos from 5.1 on. It
//              becomes {type:"auto"} with the instruction to call that tool.
//              Matched as "from this version on", not as a list: the admin's
//              model picker is live, so it offers a new model the day it ships,
//              and a list written before that day would force the tool and 400.
//              Guessing "auto" for a model that would have taken a forced tool
//              costs nothing; guessing the other way breaks every such call.
//   thinking   Haiku 5.5 THINKS when `thinking` is omitted (Haiku 4.5 did not).
//              Every route here was written for a model that answered straight
//              away, and the proactive ones are latency-critical, so where a
//              caller did not choose, Haiku 5.5 gets thinking disabled — the
//              behaviour the routes were tuned on. (Accepted at effort high or
//              below, which is every route here.) Bigger models keep their own
//              default: a house that picks Opus for a job is choosing depth.
//   room       Those bigger 5.x models think on every request unless told not
//              to (from 5.5 on it cannot be turned off), and the thinking is
//              paid out of max_tokens. The routes here ask for 150 to 1,024, so
//              the thinking could use all of it and leave no answer. Where the
//              caller chose neither thinking nor effort, the ceiling is raised
//              by THINKING_ROOM. It is a ceiling: unused room is not billed.

const NO_SAMPLING_RE = /claude-(haiku-5|sonnet-5|opus-5|opus-4-[78]|fable|mythos)/i;
const NO_FORCED_TOOL_RE = /claude-((opus|sonnet)-5-[5-9]|(fable|mythos)-5-[1-9])(?!\d)/i;
const THINKS_BY_DEFAULT_FAST_RE = /claude-haiku-5/i;
const THINKS_BY_DEFAULT_DEEP_RE = /claude-(opus|sonnet|fable|mythos)-5/i;
const THINKING_ROOM = 4000;

export function adaptRequestForModel(
  body: Record<string, unknown>,
  opts: { strict?: boolean } = {},
): Record<string, unknown> {
  const model = typeof body.model === "string" ? body.model : "";
  const out: Record<string, unknown> = { ...body };
  // Strict first, while tool_choice still names the forced tool (the step
  // below may turn a forced choice into "auto" for models that refuse it).
  const forced = out.tool_choice as { type?: string; name?: string } | undefined;
  if (opts.strict !== false && forced && forced.type === "tool" && forced.name && Array.isArray(out.tools) && STRICT_TOOLS_RE.test(model)) {
    out.tools = (out.tools as unknown[]).map((t) => {
      const tool = t as Record<string, unknown>;
      if (!tool || tool.name !== forced.name || tool.strict !== undefined || !tool.input_schema) return t;
      const schema = strictSchema(tool.input_schema);
      return schema ? { ...tool, input_schema: schema, strict: true } : t;
    });
  }
  if (NO_SAMPLING_RE.test(model)) {
    delete out.temperature;
    delete out.top_p;
    delete out.top_k;
  }
  const tc = out.tool_choice as { type?: string; name?: string } | undefined;
  if (tc && (tc.type === "tool" || tc.type === "any") && NO_FORCED_TOOL_RE.test(model)) {
    out.tool_choice = { type: "auto" };
    const name = tc.type === "tool" && tc.name ? tc.name : "";
    const ask = name
      ? `Respond only by calling the \`${name}\` tool; do not reply in plain text.`
      : "Respond only by calling one of the provided tools; do not reply in plain text.";
    if (typeof out.system === "string") out.system = out.system ? `${out.system}\n\n${ask}` : ask;
    else if (Array.isArray(out.system)) out.system = [...out.system, { type: "text", text: ask }];
    else out.system = ask;
  }
  if (out.thinking === undefined && THINKS_BY_DEFAULT_FAST_RE.test(model)) {
    out.thinking = { type: "disabled" };
  }
  if (out.thinking === undefined && out.output_config === undefined &&
      typeof out.max_tokens === "number" && THINKS_BY_DEFAULT_DEEP_RE.test(model)) {
    out.max_tokens += THINKING_ROOM;
  }
  return out;
}

/** True when the API gave up on matching a strict schema. The 5.6 models can end
 *  that way, and it arrives as a 200, so nothing about the status says so. The
 *  content may hold half a tool call and must not be read (messagesFetch
 *  discards it and asks again without strict). */
export function missedSchema(message: unknown): boolean {
  return !!message && typeof message === "object" &&
    (message as { stop_reason?: unknown }).stop_reason === "schema_enforcement_failed";
}

// ── Strict tool use on forced calls ──────────────────────────────────────────
// Every structured call the engine makes forces one tool (beat_line, the
// judge's verdict, the coach's note, NPS classify, …) and then reads fields
// off the input as if the schema guaranteed them. It did not: without
// `strict`, the schema is guidance. Seen live on 21 Dec 2026 on Haiku 5.5, in
// 10 of 11 "held" proactive beats: the line written into the boolean `speak`
// field (`speak: "Tell me which room…"`), or `speak: true` with the line
// missing. `speak === true` failed, so a good line was silently dropped as a
// hold. Strict tool use makes the API guarantee the input matches the schema.
//
// Strict has rules of its own (structured-outputs schema rules): every object
// must say `additionalProperties: false`; some keywords are a 400 (numeric
// bounds, oneOf, not, array bounds beyond minItems 0/1, open
// additionalProperties); at most 24 optional fields and 16 unions per request.
// strictSchema() adds the `additionalProperties: false` the engine's schemas
// leave out, and returns null for anything it cannot make compliant, so a
// schema strict would reject is sent exactly as before, never as a 400.
const STRICT_TOOLS_RE =
  /claude-(haiku-4-5|haiku-5|sonnet-4-[56]|sonnet-5|opus-4-[15-8]|opus-5|fable-5|mythos-5|mythos-preview)/i;
const STRICT_REJECTS = new Set([
  "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf",
  "oneOf", "not", "maxItems", "uniqueItems", "patternProperties", "dependentSchemas",
  "if", "then", "else", "contains", "propertyNames", "unevaluatedProperties",
]);

/** A copy of `schema` that strict tool use accepts — `additionalProperties:
 *  false` on every object, everything else untouched — or null when it uses
 *  something strict would refuse (then the caller sends it non-strict). */
export function strictSchema(schema: unknown): Record<string, unknown> | null {
  let optional = 0, unions = 0;
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== "object") return node;
    const n = node as Record<string, unknown>;
    for (const k of Object.keys(n)) if (STRICT_REJECTS.has(k)) throw new Error(k);
    if (typeof n.minItems === "number" && n.minItems > 1) throw new Error("minItems");
    if (n.additionalProperties !== undefined && n.additionalProperties !== false) throw new Error("additionalProperties");
    if (Array.isArray(n.type) || Array.isArray(n.anyOf)) unions++;
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(n)) {
      // `properties` and `$defs` map NAMES to schemas — walk the schemas, but
      // never read a property called "not" or "minimum" as a keyword
      copy[k] = (k === "properties" || k === "$defs" || k === "definitions") && v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([pk, pv]) => [pk, walk(pv)]))
        : (k === "enum" || k === "const" || k === "required" || k === "default" || k === "description" || k === "title")
        ? v
        : walk(v);
    }
    if (n.type === "object" || (n.properties && typeof n.properties === "object")) {
      const props = Object.keys((n.properties as Record<string, unknown>) || {});
      const req = new Set(Array.isArray(n.required) ? (n.required as string[]) : []);
      optional += props.filter((p) => !req.has(p)).length;
      copy.additionalProperties = false;
      if (!Array.isArray(copy.required)) copy.required = [];
    }
    return copy;
  };
  try {
    const out = walk(schema) as Record<string, unknown>;
    if (!out || typeof out !== "object" || Array.isArray(out)) return null;
    if (optional > 24 || unions > 16) return null;
    return out;
  } catch {
    return null;
  }
}

/** A yes/no field read as a boolean: true/false, or the strings a model writes
 *  when the schema is not enforced ("true", "no", …). null for anything else. */
export function readBool(v: unknown): boolean | null {
  if (v === true || v === false) return v;
  if (typeof v !== "string") return null;
  const t = v.trim().toLowerCase();
  if (t === "true" || t === "yes") return true;
  if (t === "false" || t === "no") return false;
  return null;
}

/** Read a `beat_line` tool input — `{speak, line}`. With strict tool use this
 *  is a plain read. The tolerance is for a call strict did not cover (the 400
 *  fallback, a model outside STRICT_TOOLS_RE), shaped by what Haiku 5.5 did
 *  without it: the line written into `speak` (`speak: "Tell me which room…"`)
 *  and `speak: true` with the line under another key. Read literally, both
 *  were holds — a written line dropped. Read here, the line goes on to the
 *  judge like any other, so the tolerance never skips a check. `misfiled`
 *  says the input did not match the schema. */
export function readBeatLine(input: unknown): { speak: boolean; line: string; misfiled: boolean } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { speak: false, line: "", misfiled: !!input };
  const i = input as Record<string, unknown>;
  let line = typeof i.line === "string" ? i.line.trim() : "";
  let misfiled = typeof i.speak !== "boolean" || (i.line !== undefined && typeof i.line !== "string");
  let speak = readBool(i.speak);
  if (speak === null && typeof i.speak === "string" && i.speak.trim()) {
    // the line itself, written into the decision field
    if (!line) line = i.speak.trim();
    speak = true;
  }
  if (speak === null) speak = !!line; // no decision written: a written line means speak
  if (speak && !line) {
    // the line under a key the schema does not have — the longest string wins
    for (const [k, v] of Object.entries(i)) {
      if (k === "speak" || k === "line" || typeof v !== "string") continue;
      if (v.trim().length > line.length) { line = v.trim(); misfiled = true; }
    }
  }
  return { speak, line, misfiled };
}

/** `adapted` with the strict step undone: every tool it made strict goes back
 *  to the caller's own definition. null when it made none strict. The safety
 *  net for a strict request the API refuses anyway (a 400 for a rule
 *  strictSchema() does not know): the caller resends this, as before. */
export function withoutAddedStrict(
  adapted: Record<string, unknown>,
  original: Record<string, unknown>,
): { body: Record<string, unknown>; names: string[] } | null {
  if (!Array.isArray(adapted.tools)) return null;
  const mine = new Map<string, unknown>();
  for (const t of Array.isArray(original.tools) ? original.tools : []) {
    const o = t as Record<string, unknown>;
    if (o && typeof o.name === "string") mine.set(o.name, o);
  }
  const names: string[] = [];
  const tools = (adapted.tools as unknown[]).map((t) => {
    const a = t as Record<string, unknown>;
    const o = a && typeof a.name === "string" ? mine.get(a.name) as Record<string, unknown> | undefined : undefined;
    if (a && a.strict === true && o && o.strict === undefined) { names.push(String(a.name)); return o; }
    return t;
  });
  return names.length ? { body: { ...adapted, tools }, names } : null;
}

/** The `anthropic-beta` values that are GA now and only add noise. The API
 *  still accepts them; dropping them is cleanup, never a behaviour change. */
export function stripRetiredBetas(beta: string | null | undefined): string | null {
  if (!beta) return null;
  const kept = beta.split(",").map((b) => b.trim()).filter((b) => b && b !== "prompt-caching-2024-07-31");
  return kept.length ? kept.join(",") : null;
}

// A line that is nothing but a snake_case identifier is a tool the model NAMED
// in its reply instead of CALLING. Seen live on 21 Dec 2026, to a shopper who
// had asked for a person:
//
//   I'll connect you with someone now.
//   request_handoff
//   A person has this ticket and will follow up with you shortly.
//
// The engine already scrubbed function-call XML and {{action:x}} tokens; a bare
// name on its own line slipped through both. Shopper-facing prose never has a
// line that is only `word_word` (optionally backticked or with "()"), so
// removing exactly that line cannot eat real copy. A snake_case word INSIDE a
// sentence is left alone.
const BARE_TOOL_LINE_TEST = /^[ \t]*`?[a-z][a-z0-9]*(?:_[a-z0-9]+)+(?:\(\))?`?[ \t]*$/m;
const BARE_TOOL_LINE_ALL = /^[ \t]*`?[a-z][a-z0-9]*(?:_[a-z0-9]+)+(?:\(\))?`?[ \t]*$/gm;

export function hasBareToolLine(t: string): boolean {
  return BARE_TOOL_LINE_TEST.test(t || "");
}

export function stripBareToolLines(t: string): string {
  if (!t || !BARE_TOOL_LINE_TEST.test(t)) return t;
  return t.replace(BARE_TOOL_LINE_ALL, "").replace(/\n{3,}/g, "\n\n").trim();
}

// ── One question a reply ─────────────────────────────────────────────────────
// Asked for a question and tap-to-answer pills, the model often writes the pill
// choices out as a second question: "Where does she sit? Her armchair, or the
// porch? {{reply:Her armchair}} {{reply:The porch}}". Told plainly not to, with
// that very example, it still did so in a third of live gift replies. The
// choices are already in the pills, so the repeat is dropped as the reply streams.
const ASKS_ITS_OWN = new RegExp(
  "^(?:and |but |or |so )?(?:what|which|who|whom|whose|where|when|why|how|is|are|was|were|am|do|does|did|" +
    "can|could|will|would|shall|should|may|might|must|has|have|had|if|tell)\\b", "i");

/** Is this sentence only the choices for the question before it? */
export function isEchoedChoices(sentence: string): boolean {
  const s = sentence.trim().replace(/^[\u2014\u2013:,-]+\s*/, "");
  if (!s.endsWith("?") || s.split(/\s+/).length > 16) return false;
  if (!/,|\bor\b/i.test(s)) return false;
  return !ASKS_ITS_OWN.test(s);
}

/** Streams text through, holding back only the sentence that follows a question
 *  until it is known not to be an echo of it. */
export class EchoFilter {
  private held: string | null = null;
  push(delta: string): string {
    let out = "";
    for (const ch of delta) {
      if (this.held === null) {
        out += ch;
        if (ch === "?") this.held = "";
        continue;
      }
      this.held += ch;
      if (ch === "?") {
        if (!isEchoedChoices(this.held)) out += this.held;
        this.held = "";
      } else if (ch === "\n" || ch === "." || ch === "!" || this.held.endsWith("{{") || this.held.length > 160) {
        out += this.held;
        this.held = null;
      }
    }
    return out;
  }
  end(): string {
    const rest = this.held ?? "";
    this.held = null;
    return rest;
  }
}

export function dropEchoedChoices(text: string): string {
  if (!text || text.indexOf("?") === text.lastIndexOf("?")) return text;
  const f = new EchoFilter();
  return f.push(text) + f.end();
}

/** Whether a long reply is probably still being read, from its length and how
 *  long they have been quiet. The widget already waits ~300ms a word (90s at
 *  most) before the first follow-up. Judged on length alone, every long reply
 *  counted as unread for good: the first follow-up held, was asked for again as
 *  the first, and held again, so no follow-up or goodbye ever came. The
 *  allowance here is a little under the widget's, so its timer always clears it. */
export function stillReadingReply(words: number, quietSeconds: number): boolean {
  return words > 80 && quietSeconds < Math.min(80, words * 0.25);
}

// ── Follow-ups: one job each ─────────────────────────────────────────────────
// Told only to say "something new" on a timer, the concierge sent one silent
// visitor seven lines in twelve minutes: scenes by a lamp, what "some people" do
// with theirs, the same sign-in invitation twice. Each follow-up now has one job
// that takes the shopper a step further, and the last one is a goodbye.

export interface FollowUpMoment {
  /** follow-ups since they last spoke, this one included */
  count: number;
  /** the widget's budget for this silence ends with this line */
  last: boolean;
  /** they have said something in this conversation */
  spoke: boolean;
  /** the graded sales stage, when there is one */
  stage: string | null;
  signedIn: boolean;
  /** a sign-in invitation is already in this conversation */
  invitedBefore: boolean;
  /** what they last wrote, contact details masked */
  lastWords?: string;
}

/** A worry about whether it will be right for them, which no fact fully settles. */
const DOUBT_RE =
  /\b(?:worr(?:y|ied|ies)|concern(?:ed|s)?|afraid|nervous|unsure|not sure|allerg\w*|sensitive|itch\w*|eczema|asthma|scratch\w*|prickl\w*|(?:sleep|run) (?:hot|warm|cold)|too (?:hot|warm|cold|heavy|big|small|thick|thin|much|expensive))\b/i;

/** Whether the shopper's last message asked something or voiced a worry, so a
 *  later follow-up must stay on it. "The green one looks nice" did neither.
 *  Decided here because the model did not keep the two apart when asked to.
 *  A plain price, delivery or returns question is settled by its answer: held
 *  open, the next line only repeated the price. */
export function raisedAPoint(text: string | undefined): boolean {
  const t = (text ?? "").trim();
  if (!t) return false;
  const asks = t.includes("?") ||
    /^(?:is|are|am|will|would|does|do|did|can|could|should|has|have|how|what|which|why|when|where|who)\b/i.test(t);
  const settled = /\b(?:how much|price[sd]?|cost\w*|ship\w*|deliver\w*|arriv\w*|how long|how soon|return\w*|refund\w*)\b/i.test(t);
  return (asks && !settled) || DOUBT_RE.test(t);
}

/** Keeps a later follow-up on what the shopper raised. Without it the line was
 *  picked from a list of handy facts: washing tips for someone who runs hot. */
function stayWithThem(lastWords?: string): string {
  const words = (lastWords ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
  if (!raisedAPoint(words)) return "";
  return ` They last wrote: "${words}". That comes before any list above. Find the sentence in KNOWLEDGE that ` +
    "answers it most directly and tell them that, unless your answer already did; then another fact on that very " +
    "point, or how they can find out for themselves. State it and end there: do not add what it leads to ('so it " +
    "will...', 'which means...') unless KNOWLEDGE says so, and do not offer to explain something else.";
}

export const FOLLOWUP_STYLE =
  "HOW IT READS: like a message from a helpful person who was just talking with them. One idea, " +
  "one or two short sentences, under 30 words, everyday words. It must connect to something they said, asked, " +
  "or are looking at. Do not paint a scene ('Picture it...', 'Imagine...'), do not say what other customers do or " +
  "where they keep theirs, and do not claim a look, feel, or effect that KNOWLEDGE does not state. Never " +
  "mention that they went quiet, and do not bring up how few are left. If you already recommended one " +
  "option, stay with it: a second, different recommendation undoes the first. When they raised skin, an " +
  "allergy, pain or another health matter, say only what it is made of, how it is certified, or how they can try " +
  "it. Never say or hint that it, or one version of it, will suit them or not bother them.";

export function followUpJob(m: FollowUpMoment): string {
  const noInvite = " Do not invite them to sign in.";
  if (!m.spoke) {
    return "JOB: BE USEFUL ABOUT WHAT THEY ARE READING. They have not said anything yet. Give one fact from " +
      "KNOWLEDGE about the very thing on their screen, the one that would help someone decide about it: washing " +
      "only if they are reading about care, how the choices differ if they are looking at them, what happens " +
      "after ordering or how returns work if they are at the order form. Do not bring up the price unless that " +
      "is what they are reading about. You may add what you can help with." + noInvite;
  }
  if (m.last) {
    return "JOB: LEAVE WELL. This is your last line before you go quiet. One short sentence, close to one of " +
      "these, with their own subject in it: 'No rush. If you want to talk more about SUBJECT, I'm here.' or 'Take " +
      "your time deciding on SUBJECT. I'm here when you want to pick it up.' SUBJECT is the thing itself in plain " +
      "words, never 'your question' or 'whatever you were asking about'. No question mark, no new fact, no pitch, no advice." +
      (m.signedIn || m.invitedBefore ? noInvite
        : " They are not signed in, so add a second short sentence saying that if they sign in you will remember " +
          "this for next time, then {{action:signin}} on its own line. Never send that button without the " +
          "sentence that explains it.");
  }
  if (m.stage === "won") {
    return "JOB: LOOK AFTER THEM. They have already ordered. Tell them one useful thing about what happens next or " +
      "how to look after it. Do not sell." + noInvite;
  }
  if (m.count <= 1 && voicesDoubt(m.lastWords)) {
    // "Nothing else is worth saying until that is settled" stood here for half an
    // hour: it went quiet, or said goodbye and showed the survey, seconds after they asked.
    return "JOB: HELP THEM SETTLE THEIR DOUBT. They asked because they are not sure it is right for them. Tell them, " +
      "in one statement, how they can try it and return it, or a fact on that very point. The conversation is still " +
      "open: do not say goodbye. Do not ask which version they like, offer a comparison, or bring up ordering." + noInvite;
  }
  if (m.count <= 1) {
    return "JOB: PICK UP THEIR THREAD. Continue the last thing they said or asked and make their next decision " +
      "easier: the one fact they would ask for next that you have not told them, or a choice they can answer with a tap. If they said they want " +
      "one, stop describing it: tell them what the next step asks of them, with the house's own button for it on " +
      "its own line. If they are only looking or asked for time, ask for nothing: one useful fact about what is on " +
      "their screen, or hold." + noInvite;
  }
  if (m.stage === "ready") {
    return "JOB: MAKE IT EASY. They are close to ordering. Say in one line what the next step is and what it asks " +
      "of them, and put the house's own button or form for it on its own line." + noInvite;
  }
  if (m.stage === "evaluating" || m.stage === "objection") {
    return "JOB: CLEAR THE LIKELY DOUBT. Give one fact from KNOWLEDGE that settles what someone weighs at this " +
      "point, such as what the price includes, how it can be returned, or how long it lasts. Choose one they " +
      "have not been told yet." + stayWithThem(m.lastWords) + noInvite;
  }
  return "JOB: HELP THEM CHOOSE. If you have not recommended anything yet, recommend one thing and give the reason " +
    "in terms of what they told you. If you have, do not name or describe it again: tell them whichever of these " +
    "KNOWLEDGE covers, they have not heard, and would help most now: how trying it and returning it works, when it " +
    "would arrive, or what the price covers. Speak about washing only if they asked about care. Hold only if they " +
    "have heard all of that." + stayWithThem(m.lastWords) + noInvite;
}
