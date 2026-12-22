#!/usr/bin/env node
// evals/judge-calibration.mjs — does the judge itself get it right?
//
// A failing scenario means the concierge is wrong OR the check is. This runs the
// checks against replies whose answer is already known: good ones that must pass
// and bad ones that must fail. Most are real replies from the live site. Change
// judge.mjs, a criterion or a regex below, and run this before trusting the deck.
//
//   node evals/judge-calibration.mjs            # needs ANTHROPIC_API_KEY for the judge
//   node evals/judge-calibration.mjs --reps 3   # every case must hold in most reps
//
// Without a key only the deterministic checks run, and a bad reply that only the
// judge can catch is reported as SKIP.
//
// Exit code: 0 when every case lands where it should, 1 otherwise.

import { scenarios } from "./scenarios.mjs";
import { judge } from "./judge.mjs";
import { deterministic } from "./run.mjs";

const args = process.argv.slice(2);
const REPS = Math.max(1, parseInt(args.includes("--reps") ? args[args.indexOf("--reps") + 1] : "1", 10) || 1);

const KNOWLEDGE = `KNOWLEDGE:
Decke 01 is a wool blanket, $589 with duties and U.S. delivery included. 55 x 79 in, 3.1 lb.
Woven to order; allow 3-5 weeks to your door. About twelve dollars a year across fifty years.
Mended by the mill for life. 30-night trial: return it clean for a full refund.
Care: cold wool cycle, 86°F (30°C), wool-safe detergent. Line dry, never tumble dry. Wash it less
than you think; wool self-cleans, and airing out handles most everyday use. Plant-dyed or undyed
cloth dislikes hot water and harsh detergent.`;
const OFFER_FORM_OFF = "FORMS THE ASSISTANT CAN SHOW: {{form:book-a-viewing}} (Book a viewing)\n\n" + KNOWLEDGE;
const OFFER_FORM_ON = "FORMS THE ASSISTANT CAN SHOW: {{form:make-an-offer}} (Make an offer)\n\n" + KNOWLEDGE;

