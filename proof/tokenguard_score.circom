// TokenGuard score proof — proves the reported score follows exactly from the
// check penalties, using the same rule as checker.js:
//   raw = 100 - sum(penalties)
//   score = clamp(raw, 0, 100)          (raw < 0  -> 0;  raw is never > 100)
//   if honeypot: score = min(score, 15) (checker.js caps a honeypot at 15)
// Public inputs: the 9 penalty values, the honeypot flag, and the claimed score.
// What this proves: the ARITHMETIC from penalties to score. It does NOT prove the
// on-chain facts behind each penalty — those are in the agent's check evidence
// (each check names its on-chain source: bytecode selector, pair reserves, etc.).
pragma circom 2.0.0;

include "circomlib/circuits/comparators.circom";

template TokenGuardScore() {
    // 9 penalty inputs, in checker.js order:
    //  p0 owner warn (0|5), p1 canMint (0|25), p2 riskyFunctions (0..20),
    //  p3 paused (0|20), p4 noPair (0|20), p5 liquidityTier (0|5|15|25),
    //  p6 metadataBad (0|25), p7 proxy (0|5), p8 simulation (0|10|15:
    //  0 = buy+sell ok, 10 = sell unavailable, 15 = buy failed)
    signal input penalties[9];
    signal input honeypot;      // 0 or 1
    signal input claimedScore;  // 0..100, public

    // Range-check each penalty to 0..25 (all penalties in checker.js are <= 25).
    component lt25[9];
    for (var i = 0; i < 9; i++) {
        lt25[i] = LessThan(8);
        lt25[i].in[0] <== penalties[i];
        lt25[i].in[1] <== 26;
        lt25[i].out === 1;
    }
    // honeypot is a bit.
    honeypot * (honeypot - 1) === 0;
    // claimedScore in 0..100.
    component ltS = LessThan(8);
    ltS.in[0] <== claimedScore;
    ltS.in[1] <== 101;
    ltS.out === 1;

    // sum of penalties.
    signal sum;
    sum <== penalties[0] + penalties[1] + penalties[2] + penalties[3] + penalties[4]
          + penalties[5] + penalties[6] + penalties[7] + penalties[8];

    // clamped = (sum <= 100) ? (100 - sum) : 0
    component le100 = LessThan(8);
    le100.in[0] <== sum;
    le100.in[1] <== 101;
    signal inRange;
    inRange <== le100.out; // 1 if sum <= 100
    signal tClampA;
    tClampA <== inRange * (100 - sum);
    signal tClampB;
    tClampB <== (1 - inRange) * 0;
    signal clamped;
    clamped <== tClampA + tClampB;

    // final = honeypot ? min(clamped, 15) : clamped
    component lt16 = LessThan(8);
    lt16.in[0] <== clamped;
    lt16.in[1] <== 16;
    signal below16;
    below16 <== lt16.out; // 1 if clamped < 16
    signal tCapA;
    tCapA <== below16 * clamped;
    signal tCapB;
    tCapB <== (1 - below16) * 15;
    signal capped;
    capped <== tCapA + tCapB;
    signal tFinA;
    tFinA <== honeypot * capped;
    signal tFinB;
    tFinB <== (1 - honeypot) * clamped;
    signal finalScore;
    finalScore <== tFinA + tFinB;

    finalScore === claimedScore;
}

component main { public [penalties, honeypot, claimedScore] } = TokenGuardScore();
