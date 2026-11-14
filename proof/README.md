# TokenGuard score proof (Groth16, BN128)

Proves that a TokenGuard score follows exactly from its check penalties, using
the same rule as `../tokenguard/checker.js`:

```
raw   = 100 - sum(penalties)
score = clamp(raw, 0, 100)
if honeypot: score = min(score, 15)
```

## What the proof covers — and what it does not

**Proves:** the arithmetic from penalties to score. If the agent reports
"USDT, score 85" with penalties [5,0,0,0,0,0,0,0,10], the proof shows 85 is
the only score those penalties can produce.

**Does NOT prove:** the on-chain facts behind each penalty (owner, mint,
liquidity, simulation). Those are in the agent's check evidence — every check
names its on-chain source (bytecode selector, pair reserves, eth_call result).
The proof makes the *scoring* verifiable; the *inputs* are transparent by
design, not hidden.

## Files

- `tokenguard_score.circom` — the circuit (9 penalty inputs, honeypot flag,
  claimed score; all public).
- `build/tokenguard_score.r1cs`, `.wasm` — compiled circuit.
- `build/tokenguard_score_final.zkey` — proving key (trusted setup, 2
  contributions, entropy strings in `setup.sh`).
- `build/verification_key.json` — verification key.
- `build/proof_usdt.json` / `public_usdt.json` — proof for the live USDT check
  (penalties [5,0,0,0,0,0,0,0,10], score 85).
- `build/proof_cake.json` / `public_cake.json` — proof for the live CAKE check
  (penalties [5,25,0,0,0,0,0,0,10], score 60).
- `build/proof_hp.json` / `public_hp.json` — honeypot-cap case (raw 35 → 15).

## Verified (2026-11-14, local snarkjs 0.7.5)

- USDT proof: `groth16 verify` → OK.
- CAKE proof: `groth16 verify` → OK.
- Honeypot cap: `groth16 verify` → OK.
- Wrong score (USDT penalties, claimed 90): witness generation fails —
  the circuit rejects it, as it must.

## Reproduce

```bash
./setup.sh            # powers of tau + groth16 setup + zkey (one-time)
./circom tokenguard_score.circom --r1cs --wasm --sym -l node_modules -o build
node build/tokenguard_score_js/generate_witness.js \
  build/tokenguard_score_js/tokenguard_score.wasm input_usdt.json \
  build/witness_usdt.wtns
npx snarkjs groth16 prove build/tokenguard_score_final.zkey \
  build/witness_usdt.wtns build/proof_usdt.json build/public_usdt.json
npx snarkjs groth16 verify build/verification_key.json \
  build/public_usdt.json build/proof_usdt.json
```

## Still to do (needs a Kurier API key)

Submit one of these proofs to zkVerify via Kurier (testnet) so the Wildcard
form gets a live proof reference (job ID / transaction). Kurier signup needs
an email — not done yet.
