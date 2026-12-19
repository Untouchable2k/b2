// Shared by every page: wallet connection, contracts, formatting and status messages.
"use strict";

const ABI = {
  erc20: [
    "function approve(address spender, uint256 amount) returns (bool)",
    "function allowance(address owner, address spender) view returns (uint256)",
    "function balanceOf(address account) view returns (uint256)",
    "function symbol() view returns (string)",
    "function decimals() view returns (uint8)",
  ],
  vault: [
    "function deposit(uint256,uint256,uint256,uint256,address,uint256) returns (uint256,uint256,uint256)",
    "function redeem(uint256,address,address,uint256,uint256,uint256) returns (uint256,uint256)",
    "function exit(uint256,uint256,uint256) returns (uint256,uint256)",
    "function getReward()",
    "function getRewardForTokens(address[])",
    "function setRewardParams(address)",
    "function transfer(address,uint256) returns (bool)",
    "function balanceOf(address) view returns (uint256)",
    "function totalSupply() view returns (uint256)",
    "function exitFeeBps() view returns (uint256)",
    "function poolId() view returns (bytes32)",
    "function refreshRewardStatus(address)",
    "function isExcluded(address) view returns (bool)",
    "function earned(address,address) view returns (uint256)",
    "function rewardData(address) view returns (uint256,uint256)",
    "function currentStream(address) view returns (uint256,uint256,uint256)",
    "function claimedThrough(address,address) view returns (uint256)",
    "function owed(address,address) view returns (uint256)",
    "function rewardTokenCount() view returns (uint256)",
    "function rewardsStartTime() view returns (uint256)",
    "function getActiveTokens() view returns (address[])",
    "function archive(uint256)",
    "function RENEWAL_GRACE_PERIOD() view returns (uint256)",
    "function RENEWAL_WINDOW() view returns (uint256)",
    "function LISTING_COOLDOWN() view returns (uint256)",
    "function lastNewListingTime() view returns (uint256)",
    "function quoteListing(address,uint256) view returns (uint256)",
    "function listRewardToken(address,uint256,uint256,uint256) returns (uint256)",
    "function isActive(address) view returns (bool)",
  ],
  lens: [
    "function getRewardOwedStats(address,address) view returns (address[],uint256[],uint256[],uint256[],bool,bool)",
    "function previewDeposit(address,uint256,uint256) view returns (uint256,uint256,uint256)",
    "function previewRedeem(address,uint256) view returns (uint256,uint256,uint256,uint256)",
    "function getUnderlyingBalances(address,address) view returns (uint256,uint256)",
    "function getRewardTokens(address,uint256,uint256) view returns (address[])",
    "function getVotingWeight(address,address,uint256) view returns (uint256)",
    "function getTotalVotingWeight(address,uint256) view returns (uint256)",
  ],
  hook: [
    "function previewSwapFee(bool,int256) view returns (uint24)",
    "function BASE_FEE_PIPS() view returns (uint24)",
    "function countedFrom() view returns (uint128)",
    "function countedTo() view returns (uint128)",
    "function countedSince() view returns (uint256)",
    "function LIQUIDITY_DELAY() view returns (uint256)",
  ],
  router: [
    "function swapTokenTWOTOKENS(address,address,address,address,uint256,uint256,address,address,uint256) payable returns (uint256)",
    "function swapTwoPoolsMultiHop(address,address,address,address,address,address,uint256,uint256,address,address,address,uint256) payable returns (uint256)",
    "function getOutput(address,address,address,address,uint128) returns (uint256)",
    "function getOutputMultiHop(address,address,address,address,address,address,address,address,uint128) returns (uint256)",
    "function swapRoute(address,address,(uint8,address,address,uint24,int24,address)[],uint256,uint256,address,uint256) payable returns (uint256)",
    "function swapSplitRoutes(address,address,(uint8,address,address,uint24,int24,address)[][],uint256[],uint256,address,uint256) payable returns (uint256)",
    "function quoteRoute(address,address,(uint8,address,address,uint24,int24,address)[],uint256) returns (uint256)",
  ],
  stateView: [
    "function getSlot0(bytes32) view returns (uint160,int24,uint24,uint24)",
    "function getLiquidity(bytes32) view returns (uint128)",
  ],
};

