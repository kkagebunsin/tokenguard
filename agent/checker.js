// TokenGuard — on-chain token safety checks (BSC, EVM-compatible).
// No API keys. Uses a public BSC RPC. Never invents a check result:
// anything that cannot be read or simulated is reported as "unknown".
//
// NOTE on the honeypot simulation: a full buy+sell simulation needs the RPC to
// honour eth_call `stateOverride` (to fund a test seller with tokens +
// router approval). The free public BSC endpoints tested (bsc-dataseed,
// defibit, ninicoin, publicnode) silently IGNORE stateOverride, and their
// eth_getLogs is too rate-limited to find a real approved holder. So on those
// RPCs the sell side is honestly reported as "unavailable" instead of faked.
// The buy side works everywhere (the node does not enforce the caller's
// native balance for eth_call). If you run this against an Erigon/archive
// node that honours stateOverride, the sell simulation runs for real.
import { ethers } from "ethers";

export const RPC_URL = process.env.BSC_RPC_URL || "https://bsc-dataseed.binance.org/";
export const WBNB = "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c";
export const BUSD = "0xe9e7CEA3DedcA5984780Bafc599bD3cADfD8e26";
export const ROUTER = "0x10ED43C718714eb63d5aA57B78B54704E256024E";
export const FACTORY = "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73";
// Simulation actor: a fixed address that holds no real funds. It is only ever
// used as `from` inside read-only eth_call simulations (no state changes, no
// signatures, no transactions). Never used to sign or send anything.
export const TEST_ADDR = "0x1111111111111111111111111111111111111111";
const SIM_BNB = ethers.parseEther("0.01"); // buy size used in the simulation
const EIP1967_IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

const provider = new ethers.JsonRpcProvider(RPC_URL);

const ERC20_ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function owner() view returns (address)",
  "function paused() view returns (bool)",
];
const ROUTER_ABI = [
  "function getAmountsOut(uint amountIn, address[] calldata path) external view returns (uint[] memory amounts)",
  "function swapExactETHForTokens(uint amountOutMin, address[] calldata path, address to, uint deadline) external payable returns (uint[] memory amounts)",
  "function swapExactTokensForETH(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) external returns (uint[] memory amounts)",
];
const FACTORY_ABI = ["function getPair(address tokenA, address tokenB) external view returns (address pair)"];
const PAIR_ABI = [
  "function getReserves() external view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function token0() external view returns (address)",
  "function token1() external view returns (address)",
];

// Function signatures whose presence in bytecode is a centralisation / risk signal.
// Selectors are computed at runtime from the signature (no hardcoded hex).
const RISKY_FUNCTIONS = [
  "mint(address,uint256)",
  "mint(address)",
  "blacklist(address)",
  "setBlacklist(address,bool)",
  "addBlacklist(address)",
  "pause()",
  "unpause()",
  "setTaxFeePercent(uint256)",
  "setLiquidityFeePercent(uint256)",
  "setBuyFee(uint256)",
  "setSellFee(uint256)",
  "setMaxTxAmount(uint256)",
  "setMaxWalletAmount(uint256)",
  "setMaxWallet(uint256)",
  "excludeFromFees(address)",
  "excludeFromFee(address)",
  "setTradingEnabled(bool)",
  "enableTrading()",
  "setRouter(address)",
];

const coder = ethers.AbiCoder.defaultAbiCoder();
const mapSlot = (addr, slot) =>
  ethers.keccak256(coder.encode(["address", "uint256"], [addr, slot]));
const nestedMapSlot = (key1, key2, slot) => {
  const inner = ethers.keccak256(coder.encode(["address", "uint256"], [key1, slot]));
  return ethers.keccak256(coder.encode(["address", "uint256"], [key2, inner]));
};

function check(name, result, detail) {
  return { name, result, detail };
}

