// TokenGuard — public HTTP endpoint.
// GET  /health -> {"status":"ok"}
// POST /check  {"chain":"bsc","address":"0x..."} -> safety verdict (see checker.js).
// Optional: set XINGCHI_API_KEY to add an AI explanation to /check responses.
import http from "node:http";
import { checkToken } from "./checker.js";
import { explainWithAI } from "./xingchi.js";

const PORT = Number(process.env.PORT || 3000);

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => {
      chunks.push(c);
      if (Buffer.concat(chunks).length > 1_000_000) reject(new Error("body too large"));
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/health") {
      send(res, 200, { status: "ok" });
      return;
    }
    if (req.method === "POST" && req.url === "/check") {
      let body;
      try {
        body = JSON.parse(await readBody(req));
      } catch {
        send(res, 400, { error: "invalid JSON body" });
        return;
      }
      const chain = typeof body.chain === "string" ? body.chain.toLowerCase() : "bsc";
      const address = typeof body.address === "string" ? body.address : "";
      if (!address) {
        send(res, 400, { error: 'missing "address"' });
        return;
      }
      const result = await checkToken(chain, address);
      // AI explanation is best-effort only: it never changes the verdict/score
      // and never fails the request.
      result.ai_explanation = await explainWithAI(result);
      send(res, 200, result);
      return;
    }
    send(res, 404, { error: "not found" });
  } catch (e) {
    // Log server-side only; never leak internals (keys, RPC internals) in the response.
    console.error("check failed:", e?.message || e);
    send(res, 500, { error: "internal error" });
  }
});

server.listen(PORT, () => {
  console.log(`TokenGuard listening on port ${PORT}`);
});
