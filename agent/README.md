# TokenGuard

A token safety checker agent for the **Agent Games Wildcard** track (zkVerify,
Season 01). Give it a BSC token address and it runs honest on-chain checks and
returns a verdict — it never invents a result. Anything it cannot read or
simulate is reported as `unknown`.

## What it checks (BSC, EVM-compatible)

1. **Contract exists** — bytecode present at the address.
2. **Upgradeable proxy** — EIP-1967 implementation slot; a proxy means the logic
   can be changed by whoever controls it.
3. **ERC20 metadata** — name, symbol, decimals, totalSupply.
4. **Owner & mint** — `owner()`; whether the owner can mint (`mint(address,uint256)`
   in bytecode) and whether ownership is renounced.
5. **Risky functions** — scans bytecode for blacklist / pause / fee / max-tx /
   max-wallet / trading-lock selectors.
6. **Liquidity** — the token's main PancakeSwap pair (WBNB first, then BUSD) and
   its reserves.
7. **Honeypot simulation** — simulates a buy (0.01 BNB) then a sell via `eth_call`
   with state overrides, against the live PancakeSwap router and pair. The sell
   side locates the token's real balance/allowance storage slots first (verified
   by reading them back); if the layout cannot be located, the simulation is
   honestly reported as `unavailable` instead of faked.

## Run it

```bash
npm install
npm start          # listens on PORT (default 3000)
```

Environment (all optional):

| Variable | Purpose |
| --- | --- |
| `PORT` | Listen port (default `3000`) |
| `BSC_RPC_URL` | BSC JSON-RPC endpoint (default `https://bsc-dataseed.binance.org/`) |
| `XINGCHI_API_KEY` | Optional Xingchi API key (`api.xingchiapi.com`, OpenAI-compatible). When set, `/check` adds an `ai_explanation` written by `gpt-6.1-sol`. When unset or the call fails, `ai_explanation` is `"unavailable"` and the on-chain checks are returned unchanged. The key is never logged or stored. |

## Endpoints

### `GET /health`

```json
{"status":"ok"}
```

### `POST /check`

Request:

```json
{"chain":"bsc","address":"0x55d398326f99059fF775485246999027B3197955"}
```

Response:

```json
{
  "verdict": "SAFE | CAUTION | DANGER | UNKNOWN",
  "score": 0,
  "token": {"address": "...", "chain": "bsc", "name": "...", "symbol": "...", "decimals": 18, "totalSupply": "..."},
  "checks": [{"name": "...", "result": "pass | fail | warn | unknown", "detail": "..."}],
  "evidence": {"pair": "...", "pairQuote": "WBNB", "liquidityQuote": "...", "owner": "...", "simulation": {"status": "ok | honeypot | unavailable", "...": "..."}},
  "ai_explanation": "..." 
}
```

`ai_explanation` is `"unavailable"` when no `XINGCHI_API_KEY` is set or the AI
call fails/times out (20 s). It never changes the verdict or the score.

## Scoring

Starts at 100. Deductions: no metadata −25, owner can mint −25, owner present
−5, risky functions −5 each (max −20), proxy −5, thin/no liquidity −5…−25,
buy simulation failed −15, sell simulation unavailable −10. A sell that reverts
after a successful buy caps the score at 15 and forces `DANGER`. Verdicts:
≥ 80 `SAFE`, 60–79 `CAUTION`, < 60 `DANGER`; `UNKNOWN` when there is not
enough data to judge at all (no metadata and no pair).

## Honest limitations

- The honeypot simulation depends on a live pair and the PancakeSwap router.
  The buy side is a real `eth_call` and works on any BSC RPC. The sell side
  needs the RPC to honour `eth_call` state overrides (to fund a test seller
  with tokens + router approval). The free public endpoints tested
  (bsc-dataseed, defibit, ninicoin, publicnode) silently ignore state
  overrides, and their `eth_getLogs` is too rate-limited to find a real
  approved holder — so on those RPCs the sell side is reported as
  `unavailable`, not faked. Against an Erigon/archive node that honours
  state overrides, the sell simulation runs for real. Set `BSC_RPC_URL` to
  such a node to enable it.
- Selector scanning is a heuristic: a function can exist under a different
  name, and a selector can appear in dead code.
- Liquidity is measured in the quote asset of the main pair only; it is not a
  USD valuation and not a guarantee the liquidity is unlocked.
- A `SAFE` verdict means "no problem found by these checks", not "this token
  is safe". Always do your own research.
