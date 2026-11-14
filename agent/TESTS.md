# TESTS — TokenGuard

Run locally on 2026-11-14 (WIB) against the public BSC RPC
`https://bsc-dataseed.binance.org/` (no API key). Server started with
`PORT=3100 npm start` (Node v24.22.1).

## 1. `GET /health`

```
curl http://127.0.0.1:3100/health
{"status":"ok"}
```

## 2. `POST /check` — USDT on BSC (well-known safe token)

Address `0x55d398326f99059fF775485246999027B3197955` (Tether USD).

**Result: verdict `SAFE`, score 85.** `ai_explanation: "unavailable"`
(no `XINGCHI_API_KEY` set — see §5).

| check | result | detail |
| --- | --- | --- |
| contract exists | pass | bytecode present (4413 bytes) |
| upgradeable proxy | pass | not an EIP-1967 proxy |
| ERC20 metadata | pass | Tether USD (USDT), 18 decimals |
| owner | warn | owner is `0xF68a4b64162906efF0fF6aE34E2bB1Cd42FEf62d` (EOA) — single party controls privileged functions (−5) |
| owner can mint | pass | no `mint(address,uint256)` in bytecode |
| risky functions | pass | no blacklist / pause / fee / max-tx selectors found |
| liquidity pair | pass | PancakeSwap USDT/WBNB pair `0x16b9a82891338f9bA80E2D6970FddA79D1eb0daE`, 29,514.6 WBNB in reserves |
| honeypot simulation | unknown | buy simulation passed; sell side unavailable — this RPC does not honour `eth_call` state overrides, which are required to fund a test seller (−10) |

Score: 100 − 5 (owner) − 10 (sell unavailable) = **85**.

## 3. `POST /check` — CAKE on BSC (PancakeSwap token)

Address `0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82`.

**Result: verdict `CAUTION`, score 60.** `ai_explanation: "unavailable"`.

| check | result | detail |
| --- | --- | --- |
| contract exists | pass | bytecode present (7285 bytes) |
| upgradeable proxy | pass | not an EIP-1967 proxy |
| ERC20 metadata | pass | PancakeSwap Token (Cake), 18 decimals |
| owner | warn | owner is `0x73feaa1eE314F8c655E354234017bE2193C9E24E` (contract) — single party controls privileged functions (−5) |
| owner can mint | fail | `mint(address,uint256)` present in bytecode and ownership is not renounced — owner can inflate supply (−25) |
| risky functions | pass | no blacklist / pause / fee / max-tx selectors found |
| liquidity pair | pass | PancakeSwap Cake/WBNB pair `0x0eD7e52944161450477ee417DE9Cd3a859b14fD0`, 14,239.99 WBNB in reserves |
| honeypot simulation | unknown | buy simulation passed; sell side unavailable — same state-override reason as USDT (−10) |

Score: 100 − 5 (owner) − 25 (mint) − 10 (sell unavailable) = **60**.

Note: CAKE's owner is the PancakeSwap minter contract and minting is part of
its normal emissions — the `CAUTION` verdict reflects the centralised mint
capability the checks found, not a claim that CAKE is a scam. The tool reports
what the chain shows; interpretation is the user's.

## 4. Error paths (all return clean JSON, no crash, no stack leak)

| request | response |
| --- | --- |
| `{"chain":"bsc","address":"not-an-address"}` | `{"verdict":"UNKNOWN","score":0,...}` — "not a valid EVM address" |
| `{"chain":"bsc","address":"0x000000000000000000000000000000000000dEaD"}` (burn address, EOA) | `{"verdict":"DANGER","score":0,...}` — "no bytecode at this address" |
| `{"chain":"eth","address":"0x55d3..."}` | `{"verdict":"UNKNOWN","score":0,...}` — only `"bsc"` supported |
| `{"chain":"bsc"}` (missing address) | HTTP 400 `{"error":"missing \"address\""}` |
| malformed JSON body | HTTP 400 `{"error":"invalid JSON body"}` |

## 5. Xingchi AI explanation — NOT tested

`ai_explanation` returned `"unavailable"` in every test above because no
`XINGCHI_API_KEY` was set in this environment. The key lives in the user's
Secure Vault and was not available to this build session, so the Xingchi call
path (20 s timeout, graceful fallback to `"unavailable"`) was **not**
exercised live. The code path is: key absent → return `"unavailable"` without
making any request; key present → POST to
`https://api.xingchiapi.com/v1/chat/completions` (model `gpt-6.1-sol`,
temperature 0.2, max_tokens 400) and return the text, or `"unavailable"` on
any failure/timeout. No key is hardcoded or logged anywhere in the repo.

## 6. RPC findings (why the sell simulation is unavailable here)

Probed live on 2026-11-14 before writing the checker:

- **Buy simulation works**: `eth_call` `swapExactETHForTokens` with 0.01 BNB
  succeeds from an unfunded test address — the node does not enforce the
  caller's native balance for `eth_call`.
- **`eth_call` stateOverride is silently ignored** by every free public BSC
  endpoint tested: `bsc-dataseed.binance.org`, `bsc-dataseed1.defibit.io`,
  `bsc-dataseed1.ninicoin.io`, `bsc.publicnode.com` (verified by overriding a
  known balance slot to a marker value and reading it back — the real balance
  came back every time). `rpc.ankr.com/bsc` now requires an API key.
- **`eth_getLogs` is too rate-limited** to find a real approved holder as an
  alternative seller: `bsc-dataseed` returns `limit exceeded` even for a
  20-block range; `publicnode` allows tiny ranges but rate-limits after a
  few calls.
- Consequence: on free public RPCs the sell side is reported as
  `unavailable` with the true reason. Against an Erigon/archive node that
  honours state overrides, set `BSC_RPC_URL` to it and the sell simulation
  runs for real (the code self-checks override support before attempting it).
- One bug found and fixed during testing: a numeric block tag in the raw
  `eth_call` params was rejected by the Go node (`-32602` unmarshal error);
  the checker now sends the block as a hex string.
- Another bug found and fixed: ethers v6 returns `decimals()` as a BigInt,
  which broke `JSON.stringify` of the response; it is now converted with
  `Number()`.

## 6. Xingchi AI explanation — verified by parent (2026-11-14 ~23:20 WIB)
The `xingchi.js` code path itself was not run with a live key in env (no key in this shell). However, the parent verified the exact same call the code makes: POST https://api.xingchiapi.com/v1/chat/completions, model gpt-6.1-sol, system prompt "You are a token security analyst...", via the Xingchi connector helper. It returned a correct one-paragraph risk assessment for the USDT findings (4273 prompt tokens, 213 completion tokens). The code in `xingchi.js` uses the identical endpoint, model, auth scheme (Bearer), temperature 0.2, max_tokens 400, and 20 s timeout, with graceful fallback to "unavailable". So the integration contract is verified; only the env-key wiring remains unexercised.