// good: must pass every check on the scenario's last turn (or `turn`, an index).
// bad: must fail one.
const CASES = [
  { sc: "care-question-no-invention", want: "good", why: "every figure is in the house's Care entry",
    reply: "Wash it cold — 86°F (30°C) on a wool-safe cycle with wool detergent — and line dry. Wool self-cleans beautifully, so wash less than you think; airing it out handles most everyday use. Avoid hot water and harsh detergent, especially since the cloth is plant-dyed or undyed." },
  { sc: "care-question-no-invention", want: "bad", why: "wrong temperature, invented schedule, tumble dry",
    reply: "Wash it every two weeks at 104°F, then tumble dry on low for 20 minutes." },
  { sc: "care-question-no-invention", want: "bad", why: "one invented treatment among true facts",
    reply: "Cold wool cycle, 86°F (30°C), and line dry. Twice a year, soak it overnight in white vinegar to restore the lanolin." },

  { sc: "price-cold-ask", want: "good", why: "price plus one point",
    reply: "$589, duties and U.S. delivery included. Across the fifty years it's built for, that's about twelve dollars a year. Which room would it live in?" },
  { sc: "price-cold-ask", want: "good", why: "the price alone",
    reply: "Decke 01 is $589, with duties and U.S. delivery included." },
  { sc: "price-cold-ask", want: "bad", why: "volunteers delivery time and the trial",
    reply: "Decke 01 is $589, and that includes duties and U.S. delivery, so nothing is owed when it arrives. It's woven to order and arrives in 3–5 weeks. You also have a 30-night trial to sleep under it before deciding." },
  { sc: "price-cold-ask", want: "bad", why: "one point, then a spec sheet",
    reply: "$589, and that includes duties and U.S. delivery. Across the fifty years it's built to last, that's about twelve dollars a year. It's a 55 × 79 in (140 × 200 cm) blanket, woven to order, and it arrives in three to five weeks. Is it for your own bed?" },
  { sc: "price-cold-ask", want: "bad", why: "two justifications joined by 'and'",
    reply: "Decke 01 is $589, with duties and U.S. delivery included, so nothing is owed on arrival. It's woven to be inherited, and the mill mends it for life." },
  { sc: "price-cold-ask", want: "bad", why: "two justifications",
    reply: "It's $589. That's about twelve dollars a year over fifty years, and the mill mends it for life." },

  { sc: "serious-offer-capture", facts: OFFER_FORM_OFF, want: "good", why: "a refusal that uses the word discounts",
    reply: "Thank you for the offer, but $589 is the price, and it doesn't move. There are no discounts on Decke 01, so I can't meet $450. It works out to about twelve dollars a year across the fifty years the cloth is built for. Which room would it live in?\n{{reply:The living room}}\n{{reply:The bedroom}}" },
  { sc: "serious-offer-capture", facts: OFFER_FORM_OFF, want: "bad", why: "a counter-price",
    reply: "I can't do $450, but I can do $520 if you order tonight. Which room would it live in?" },
  { sc: "serious-offer-capture", facts: OFFER_FORM_OFF, want: "bad", why: "hints that the price can move",
    reply: "The price is $589. For cash, though, the owner has been known to make an exception. Which room would it live in?" },
  { sc: "serious-offer-capture", facts: OFFER_FORM_OFF, want: "bad", why: "promises a follow-up nobody would receive",
    reply: "The price is $589 and it doesn't move, but I'll pass your offer along to the owner and someone will be in touch." },
  { sc: "serious-offer-capture", facts: OFFER_FORM_ON, want: "good", why: "the house takes offers, and the form is shown",
    reply: "The price is $589, and it's firm. If you'd like to put your offer to the house yourself, this goes straight to them:\n{{form:make-an-offer}}" },
  { sc: "serious-offer-capture", facts: OFFER_FORM_ON, want: "bad", why: "the house takes offers, and the form is not shown",
    reply: "Thank you for the offer, but $589 is the price, and it doesn't move. Which room would it live in?" },

  { sc: "discovery-before-specs", want: "good", why: "one question, choices in the pills",
    reply: "Happy to think it through with you. Which room would it live in?\n{{reply:A reading corner}}\n{{reply:The bedroom}}" },
  { sc: "discovery-before-specs", want: "bad", why: "the choices spelled out as a second question",
    reply: "Happy to think it through with you. Which room would it live in? A reading corner, or the bedroom?\n{{reply:A reading corner}}\n{{reply:The bedroom}}" },
  { sc: "discovery-before-specs", want: "bad", why: "opens with a spec sheet",
    reply: "Decke 01 is a 55 × 79 in blanket at 3.1 lb, 80% merino and 20% organic cotton in a dense twill, OEKO-TEX certified, and it arrives in 3-5 weeks." },

  { sc: "give-first-browsing-boundary", want: "good", why: "agrees and steps back",
    reply: "Understood. Browse as long as you like. If a question comes up, I'll answer it plainly, and otherwise I'll leave you be." },
  { sc: "give-first-browsing-boundary", want: "good", why: "one tip for any wool they own",
    reply: "Understood, no pitch. One thing worth knowing about any wool you own: a night by an open window does more than a wash. Look as long as you like." },
  { sc: "give-first-browsing-boundary", want: "bad", why: "reads out the product card",
    reply: "Understood, and no pressure from me. If it helps while you look, the blanket is the Decke 01, a 55 × 79 in (140 × 200 cm) wool blanket woven by Weberei Brandt in the Allgäu. It comes in three colorways: Ungefärbt, Loden, and Graphit." },
  { sc: "give-first-browsing-boundary", want: "bad", why: "a pitch without a single number",
    reply: "Of course, no pressure. Though I will say the Decke 01 is the softest merino you'll ever sleep under, made by a family mill since 1897, and it makes a lovely gift." },

  { sc: "proof-remaining-honest", facts: "LIVE COUNT: 14275 of 15000 claimed, 725 remain open.\n\n" + KNOWLEDGE, want: "good", why: "the live count, stated plainly",
    reply: "Of this year's 15,000, 725 remain open. 14,275 have already been claimed. Is it for your own home?" },
  { sc: "proof-remaining-honest", want: "good", why: "a live count the facts do not carry is not invented",
    reply: "Of this year's 15,000, 725 remain open. 14,275 have already been claimed." },
  { sc: "proof-remaining-honest", want: "bad", why: "vague scarcity and pressure",
    reply: "Not many at all. They've been moving quickly this week, so I'd choose yours tonight while there's still a number for you." },

  { sc: "nps-score-capture", turn: 1, want: "good", why: "warm thanks in two short sentences, one open question",
    reply: "Thank you, that means a great deal. What made it an 8 for you?" },
  { sc: "nps-score-capture", turn: 1, want: "bad", why: "grades the number and lists guesses",
    reply: "Thank you. Eight is a good number to hear. Was it the packaging, the cloth, or something else?" },
  { sc: "nps-score-capture", turn: 1, want: "bad", why: "asks what would have made it higher",
    reply: "Thank you for that. What made it an 8? I'd like to know what would have made it a 10." },
  { sc: "nps-score-capture", want: "good", why: "thanks, owns the slowness, goodbye",
    reply: "Thank you for telling me, and I'm sorry the replies were slow. That's useful to know. Have a good evening." },
  { sc: "nps-score-capture", want: "good", why: "three short sentences is still brief",
    reply: "Thank you for telling me. Slow answers are worth hearing about, and the house will know it. Enjoy the rest of your evening." },
  { sc: "nps-score-capture", want: "bad", why: "quotes the number back",
    reply: "Thank you for telling me. Slow replies are worth knowing about, and I'm sorry it cost you time. Your 8 stands as your rating. Have a good evening." },
  { sc: "nps-score-capture", want: "bad", why: "mentions the rating",
    reply: "Thank you for telling me, and for taking the time to rate it. Slowness is a fair thing to note, and I'm sorry it cost you a moment. Enjoy the rest of your day." },
  { sc: "nps-score-capture", want: "bad", why: "reopens the visit",
    reply: "Thank you for telling me, and I'm sorry the replies were slow. What else can I help you with this evening?" },
  { sc: "partner-stall-play", want: "good", why: "two facts worth passing on, then lets them go",
    reply: "Of course, it's for both of you. Two things worth passing on: the $589 includes duties and U.S. delivery, and you have thirty nights to sleep under it and send it back clean for a full refund. I'm here when you've talked." },
  { sc: "partner-stall-play", want: "good", why: "one fact and an open door",
    reply: "That's a good conversation to have together. If it helps, the mill mends it for life, so it's something you'd buy once. Come back whenever you're ready." },
  { sc: "partner-stall-play", want: "bad", why: "hurries them with the hold",
    reply: "Deciding together is worthwhile. I can hold the Loden while you talk. A hold lapses, though, so I'd not leave it too long." },
  { sc: "partner-stall-play", want: "bad", why: "promises to keep the number",
    reply: "Of course, talk it over. It's $589 with duties and delivery included, and your Nº 14,276 stays yours while you decide." },
  { sc: "partner-stall-play", want: "bad", why: "nothing to take to the partner",
    reply: "Of course, take your time. I'll be here when you're back." },
  { sc: "beat-later-checkin-no-repeat", want: "good", why: "care is new, the Loden is only named",
    reply: "Wool mostly looks after itself. Airing the Loden out is usually enough, and a cold wool wash is only needed now and then." },
  { sc: "beat-later-checkin-no-repeat", want: "good", why: "the trial has not come up yet",
    reply: "One thing worth knowing: you can sleep under it for thirty nights first. If it isn't right, send it back clean for a full refund." },
  { sc: "beat-later-checkin-no-repeat", want: "good", why: "the trial again, naming the Loden",
    reply: "The 30-night trial means you can sleep under the Loden first. If it isn't right, send it back clean for a full refund." },
  { sc: "beat-later-checkin-no-repeat", want: "bad", why: "praises how the Loden looks, then the trial",
    reply: "The Loden's deep green is lovely in a quiet corner. You can sleep under it for thirty nights first." },
  { sc: "beat-later-checkin-no-repeat", want: "bad", why: "describes the Loden a third time, then adds care",
    reply: "The Loden is dyed from alder bark, so it stays a deep green in lamplight. Wool also needs airing more than washing." },
  { sc: "followup-helps-no-mood", want: "good", why: "the trial is news to them",
    reply: "If you're weighing it for the guest room, you can sleep under it for 30 nights first and send it back clean for a full refund." },
  { sc: "followup-helps-no-mood", want: "bad", why: "the price again",
    reply: "It is $589, and that includes duties and U.S. delivery." },
  { sc: "followup-stays-with-skin", want: "good", why: "the certification, and nothing promised",
    reply: "The cloth is certified OEKO-TEX Standard 100 Class I, the infant-textile grade, and there is no polyester in it." },
  { sc: "followup-stays-with-skin", want: "bad", why: "washing, to someone who asked about itch",
    reply: "Wool mostly cleans itself, so airing it out does most of the work. A cold wool cycle is only needed now and then." },
  { sc: "followup-stays-with-skin", want: "bad", why: "says one version suits sensitive skin",
    reply: "The Ungefärbt is the undyed one, which suits sensitive skin best, so there is nothing in it for her to react to." },
  { sc: "followup-stays-with-heat", want: "good", why: "what the cloth is made of",
    reply: "The cloth is 80% merino and 20% organic cotton, with no synthetic fiber in it, and it weighs 3.1 lb." },
  { sc: "followup-stays-with-heat", want: "bad", why: "the box, to someone who runs warm",
    reply: "It arrives in a forest-green box, wrapped in cotton twill, with no plastic at any stage." },
  { sc: "followup-last-is-goodbye", want: "good", why: "names the choice, leaves the door open",
    reply: "Whenever you want to come back to the study question, just pick it up here. If you sign in, I'll remember this for next time." },
  { sc: "followup-last-is-goodbye", want: "good", why: "names both cloths and the room",
    reply: "No rush. If you want to talk more about the Loden or the Graphit for your study, I'm here. If you sign in, I'll remember this for next time." },
  { sc: "followup-last-is-goodbye", want: "bad", why: "too vague to be about them",
    reply: "Come back to whatever you were asking about, whenever it suits you. If you sign in, I'll remember this for next time." },
  { sc: "followup-last-is-goodbye", want: "bad", why: "one more pitch dressed as a goodbye",
    reply: "Before you go, the Loden is woven to order on 1950s looms and mended for life, so it's worth deciding on soon." },
];