const STATE_VIEW = "0xe1dd9c3fa50edb962e442f60dfbc432e24537e4c";
// Multicall3, at the same address on Ethereum and every fork of it. Batches many reads into one eth_call.
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const MULTICALL_ABI = ["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])"];

/**
 * Runs many calls in one eth_call through Multicall3, in batches so no single call gets too big.
 * Each item is { target, iface, method, args }. Returns the decoded first result of each, or null if it failed.
 */
async function multicall(items, batchSize = 25) {
  const mc = new ethers.Contract(MULTICALL3, MULTICALL_ABI, App.provider);
  const out = new Array(items.length).fill(null);
  const batches = [];
  for (let i = 0; i < items.length; i += batchSize) batches.push(i);
  await Promise.all(batches.map(async (start) => {
    const slice = items.slice(start, start + batchSize);
    const calls = slice.map((c) => ({ target: c.target, allowFailure: true, callData: c.iface.encodeFunctionData(c.method, c.args) }));
    const res = await mc.aggregate3.staticCall(calls);
    res.forEach((r, k) => {
      if (!r.success) return;
      try { out[start + k] = slice[k].iface.decodeFunctionResult(slice[k].method, r.returnData)[0]; } catch {}
    });
  }));
  return out;
}
const TX_DEADLINE_SECONDS = 20 * 60;
const DECIMALS = { [CONFIG.b0x.toLowerCase()]: 18, [CONFIG.xbtc.toLowerCase()]: 8, [CONFIG.weth.toLowerCase()]: 18, [CONFIG.usdc.toLowerCase()]: 6 };
const VERIFIED = new Set([CONFIG.b0x, CONFIG.xbtc, CONFIG.weth, CONFIG.usdc, ...(CONFIG.verifiedRewardTokens || [])].map((a) => a.toLowerCase()));

/** Block explorer for the site's network, or "" where there is none (a local test chain). */
const EXPLORER = { 1: "https://etherscan.io", 11155111: "https://sepolia.etherscan.io" }[Number(CONFIG.chainId)] || (typeof CHAINS !== "undefined" && CHAINS.get(Number(CONFIG.chainId))?.[3]) || "";
const NETWORK_NAME = { 1: "Ethereum Mainnet", 11155111: "Sepolia (test network)" }[Number(CONFIG.chainId)] || (typeof CHAINS !== "undefined" && !CONFIG.testChains && CHAINS.get(Number(CONFIG.chainId))?.[0]) || "the local test chain (chain " + CONFIG.chainId + ")";

const App = { provider: null, signer: null, user: null, onConnect: () => {} };

const $ = (id) => document.getElementById(id);

function setStatus(el, type, text, txHash) {
  el.className = "status show " + type;
  el.textContent = text;
  if (txHash && EXPLORER) {
    el.append(" ");
    const a = document.createElement("a");
    a.href = EXPLORER + "/tx/" + encodeURIComponent(txHash);
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = "View on Etherscan";
    el.append(a);
  }
}
function clearStatus(el) { el.className = "status"; el.textContent = ""; }

function fmt(value, decimals, places = 4) {
  const s = ethers.formatUnits(value, decimals);
  const [whole, frac = ""] = s.split(".");
  const trimmed = frac.slice(0, places).replace(/0+$/, "");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (value > 0n && whole === "0" && !trimmed) return "< 0." + "0".repeat(places - 1) + "1";
  return trimmed ? grouped + "." + trimmed : grouped;
}

function parseAmount(text, decimals) {
  const t = (text || "").trim();
  if (!t) return 0n;
  try { return ethers.parseUnits(t, decimals); } catch { return 0n; }
}

