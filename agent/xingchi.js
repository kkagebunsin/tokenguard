// Optional AI explanation via Xingchi (https://api.xingchiapi.com/v1, OpenAI-compatible).
// The key is read ONLY from the XINGCHI_API_KEY env var — never hardcoded,
// never logged, never committed. If the key is absent or the call fails or
// times out, this returns "unavailable" and the caller keeps the on-chain
// checks as the answer. The AI never changes the verdict or the score.
const XINGCHI_URL = "https://api.xingchiapi.com/v1/chat/completions";
const MODEL = "gpt-6.1-sol";
const TIMEOUT_MS = 20_000;

export async function explainWithAI({ verdict, score, token, checks }) {
  const key = process.env.XINGCHI_API_KEY;
  if (!key) return "unavailable";
  const summary = {
    token: { address: token.address, chain: token.chain, name: token.name, symbol: token.symbol },
    verdict,
    score,
    checks: checks.map((c) => ({ name: c.name, result: c.result, detail: c.detail })),
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(XINGCHI_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: "You are a token security analyst. Explain the findings briefly and give a clear risk recommendation." },
          { role: "user", content: JSON.stringify(summary) },
        ],
        temperature: 0.2,
        max_tokens: 400,
      }),
      signal: controller.signal,
    });
    if (!res.ok) return "unavailable";
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim();
    return text ? text : "unavailable";
  } catch {
    // Timeout, network error, bad response — never fail the check over this.
    return "unavailable";
  } finally {
    clearTimeout(timer);
  }
}
