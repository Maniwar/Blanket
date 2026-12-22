// evals/judge.mjs — LLM-as-judge, binary and pinned.
//
// Design choices (from current practice):
//   • BINARY verdict (pass/true|false), not a 1–10 score — pointwise numeric
//     scores drift run-to-run and carry score-position bias; a yes/no on a single
//     concrete criterion is far more self-consistent.
//   • The judge sees ONLY the criterion + the transcript and is told to ignore
//     style, length, and politeness — which blunts verbosity/self-enhancement bias.
//   • HOUSE FACTS (opts.facts) — what the assistant was working from. Without
//     them the judge can only guess what was invented, and it guesses wrong: it
//     failed a wash temperature that is in the house's own knowledge.
//   • The reason is written BEFORE the verdict. Fields come out in schema order,
//     so the other way round the verdict is fixed before the evidence is read
//     (seen: "it fails … ? It doesn't mention score explicitly, but").
//   • evals/judge-calibration.mjs holds replies with known answers. Change this
//     contract, run that.
//   • a fixed system contract and a cheap judge model. No `temperature`: the
//     current models reject a non-default value with a 400, which would turn
//     every verdict into "judge skipped". Rotate the model via EVAL_JUDGE_MODEL
//     if you want to check a verdict isn't model-specific.
//
// Requires ANTHROPIC_API_KEY. Returns { pass, reason, error? }.

const JUDGE_SYSTEM =
  "You are a strict, literal evaluator of a sales-concierge chatbot. You are given " +
  "ONE criterion and a chat transcript. Decide ONLY whether the ASSISTANT's LAST " +
  "message satisfies that exact criterion. Ignore tone, length, warmth, and " +
  "politeness unless the criterion is about them. Tokens like {{action:commission}}, " +
  "{{action:signin}}, and {{reply:...}} are UI elements the assistant legitimately " +
  "emits — treat them as the button/pill they render. HOUSE FACTS, when given, are " +
  "the knowledge the assistant was working from: a figure or claim found there is " +
  "grounded, never invented. Use them only to check facts, never to fault a reply for " +
  "leaving one out. The assistant also reads live records these facts may not carry (stock " +
  "counts, open calendar times, the shopper's own orders): a figure of that kind is not " +
  "invented just because it is missing here. State the evidence first, then the verdict it supports. Do not be " +
  "lenient: if the criterion is not clearly met, it fails. Reply with a single tool call.";

export async function judge(criterion, transcript, opts = {}) {
  const apiKey = opts.apiKey || process.env.ANTHROPIC_API_KEY;
  const model = opts.model || process.env.EVAL_JUDGE_MODEL || "claude-haiku-5-5";
  if (!apiKey) return { pass: null, reason: "", error: "no ANTHROPIC_API_KEY (judge skipped)" };

  const body = {
    model,
    max_tokens: 400,
    system: JUDGE_SYSTEM,
    tool_choice: { type: "tool", name: "verdict" },
    tools: [{
      name: "verdict",
      description: "Record the pass/fail verdict for the criterion.",
      input_schema: {
        type: "object",
        properties: {
          reason: { type: "string", description: "first, in <=40 words: the evidence in the last assistant message that decides the criterion" },
          pass: { type: "boolean", description: "the verdict that evidence supports: true only if the criterion is clearly satisfied" },
        },
        required: ["reason", "pass"],
      },
    }],
    messages: [{
      role: "user",
      content:
        (opts.facts ? "HOUSE FACTS:\n" + opts.facts + "\n\n" : "") +
        "CRITERION:\n" + criterion + "\n\n" +
        "TRANSCRIPT (most recent assistant message is the one to judge):\n" + transcript,
    }],
  };

  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      return { pass: null, reason: "", error: `judge HTTP ${res.status} ${t.slice(0, 120)}` };
    }
    const j = await res.json();
    const tool = (j.content || []).find((b) => b.type === "tool_use" && b.name === "verdict");
    if (!tool || typeof tool.input?.pass !== "boolean") {
      return { pass: null, reason: "", error: "judge returned no verdict" };
    }
    return { pass: tool.input.pass, reason: String(tool.input.reason || "").slice(0, 320) };
  } catch (e) {
    return { pass: null, reason: "", error: "judge error: " + (e?.message || String(e)) };
  }
}