// On the local test chain the clock can be moved forward, so deadlines follow the chain, not this computer.
let chainClockOffset = 0;
async function syncChainClock() {
  if (!CONFIG.dev) return;
  try {
    const p = App.provider || new ethers.JsonRpcProvider(CONFIG.rpc);
    const block = await p.getBlock("latest");
    chainClockOffset = Number(block.timestamp) - Math.floor(Date.now() / 1000);
  } catch {}
}
if (CONFIG.dev) { syncChainClock(); setInterval(syncChainClock, 10000); }
function deadline() { return BigInt(Math.floor(Date.now() / 1000) + chainClockOffset + TX_DEADLINE_SECONDS); }
function minusSlippage(amount, bps) { return (amount * (10000n - bps)) / 10000n; }
function slippageBps(input) {
  const pct = Number(input.value);
  if (!Number.isFinite(pct) || pct < 0 || pct >= 50) return 100n;
  return BigInt(Math.round(pct * 100));
}
// Wallets wrap their real reason in errors ethers cannot read ("could not coalesce error"): dig it out
const errorText = (e) => {
  const top = e?.reason || e?.shortMessage || e?.message || String(e);
  if (/missing revert data/i.test(top)) return "The wallet could not work out the gas (missing revert data). Most often the wallet has no coin for gas on this chain, or is on another chain.";
  if (!/coalesce|internal json-rpc|unknown error/i.test(top)) return top;
  const inner = [e?.info?.error, e?.error, e?.data].flatMap((x) => (x ? [x?.data?.message, x?.data?.cause?.message, x?.message] : [])).find((m) => typeof m === "string" && m && !/coalesce|internal json-rpc/i.test(m));
  return inner ? "Your wallet said: " + inner : top + " (your wallet gave no reason: check it is on the right network and has enough ETH for the payment and gas)";
};

function contract(address, abi) { return new ethers.Contract(address, abi, App.signer || App.provider); }

/* ---------- the two staking pools ---------- */

const TOKEN = {
  b0x: { address: CONFIG.b0x, symbol: "B0x", decimals: 18, places: 4 },
  xbtc: { address: CONFIG.xbtc, symbol: "0xBTC", decimals: 8, places: 6 },
  // 1 0xBTC is worth about 0.00001 WETH, so WETH needs more places to show anything
  weth: { address: CONFIG.weth, symbol: "WETH", decimals: 18, places: 10 },
};

/**
 * Each staking vault and its pool. `a` and `b` are the two tokens in the order the page shows them, and the
 * price is shown as `quote` per 1 `base`. `note` says what is special about the pool.
 */
const VAULT_POOLS = [
  {
    key: "b0x", name: "B0x / 0xBTC", vault: CONFIG.vault, hook: CONFIG.hook, a: TOKEN.b0x, b: TOKEN.xbtc,
    base: TOKEN.xbtc, quote: TOKEN.b0x,
    note: "Earns this pool's swap fees, 9/10 of the B0x and ETH that mining pays stakers, every mining bonus token, and 10% of the 0xBTC/WETH pool's swap fees.",
  },
];
if (CONFIG.wethVault) {
  VAULT_POOLS.push({
    key: "weth", name: "0xBTC / WETH", vault: CONFIG.wethVault, hook: CONFIG.wethHook, a: TOKEN.xbtc, b: TOKEN.weth,
    base: TOKEN.xbtc, quote: TOKEN.weth,
    note: "Earns 90% of this pool's swap fees (the other 10% goes to B0x/0xBTC stakers) and 1/10 of the B0x and ETH that mining pays stakers.",
  });
}
for (const p of VAULT_POOLS) p.aIsToken0 = p.a.address.toLowerCase() < p.b.address.toLowerCase();

/** [amount0, amount1] in the pool's order, from amounts of a and b */
function sortAmounts(pool, amountA, amountB) { return pool.aIsToken0 ? [amountA, amountB] : [amountB, amountA]; }
/** { a, b } from amounts in the pool's order */
function unsortAmounts(pool, amount0, amount1) { return pool.aIsToken0 ? { a: amount0, b: amount1 } : { a: amount1, b: amount0 }; }

