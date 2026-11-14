#!/bin/bash
set -e
cd "$(dirname "$0")"
SNARK="npx snarkjs"
# Powers of tau (12 = 4096 constraints max, plenty for this circuit)
$SNARK powersoftau new bn128 12 build/pot12_0000.ptau -v
$SNARK powersoftau contribute build/pot12_0000.ptau build/pot12_0001.ptau --name="tokenguard-first" -v -e="tokenguard-entropy-1"
$SNARK powersoftau prepare phase2 build/pot12_0001.ptau build/pot12_final.ptau -v
$SNARK groth16 setup build/tokenguard_score.r1cs build/pot12_final.ptau build/tokenguard_score_0000.zkey
$SNARK zkey contribute build/tokenguard_score_0000.zkey build/tokenguard_score_final.zkey --name="tokenguard-second" -v -e="tokenguard-entropy-2"
$SNARK zkey export verificationkey build/tokenguard_score_final.zkey build/verification_key.json
echo "SETUP DONE"
