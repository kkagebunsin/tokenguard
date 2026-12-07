# TokenGuard — BSC token safety checker (Agent Games Wildcard)

TokenGuard checks whether a BSC token is safe to buy, before anyone spends
money on it. Live endpoint: https://43-156-135-244.nip.io

- `agent/` — the checker agent (Node.js + ethers v6). POST /check
  {chain, address} returns a SAFE/CAUTION/DANGER verdict, a 0-100 score, and
  per-check evidence. See `agent/README.md` and `agent/TESTS.md` (live USDT
  SAFE 85, CAKE CAUTION 60).
- `proof/` — a Groth16 (Circom + snarkjs) circuit proving the reported score
  follows exactly from the check penalties, including the honeypot cap.
  The USDT proof is verified on zkVerify testnet via Kurier:
  job 644c93a2-e051-11f1-bb46-22f5290c9c2d, status Finalized,
  tx 0x06698fca4af8caaa83cd0ffbc50802bbe5e1d72f893eb2466d0b40de3f9c0774
  (see `proof/kurier-job-final.json`).

Optional AI explanation uses Xingchi gpt-6.1-sol via `XINGCHI_API_KEY`;
it never changes the verdict or the score.
Powered by [vsllm.cc](https://vsllm.cc)