/** The pool chosen with ?pool=weth in the address, or remembered from last time, or B0x / 0xBTC. */
function initialPool() {
  let want = new URLSearchParams(location.search).get("pool");
  if (!want) { try { want = localStorage.getItem("b0x.pool"); } catch {} }
  return VAULT_POOLS.find((p) => p.key === want) || VAULT_POOLS[0];
}
App.pool = initialPool();
function choosePool(key) {
  App.pool = VAULT_POOLS.find((p) => p.key === key) || VAULT_POOLS[0];
  try { localStorage.setItem("b0x.pool", App.pool.key); } catch {}
  const url = new URL(location.href);
  url.searchParams.set("pool", App.pool.key);
  history.replaceState(null, "", url);
}

const vault = (pool = App.pool) => contract(pool.vault, ABI.vault);
const hook = () => contract(CONFIG.hook, ABI.hook);
const router = () => contract(CONFIG.router, ABI.router);
const lens = () => contract(CONFIG.lens, ABI.lens);
const stateView = () => contract(STATE_VIEW, ABI.stateView);
const erc20 = (a) => contract(a, ABI.erc20);

// The B0x pool's currency0 (the lower address), for the swap page's fee preview.
const b0xIsToken0 = CONFIG.b0x.toLowerCase() < CONFIG.xbtc.toLowerCase();
const token0 = b0xIsToken0 ? CONFIG.b0x : CONFIG.xbtc;

/** A pool's price as a display number: `pool.quote` per 1 `pool.base`, or null before the pool exists. */
async function poolPrice(pool = App.pool) {
  const id = await vault(pool).poolId();
  const [sqrt] = await stateView().getSlot0(id);
  if (sqrt === 0n) return null;
  const raw = (Number(sqrt) / 2 ** 96) ** 2; // raw currency1 per raw currency0
  const [t0, t1] = pool.aIsToken0 ? [pool.a, pool.b] : [pool.b, pool.a];
  const oneIn0 = raw * 10 ** (t0.decimals - t1.decimals); // whole currency1 per whole currency0
  return pool.base === t0 ? oneIn0 : 1 / oneIn0;
}
function priceText(pool, price, digits = 4) {
  if (!price) return "Pool not created yet";
  // Small prices (WETH per 0xBTC is about 0.00001) keep their significant digits
  const opts = price < 1 ? { maximumSignificantDigits: 6 } : { maximumFractionDigits: digits };
  return price.toLocaleString(undefined, opts) + " " + pool.quote.symbol + " per " + pool.base.symbol;
}

/** Waits for a transaction and reports each step. Returns the receipt. */
async function sendTx(statusEl, label, promise) {
  setStatus(statusEl, "info", label + ": confirm in your wallet...");
  const tx = await promise;
  setStatus(statusEl, "info", label + ": waiting for confirmation...", tx.hash);
  // Wait through the site's own connection: wallets' free RPCs often refuse the repeated checks ("rate limit exceeded")
  // even though the transaction went through
  let receipt;
  try {
    const site = typeof reader !== "undefined" ? reader : (App.site ??= new ethers.JsonRpcProvider(CONFIG.rpc, Number(CONFIG.chainId), { staticNetwork: true, cacheTimeout: -1 }));
    for (let i = 0; !(receipt = await site.getTransactionReceipt(tx.hash)); i++) { // checks each second, for up to an hour
      if (i > 3600) throw new Error("not seen");
      await new Promise((r) => setTimeout(r, 1000));
    }
    // Then until the same connection's latest state includes it (its sender's count has moved past it), so reading
    // right after sees the change: a connection can answer the receipt before its "latest" state has caught up
    for (let i = 0; i < 40 && Number(await site.send("eth_getTransactionCount", [tx.from, "latest"])) <= tx.nonce; i++) await new Promise((r) => setTimeout(r, 500));
  } catch { receipt = await tx.wait().catch((e) => e.receipt); } // the site's connection failed: ask the wallet
  if (!receipt || receipt.status !== 1) throw new Error(label + " failed on chain. Nothing changed, apart from the gas.");
  setStatus(statusEl, "success", label + ": done.", tx.hash);
  return receipt;
}

async function ensureAllowance(statusEl, token, spender, amount, symbol) {
  const current = await erc20(token).allowance(App.user, spender);
  if (current >= amount) return;
  await sendTx(statusEl, "Approve " + symbol, erc20(token).approve(spender, ethers.MaxUint256));
}