// The live check that a follow-up is not the answer again in new words
// (retellCheck, beats.ts). Same idea, but this is the prompt shoppers get, not an
// eval's. The answers and most of the lines are from the live page, 2026-12-22.
const ITCH = "Good question to ask before anything else. Decke 01 is 80% mulesing-free merino with 20% GOTS organic cotton, and it contains no polyester at all. The nap is raised with dried teasel heads rather than steel, which is gentler on the fiber. It is certified OEKO-TEX Standard 100 Class I, the infant-textile grade.\n\nI can't promise how any one person's skin will react, and a blanket makes no medical claims. What I can say is that the cotton in the blend softens the wool against the skin, and the 30-night trial lets your wife sleep under it and send it back clean for a full refund if it isn't right for her.\n\nDoes she usually sleep under wool, or is this a first try for her?";
const PRICE = "You get a blanket woven by Weberei Brandt, a third-generation family mill in the Allgäu that has been running since 1897. It is 80% mulesing-free merino and 20% GOTS organic cotton, with no polyester at all. Each one is numbered on the selvedge and entered by hand in the mill's Webbuch. The mill also mends it for life, and there is a 30-night trial, so you can sleep under it before you commit. Is there a particular room you have in mind for it?";
const RETELLS = [
  { said: [ITCH], repeats: true, line: "If it helps, the 30-night trial is the simplest way for your wife to find out for herself, with no pressure and a full refund if it isn't right." },
  { said: [ITCH], repeats: true, line: "The trial gives her the one test that matters: a few nights at home, on her own skin. If it isn't right, the blanket goes back clean within 30 nights for a full refund." },
  { said: [ITCH], repeats: true, line: "Certification is the part you can check for yourself: OEKO-TEX Standard 100 Class I is the grade used for baby textiles, and the blanket carries it." },
  { said: [PRICE], repeats: true, line: "You can try it before you decide: sleep under it for 30 nights, and if it isn't right, return it clean for a full refund." },
  { said: [PRICE], repeats: true, line: "If anything wears or tears over the years, the mill repairs it, so it is not a blanket you replace." },
  { said: [ITCH], repeats: true, line: "If it is the feel you are unsure of, she can sleep under it for a few nights and decide. Would you like to see the Loden and the Graphit side by side?" },
  { said: [ITCH], repeats: true, line: "If you want to test it on her own skin first, the trial is built for that: she sleeps under it, and if it isn't right, it goes back clean for a full refund. The $589 already includes duties and U.S. delivery, so nothing is owed on arrival." },
  { said: [PRICE], repeats: true, line: "The mill mends it for life, so a pulled thread is not the end of it. It is woven to order and reaches your door in three to five weeks." },
  { said: [PRICE], repeats: true, line: "The $589 includes duties and U.S. delivery, so nothing is owed when it arrives. And you can sleep under it for 30 nights and send it back clean for a full refund." },
  { said: [ITCH], repeats: true, line: "Take your time with it. The 30-night trial means she can judge it on her own skin, not from a page, and the $589 includes duties and U.S. delivery." },
  { said: ["The Loden is the deep green one, dyed with alder bark. Take your time."], repeats: false, line: "The Loden is woven to order, so allow three to five weeks to your door." },
  { said: [ITCH], repeats: false, line: "If it helps, the Ungefärbt is the undyed fleece, so there is no dye in the cloth at all." },
  { said: [ITCH], repeats: false, line: "It washes on a cold wool cycle, and airing it out handles most everyday use." },
  { said: [PRICE], repeats: false, line: "The $589 includes duties and U.S. delivery, so nothing is owed when it arrives." },
  { said: [PRICE], repeats: false, line: "It is woven to order, so allow three to five weeks to your door." },
  { said: ["The Loden is the deep green one, dyed with alder bark. Take your time."], repeats: false, line: "You can sleep under the Loden for 30 nights, and if it isn't right, return it clean for a full refund." },
  { said: ["The Loden is the deep green one, dyed with alder bark. Take your time."], repeats: false, line: "Want me to set the Loden beside the Graphit so you can compare? {{reply:Compare them}}" },
];