// Raw JSON-RPC helper (used for eth_call so the stateOverride parameter is
// sent exactly as specified — ethers v6's provider.call does not expose it).
let rpcId = 1;
async function rawRpc(method, params) {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
  });
  const j = await res.json();
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error).slice(0, 160)}`);
  return j.result;
}
async function rawCall(tx, blockTag, stateOverride) {
  // The Go node rejects a numeric block tag; send it as a hex string.
  const block = typeof blockTag === "number" ? "0x" + blockTag.toString(16) : blockTag;
  const params = [tx, block];
  if (stateOverride) params.push(stateOverride);
  return rawRpc("eth_call", params);
}

// Does this RPC honour eth_call stateOverride? Self-check: override the pair's
// known balance slot to a marker and read it back. Returns true only if the
// marker comes back (i.e. the override was actually applied).
async function stateDiffSupported(token, pairAddr, pairBalance, blockTag) {
  const erc20Iface = new ethers.Interface(ERC20_ABI);
  const balSlot = await detectBalanceSlot(token, pairAddr, pairBalance, blockTag);
  if (balSlot === null) return { supported: false, balanceSlot: null };
  const marker = 424242n;
  const override = {
    [pairAddr]: {
      stateDiff: { [mapSlot(pairAddr, balSlot)]: ethers.zeroPadValue(ethers.toBeHex(marker), 32) },
    },
  };
  try {
    const out = await rawCall(
      { to: token, data: erc20Iface.encodeFunctionData("balanceOf", [pairAddr]) },
      blockTag,
      override,
    );
    return { supported: BigInt(out) === marker, balanceSlot: balSlot };
  } catch {
    return { supported: false, balanceSlot: balSlot };
  }
}

// Find the storage slot of the balances mapping by matching a known holder's
// balance (read at the SAME pinned block, so a moving pair balance cannot
// cause a false negative). Returns the slot number or null.
async function detectBalanceSlot(token, holder, holderBalance, blockTag) {
  for (let slot = 0; slot <= 10; slot++) {
    try {
      const stored = await provider.getStorage(token, mapSlot(holder, slot), blockTag);
      if (BigInt(stored) === holderBalance) return slot;
    } catch {
      // storage read failed for this slot; keep trying
    }
  }
  return null;
}

// Find the storage slot of the allowances mapping by trial: set a marker value
// in a candidate slot (via state override) and see if allowance() reads it back.
async function detectAllowanceSlot(token, balanceSlot, blockTag) {
  const erc20Iface = new ethers.Interface(ERC20_ABI);
  const marker = 123456789n;
  const allowCall = erc20Iface.encodeFunctionData("allowance", [TEST_ADDR, ROUTER]);
  for (let slot = 0; slot <= 10; slot++) {
    if (slot === balanceSlot) continue;
    const key = nestedMapSlot(TEST_ADDR, ROUTER, slot);
    const override = {
      [TEST_ADDR]: {
        stateDiff: { [key]: ethers.zeroPadValue(ethers.toBeHex(marker), 32) },
      },
    };
    try {
      const out = await rawCall({ to: token, data: allowCall }, blockTag, override);
      if (BigInt(out) === marker) return slot;
    } catch {
      // this slot is not the allowance mapping; keep trying
    }
  }
  return null;
}

const routerIface = new ethers.Interface(ROUTER_ABI);

async function simulateBuy(token, deadline, blockTag) {
  const buyData = routerIface.encodeFunctionData("swapExactETHForTokens", [
    0n, [WBNB, token], TEST_ADDR, deadline,
  ]);
  // The native-balance override is honoured by nodes that enforce a caller
  // balance and ignored by nodes that do not; either way the call is a
  // read-only simulation. 0.01 BNB = "0x2386f26fc10000" wei.
  const override = { [TEST_ADDR]: { balance: "0xde0b6b3a7640000" } };
  try {
    const res = await rawCall(
      { to: ROUTER, from: TEST_ADDR, value: "0x2386f26fc10000", data: buyData },
      blockTag,
      override,
    );
    const amounts = routerIface.decodeFunctionResult("swapExactETHForTokens", res);
    return { ok: true, tokensOut: amounts[0][1] };
  } catch (e) {
    return { ok: false, reason: String(e?.message || e).slice(0, 160) };
  }
}

async function simulateSell(token, amountIn, deadline, blockTag, balanceSlot, allowanceSlot) {
  const override = {
    [TEST_ADDR]: {
      balance: "0xde0b6b3a7640000",
      stateDiff: {
        [mapSlot(TEST_ADDR, balanceSlot)]: ethers.zeroPadValue(ethers.toBeHex(amountIn), 32),
        [nestedMapSlot(TEST_ADDR, ROUTER, allowanceSlot)]: ethers.zeroPadValue(ethers.toBeHex(amountIn), 32),
      },
    },
  };
  const sellData = routerIface.encodeFunctionData("swapExactTokensForETH", [
    amountIn, 0n, [token, WBNB], TEST_ADDR, deadline,
  ]);
  try {
    const res = await rawCall({ to: ROUTER, from: TEST_ADDR, data: sellData }, blockTag, override);
    const amounts = routerIface.decodeFunctionResult("swapExactTokensForETH", res);
    return { ok: true, bnbOut: amounts[0][1] };
  } catch (e) {
    return { ok: false, reason: String(e?.message || e).slice(0, 160) };
  }
}

export async function checkToken(chain, address) {
  const checks = [];
  const evidence = {};
  let score = 100;

  if (chain !== "bsc") {
    return {
      verdict: "UNKNOWN",
      score: 0,
      token: { address, chain },
      checks: [check("chain supported", "unknown", `only "bsc" is supported, got "${chain}"`)],
      evidence,
    };
  }
  if (!ethers.isAddress(address)) {
    return {
      verdict: "UNKNOWN",
      score: 0,
      token: { address, chain },
      checks: [check("address format", "fail", `"${address}" is not a valid EVM address`)],
      evidence,
    };
  }
  const token = ethers.getAddress(address);
  const erc20 = new ethers.Contract(token, ERC20_ABI, provider);
  // Pin one block for every read in this check, so a moving pair balance or
  // reserve cannot make two reads disagree with each other.
  const blockTag = await provider.getBlockNumber();

  // (a) bytecode exists?
  let code;
  try {
    code = await provider.getCode(token, blockTag);
  } catch (e) {
    return {
      verdict: "UNKNOWN",
      score: 0,
      token: { address: token, chain },
      checks: [check("contract exists", "unknown", `RPC read failed: ${String(e?.message || e).slice(0, 120)}`)],
      evidence,
    };
  }
  if (code === "0x") {
    return {
      verdict: "DANGER",
      score: 0,
      token: { address: token, chain },
      checks: [check("contract exists", "fail", "no bytecode at this address — it is not a contract")],
      evidence,
    };
  }
  checks.push(check("contract exists", "pass", `bytecode present (${(code.length - 2) / 2} bytes)`));

  // Proxy? (EIP-1967 implementation slot)
  try {
    const implSlot = await provider.getStorage(token, EIP1967_IMPL_SLOT, blockTag);
    if (implSlot !== "0x" + "00".repeat(32)) {
      const implementation = ethers.getAddress("0x" + implSlot.slice(-40));
      evidence.proxyImplementation = implementation;
      checks.push(check("upgradeable proxy", "warn", `EIP-1967 proxy, implementation ${implementation} — logic can be changed by whoever controls the proxy`));
      score -= 5;
    } else {
      checks.push(check("upgradeable proxy", "pass", "not an EIP-1967 proxy"));
    }
  } catch {
    checks.push(check("upgradeable proxy", "unknown", "could not read implementation slot"));
  }

  // Token metadata
  const meta = {};
  for (const [fn, key] of [["name", "name"], ["symbol", "symbol"], ["decimals", "decimals"], ["totalSupply", "totalSupply"]]) {
    try {
      meta[key] = await erc20[fn]({ blockTag });
    } catch {
      meta[key] = null;
    }
  }
  const metaOk = meta.name !== null && meta.symbol !== null && meta.decimals !== null;
  if (metaOk) {
    checks.push(check("ERC20 metadata", "pass", `${meta.name} (${meta.symbol}), ${Number(meta.decimals)} decimals, totalSupply ${meta.totalSupply?.toString() ?? "?"}`));
  } else {
    checks.push(check("ERC20 metadata", "unknown", "name/symbol/decimals could not be read — non-standard or broken token"));
    score -= 25;
  }
  const decimals = meta.decimals !== null && meta.decimals !== undefined ? Number(meta.decimals) : 18;
  const tokenInfo = {
    address: token,
    chain,
    name: meta.name,
    symbol: meta.symbol,
    decimals,
    totalSupply: meta.totalSupply?.toString() ?? null,
  };

  // (b) owner + mint capability
  let owner = null;
  try {
    owner = await erc20.owner({ blockTag });
  } catch {
    owner = null; // no owner() — not Ownable
  }
  const codeLower = code.toLowerCase();
  const mintSelector = ethers.id("mint(address,uint256)").slice(0, 10).toLowerCase();
  const hasMint = codeLower.includes(mintSelector.slice(2));
  if (owner === null) {
    checks.push(check("owner", "pass", "no owner() function — no single owner to mint or freeze"));
  } else if (owner === ethers.ZeroAddress) {
    checks.push(check("owner", "pass", "ownership renounced (owner is 0x0)"));
  } else {
    evidence.owner = owner;
    let ownerCode = "0x";
    try { ownerCode = await provider.getCode(owner, blockTag); } catch { /* ignore */ }
    const ownerKind = ownerCode !== "0x" ? "contract" : "EOA";
    checks.push(check("owner", "warn", `owner is ${owner} (${ownerKind}) — a single party controls privileged functions`));
    score -= 5;
    if (hasMint) {
      checks.push(check("owner can mint", "fail", "mint(address,uint256) present in bytecode and ownership is not renounced — owner can inflate supply"));
      score -= 25;
    } else {
      checks.push(check("owner can mint", "pass", "no mint(address,uint256) in bytecode"));
    }
  }

  // (e) risky function selectors in bytecode
  const foundRisky = [];
  for (const sig of RISKY_FUNCTIONS) {
    if (sig.startsWith("mint(")) continue; // handled above
    const sel = ethers.id(sig).slice(0, 10).toLowerCase();
    if (codeLower.includes(sel.slice(2))) foundRisky.push(sig);
  }
  if (foundRisky.length > 0) {
    checks.push(check("risky functions", "warn", `found in bytecode: ${foundRisky.join(", ")} — these allow freezing, tax changes, or trading locks`));
    score -= Math.min(20, foundRisky.length * 5);
  } else {
    checks.push(check("risky functions", "pass", "no blacklist / pause / fee / max-tx selectors found in bytecode"));
  }
  // paused() live state, if the function exists
  try {
    const paused = await erc20.paused({ blockTag });
    checks.push(check("paused state", paused ? "fail" : "pass", paused ? "contract is currently paused — transfers are blocked" : "not paused"));
    if (paused) score -= 20;
  } catch {
    // no paused() — nothing to report
  }

  // (d) main pair + liquidity (WBNB first, then BUSD)
  const factory = new ethers.Contract(FACTORY, FACTORY_ABI, provider);
  let pairAddr = ethers.ZeroAddress;
  let pairQuote = null;
  try {
    pairAddr = await factory.getPair(token, WBNB, { blockTag });
    if (pairAddr !== ethers.ZeroAddress) pairQuote = "WBNB";
  } catch { /* ignore */ }
  if (pairAddr === ethers.ZeroAddress) {
    try {
      pairAddr = await factory.getPair(token, BUSD, { blockTag });
      if (pairAddr !== ethers.ZeroAddress) pairQuote = "BUSD";
    } catch { /* ignore */ }
  }
  if (pairAddr === ethers.ZeroAddress) {
    checks.push(check("liquidity pair", "warn", "no PancakeSwap pair against WBNB or BUSD — no public liquidity to measure or simulate against"));
    score -= 20;
  } else {
    evidence.pair = pairAddr;
    evidence.pairQuote = pairQuote;
    try {
      const pair = new ethers.Contract(pairAddr, PAIR_ABI, provider);
      const [r0, r1] = await pair.getReserves({ blockTag });
      const t0 = await pair.token0({ blockTag });
      const quoteReserve = t0.toLowerCase() === token.toLowerCase() ? r1 : r0;
      const tokenReserve = t0.toLowerCase() === token.toLowerCase() ? r0 : r1;
      const liqFmt = ethers.formatUnits(quoteReserve, 18);
      checks.push(check("liquidity pair", "pass", `PancakeSwap ${tokenInfo.symbol ?? "token"}/${pairQuote} pair ${pairAddr}, ${liqFmt} ${pairQuote} in reserves`));
      const liqNum = Number(liqFmt);
      if (liqNum >= 100) { /* deep */ }
      else if (liqNum >= 10) score -= 5;
      else if (liqNum >= 1) score -= 15;
      else score -= 25;
      evidence.liquidityQuote = liqFmt;
      evidence.tokenReserve = tokenReserve.toString();
    } catch (e) {
      checks.push(check("liquidity pair", "unknown", `pair ${pairAddr} found but reserves could not be read: ${String(e?.message || e).slice(0, 100)}`));
      score -= 10;
    }
  }

  // (c) honeypot simulation: buy then sell via eth_call (read-only)
  if (pairAddr === ethers.ZeroAddress) {
    checks.push(check("honeypot simulation", "unknown", "simulation unavailable — no DEX pair to simulate against"));
    evidence.simulation = { status: "unavailable", reason: "no pair" };
  } else {
    const deadline = Math.floor(Date.now() / 1000) + 600;
    const buy = await simulateBuy(token, deadline, blockTag);
    if (!buy.ok) {
      checks.push(check("honeypot simulation", "unknown", `buy simulation failed (${buy.reason}) — cannot test the sell side; this is not proof of a honeypot`));
      evidence.simulation = { status: "unavailable", reason: `buy failed: ${buy.reason}` };
      score -= 15;
    } else {
      // Sell side needs eth_call stateOverride. First prove this RPC honours
      // it (many free public endpoints silently ignore it); if it does not,
      // say so plainly instead of faking a sell test.
      let pairBalance = null;
      try { pairBalance = await erc20.balanceOf(pairAddr, { blockTag }); } catch { /* ignore */ }
      let sd = { supported: false, balanceSlot: null };
      if (pairBalance !== null) sd = await stateDiffSupported(token, pairAddr, pairBalance, blockTag);
      if (!sd.supported) {
        checks.push(check("honeypot simulation", "unknown", "buy simulation passed, but the sell side is unavailable — this RPC does not honour eth_call state overrides, which are required to fund a test seller (no holder data is faked)"));
        evidence.simulation = { status: "unavailable", reason: "RPC ignores eth_call stateOverride", buy: "ok" };
        score -= 10;
      } else if (sd.balanceSlot === null) {
        checks.push(check("honeypot simulation", "unknown", "buy simulation passed, but the token's balance storage slot could not be located — sell simulation unavailable"));
        evidence.simulation = { status: "unavailable", reason: "balance slot not found", buy: "ok" };
        score -= 10;
      } else {
        const allowanceSlot = await detectAllowanceSlot(token, sd.balanceSlot, blockTag);
        if (allowanceSlot === null) {
          checks.push(check("honeypot simulation", "unknown", "buy simulation passed, but the token's allowance storage slot could not be located — sell simulation unavailable"));
          evidence.simulation = { status: "unavailable", reason: "allowance slot not found", buy: "ok" };
          score -= 10;
        } else {
          const sell = await simulateSell(token, buy.tokensOut, deadline, blockTag, sd.balanceSlot, allowanceSlot);
          if (sell.ok) {
            checks.push(check("honeypot simulation", "pass", `buy of 0.01 BNB and sell of ${ethers.formatUnits(buy.tokensOut, decimals)} ${tokenInfo.symbol ?? "tokens"} both simulated successfully on-chain — no honeypot behaviour detected`));
            evidence.simulation = { status: "ok", buy: "ok", sell: "ok", bnbOut: ethers.formatEther(sell.bnbOut) };
          } else {
            checks.push(check("honeypot simulation", "fail", `buy simulated fine, but the sell reverted (${sell.reason}) — tokens cannot be sold back: honeypot behaviour`));
            evidence.simulation = { status: "honeypot", buy: "ok", sell: "failed", reason: sell.reason };
            score = Math.min(score, 15);
          }
        }
      }
    }
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  let verdict;
  const sim = evidence.simulation;
  if (sim?.status === "honeypot") verdict = "DANGER";
  else if (!metaOk && pairAddr === ethers.ZeroAddress) verdict = "UNKNOWN";
  else if (score >= 80) verdict = "SAFE";
  else if (score >= 60) verdict = "CAUTION";
  else verdict = "DANGER";

  return { verdict, score, token: tokenInfo, checks, evidence };
}