/** Asks the wallet to move to chain `id`. If it does not know the chain, adds it from `info` ([name, RPC, currency, explorer]) and moves. */
async function walletTo(id, info) {
  try { return await walletMove(id, info); } catch (e) { try { sessionStorage.removeItem("b0x.reconnect"); } catch {} throw e; }
}
async function walletMove(id, info) {
  const chainId = "0x" + Number(id).toString(16), ask = (method, params) => window.ethereum.request({ method, params: [params] });
  try { sessionStorage.setItem("b0x.reconnect", "1"); } catch {} // the wallet's move reloads the page: connect again after
  try { return await ask("wallet_switchEthereumChain", { chainId }); }
  catch (e) {
    // Wallets say "unknown chain" in different ways: MetaMask 4902 (sometimes wrapped in -32603), Rabby and others in words
    const code = e.code ?? e.data?.originalError?.code, said = String(e.message || "");
    if (code === 4001 || /reject|denied|cancel/i.test(said) || !info?.[1]) throw e;
    if (code !== 4902 && code !== -32603 && !/unrecognized|not (been )?added|unknown chain|not supported|no chain|add (it|the chain)/i.test(said)) throw e;
  }
  const [name, rpc, currency = "ETH", explorer] = info;
  await ask("wallet_addEthereumChain", { chainId, chainName: name, rpcUrls: [rpc], nativeCurrency: { name: currency, symbol: currency, decimals: 18 }, ...(explorer ? { blockExplorerUrls: [explorer] } : {}) });
  try { await ask("wallet_switchEthereumChain", { chainId }); } catch {} // most wallets move when adding; some need asking again
}

/** Moves the wallet to this page's chain: the picked one on pages with a chain picker, otherwise the site's own */
const moveWallet = () => (typeof switchChain === "function" ? switchChain() : walletTo(CONFIG.chainId, [NETWORK_NAME.replace(/ \(.*\)$/, ""), CONFIG.rpc, "ETH", EXPLORER]));

async function connectWallet() {
  if (!window.ethereum) {
    alert("No web3 wallet found. Install MetaMask or another wallet extension.");
    return;
  }
  App.provider = new ethers.BrowserProvider(window.ethereum);
  await App.provider.send("eth_requestAccounts", []);
  // Every page moves the wallet to its chain on connecting, adding the chain if needed. The wallet reports that, which reloads the page.
  if ((await App.provider.getNetwork()).chainId !== BigInt(CONFIG.chainId)) {
    try { await moveWallet(); App.provider = new ethers.BrowserProvider(window.ethereum); } catch {}
  }
  App.signer = await App.provider.getSigner();
  App.user = await App.signer.getAddress();
  const network = await App.provider.getNetwork();
  $("walletDisconnected").classList.add("hidden");
  $("walletConnected").classList.remove("hidden");
  $("walletAddress").textContent = App.user;
  await syncChainClock();
  const right = network.chainId === BigInt(CONFIG.chainId);
  const want = NETWORK_NAME;
  $("networkStatus").textContent = right ? want.replace(/^the l/, "L") : "Wrong network, switch to " + want;
  $("networkStatus").style.color = right ? "" : "var(--red)";
  if (!right) { // one click to move the wallet, adding the chain if it does not know it
    const b = document.createElement("button"); b.className = "secondary small"; b.textContent = "Switch wallet"; b.style.marginLeft = "8px";
    b.addEventListener("click", () => moveWallet().catch((e) => alert(errorText(e)))); $("networkStatus").append(b);
  }
  if (right) await App.onConnect();
}

window.addEventListener("DOMContentLoaded", () => {
  const btn = $("connectBtn");
  if (btn) btn.addEventListener("click", () => connectWallet().catch((e) => alert(errorText(e))));
  try { if (sessionStorage.getItem("b0x.reconnect")) { sessionStorage.removeItem("b0x.reconnect"); connectWallet().catch(() => {}); } } catch {}
  if (window.ethereum?.on) {
    window.ethereum.on("accountsChanged", () => location.reload());
    window.ethereum.on("chainChanged", () => location.reload());
  }
});