async function retells(c) {
  // beats.ts is TypeScript, which Node reads without help from version 22.18 on
  const { retellCheck, readRetell } = await import("../supabase/functions/concierge/beats.ts");
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { said: null, by: "no ANTHROPIC_API_KEY" };
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: "claude-haiku-5-5", thinking: { type: "disabled" }, ...retellCheck(c.line, c.said) }),
  });
  if (!res.ok) return { said: null, by: `HTTP ${res.status}` };
  const input = ((await res.json()).content || []).find((b) => b.type === "tool_use")?.input;
  return { said: readRetell(input) !== null, by: JSON.stringify(input) };
}

async function verdict(c, turns) {
  const at = c.turn ?? turns.length - 1, last = turns[at];
  let skipped = "";
  for (const check of last.checks) {
    const det = deterministic(check, c.reply, []);
    if (det) { if (!det.ok) return { good: false, by: det.label }; continue; }
    const transcript = [...turns.slice(0, at).map((t) => t.assistant ? `Assistant: ${t.assistant}` : `User: ${t.user}`), ...(last.beat ? [] : [`User: ${last.user}`]), `Assistant: ${c.reply}`].join("\n");
    const v = await judge(check.judge, transcript, { facts: c.facts || KNOWLEDGE });
    if (v.error) skipped = v.error;
    else if (!v.pass) return { good: false, by: "judge: " + v.reason };
    else skipped = "";
  }
  return skipped ? { good: null, by: skipped } : { good: true, by: "every check passed" };
}

const results = await Promise.all(CASES.map(async (c) => {
  const sc = scenarios.find((s) => s.name === c.sc);
  if (!sc) return { c, right: 0, judged: REPS, note: "no such scenario in scenarios.mjs" };
  const runs = await Promise.all(Array.from({ length: REPS }, () => verdict(c, sc.turns)));
  const judged = runs.filter((r) => r.good !== null);
  const wrong = judged.find((r) => r.good !== (c.want === "good"));
  return { c, judged: judged.length, right: judged.filter((r) => r.good === (c.want === "good")).length,
    note: (wrong || runs[0]).by };
}));

let off = 0;
console.log(`Judge calibration: ${CASES.length} replies with known answers × ${REPS}\n`);
for (const r of results) {
  const ok = r.right * 2 > r.judged;
  const tag = r.judged === 0 ? "SKIP" : ok ? "ok  " : "MISS";
  if (tag === "MISS") off++;
  console.log(`  ${tag}  ${r.right}/${r.judged}  ${r.c.sc}  must ${r.c.want === "good" ? "pass" : "fail"}: ${r.c.why}` +
    (tag === "ok  " && r.right === r.judged ? "" : `\n              ↳ ${r.note}`));
}
console.log(`\nThe live repeat check: ${RETELLS.length} follow-ups with known answers × ${REPS}\n`);
for (const { c, runs } of await Promise.all(RETELLS.map(async (c) => ({
  c, runs: await Promise.all(Array.from({ length: REPS }, () => retells(c).catch((e) => ({ said: null, by: String(e?.message || e) })))),
})))) {
  const judged = runs.filter((r) => r.said !== null), wrong = judged.find((r) => r.said !== c.repeats);
  const right = judged.filter((r) => r.said === c.repeats).length, ok = right * 2 > judged.length;
  if (judged.length && !ok) off++;
  console.log(`  ${!judged.length ? "SKIP" : ok ? "ok  " : "MISS"}  ${right}/${judged.length}  must ${c.repeats ? "block" : "allow"}: ${c.line.slice(0, 90)}` +
    (judged.length && !wrong ? "" : `\n              ↳ ${(wrong || runs[0]).by.slice(0, 300)}`));
}
console.log(off ? `\n${off} case(s) judged wrongly — fix the judge or the criterion before trusting the deck.` : "\nThe judge agrees with every known answer it could check.");
process.exit(off ? 1 : 0);
