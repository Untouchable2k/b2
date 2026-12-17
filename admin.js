// Admin and inspection page for the vaults, mining, lens and router. Built from the compiled ABIs in abis.js,
// so every public value and function shows up, with the @notice text from the contracts' source.
"use strict";

// `kind` picks the overview; `pool` ties a vault or hook to its entry in VAULT_POOLS (app.js).
// A page can set ADMIN_PAGE before this script to show other contracts with the same tools.
const PAGE_SET = window.ADMIN_PAGE || {};
Object.assign(ABIS, PAGE_SET.abis); Object.assign(ABI_DOCS, PAGE_SET.docs);
const CONTRACTS = PAGE_SET.contracts || [
  { key: "vault", kind: "vault", pool: "b0x", title: "B0x/0xBTC vault", address: () => CONFIG.vault },
  ...(CONFIG.wethVault ? [
    { key: "wethVault", kind: "vault", pool: "weth", title: "0xBTC/WETH vault", address: () => CONFIG.wethVault },
  ] : []),
  { key: "mining", title: "Mining", address: () => CONFIG.mining },
  { key: "lens", title: "Vault lens", address: () => CONFIG.lens },
  { key: "router", title: "Swap router", address: () => CONFIG.router },
  { key: "rewardMath", title: "Reward math library", address: () => CONFIG.rewardMath || "" },
];

// Who may call each write function. Anything not listed can be called by anyone.
const ROLES = {
  vault: {
    transferOwnership: "owner", addFeeManager: "owner", removeFeeManager: "owner", setExitFeeBps: "manager",
    unlockCallback: "poolManager",
  },
};
ROLES.wethVault = ROLES.vault;
Object.assign(ROLES, PAGE_SET.roles);
const ROLE_TEXT = {
  owner: ["owner", "Owner only"], manager: ["manager", "Owner or fee manager"], self: ["manager", "A fee manager, for its own slot"],
  poolManager: ["owner", "Uniswap PoolManager only"],
};
// Inputs that hold an amount of a token. The unit picker defaults to that token's decimals.
const UNIT_OPTIONS = [["raw", 0], ["USDC (6)", 6], ["0xBTC (8)", 8], ["shares (13)", 13], ["B0x / WETH / ETH (18)", 18]];
const SHARE_VALUES = /^(totalSupply|totalAssets|excludedSupply|MINIMUM_LIQUIDITY|maxRedeem|balanceOf|shares|value|convertTo|getVotingWeight|getTotalVotingWeight|getPastBalance)/i;
const DURATIONS = /^(DAY|LISTING_COOLDOWN|RENEWAL_WINDOW|RENEWAL_GRACE_PERIOD|rewardDuration)$/;

const isShares = (name) => SHARE_VALUES.test(name) || !!PAGE_SET.shares?.test(name);
const isDuration = (name) => DURATIONS.test(name) || !!PAGE_SET.durations?.test(name);

const Admin = { read: null, chainId: 0, tokens: {}, roles: {}, current: CONTRACTS[0].key, labels: {} };

/* ---------- reading ---------- */

function readContract(key) {
  const c = CONTRACTS.find((x) => x.key === key);
  return new ethers.Contract(c.address(), ABIS[key], Admin.read);
}
function writeContract(key) {
  const c = CONTRACTS.find((x) => x.key === key);
  return new ethers.Contract(c.address(), ABIS[key], App.signer);
}
async function tokenInfo(address) {
  const a = address.toLowerCase();
  if (Admin.tokens[a]) return Admin.tokens[a];
  const t = new ethers.Contract(address, ABI.erc20, Admin.read);
  let symbol = "?", decimals = 18;
  try { symbol = await t.symbol(); } catch {}
  try { decimals = Number(await t.decimals()); } catch {}
  Admin.tokens[a] = { symbol, decimals };
  return Admin.tokens[a];
}
function labelFor(address) {
  const a = address.toLowerCase();
  if (App.user && a === App.user.toLowerCase()) return "you";
  return Admin.labels[a] || "";
}
function buildLabels() {
  const names = {
    b0x: "B0x", rightsTo0xBitcoin: "RightsTo0xBitcoin", xbtc: "0xBTC", weth: "WETH", usdc: "USDC", hook: "B0x/0xBTC hook",
    vault: "B0x/0xBTC vault", wethVault: "0xBTC/WETH vault", wethHook: "0xBTC/WETH hook", mining: "Mining",
    router: "Router", lens: "Lens", rewardMath: "B0xRewardMath",
  };
  for (const [k, n] of Object.entries(names)) if (CONFIG[k]) Admin.labels[CONFIG[k].toLowerCase()] = n;
  Admin.labels["0xE03A1074c86CFeDd5C142C4F04F1a1536e203543"] = "Uniswap V4 PoolManager";
  Admin.labels["0x000000000000000000000000000000000000dead"] = "Locked shares (dead address)";
  Admin.labels["0x0000000000000000000000000000000000000000"] = "none";
}

/* ---------- formatting ---------- */

function group(n) { return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
function duration(secs) {
  const s = Number(secs);
  if (s % 86400 === 0) return s / 86400 + (s === 86400 ? " day" : " days");
  if (s % 3600 === 0) return s / 3600 + " hours";
  return group(secs) + " seconds";
}
function dateText(ts) { return new Date(Number(ts) * 1000).toISOString().replace("T", " ").replace(".000Z", " UTC"); }

/** Formats one value for display. Returns [main text, small text under it]. */
async function show(name, type, value, ctx = {}) {
  if (type === "address") {
    const label = labelFor(value);
    let sub = label;
    if (!label && ctx.tokenish) { try { sub = (await tokenInfo(value)).symbol; } catch {} }
    return [value, sub];
  }
  if (type === "bool") return [value ? "Yes" : "No", ""];
  if (type.startsWith("bytes")) return [value, ""];
  if (type === "string") return [value, ""];
  if (/^u?int/.test(type)) {
    const v = BigInt(value);
    const n = name || "";
    if (v === ethers.MaxUint256) return ["Never (no limit)", "max uint256"];
    if (n === "BPS") return [group(v), "100% in basis points"];
    if (/Bps$/i.test(n)) return [Number(v) / 100 + "%", group(v) + " basis points"];
    if (PAGE_SET.percents?.test(n)) return [Number(v) / 10000 + "%", group(v) + " (1,000,000 = 100%)"];
    if (isDuration(n)) return [duration(v), group(v) + " seconds"];
    if (/(Time|timestamp|^deadline|Since)$/i.test(n) && v > 1_000_000_000n) return [dateText(v), group(v)];
    if (/(Day|^day|days_)$/i.test(n) && v > 10_000n && v < 200_000n) return [new Date(Number(v) * 86400000).toISOString().slice(0, 10), "UTC day " + group(v)];
    if (ctx.decimals !== undefined) return [fmt(v, ctx.decimals, 6) + (ctx.symbol ? " " + ctx.symbol : ""), group(v) + " raw"];
    if (isShares(n)) return [fmt(v, 13, 6) + " shares", group(v) + " raw (1 share unit = 1 unit of liquidity)"];
    return [group(v), ""];
  }
  return [String(value), ""];
}

/** Renders a value of any ABI type into an element: structs and arrays become nested lists. */
async function renderValue(param, value, ctx = {}) {
  const box = document.createElement("div");
  if (param.type === "tuple" || param.type.startsWith("tuple")) {
    if (param.type.endsWith("[]")) {
      for (let i = 0; i < value.length; i++) box.append(await renderValue({ ...param, type: param.type.slice(0, -2), name: "#" + i }, value[i], ctx));
      if (!value.length) box.textContent = "(empty)";
      return box;
    }
    for (let i = 0; i < param.components.length; i++) {
      const c = param.components[i];
      box.append(await kvRow(c.name || "#" + i, "", c, value[i], ctx));
    }
    return box;
  }
  if (param.type.endsWith("[]")) {
    const inner = { ...param, type: param.type.slice(0, -2) };
    if (!value.length) { box.textContent = "(empty)"; return box; }
    for (let i = 0; i < value.length; i++) {
      const [main, sub] = await show(param.name, inner.type, value[i], { tokenish: true, ...ctx });
      const line = document.createElement("div");
      line.textContent = main + (sub ? "  (" + sub + ")" : "");
      box.append(line);
    }
    return box;
  }
  const [main, sub] = await show(param.name, param.type, value, ctx);
  box.textContent = main;
  if (sub) { const s = document.createElement("small"); s.textContent = sub; box.append(s); }
  return box;
}

async function kvRow(name, note, param, value, ctx) {
  const row = document.createElement("div");
  row.className = "kv";
  const k = document.createElement("div");
  k.className = "k";
  k.textContent = name;
  if (note) { const s = document.createElement("small"); s.textContent = note; k.append(s); }
  const v = document.createElement("div");
  v.className = "v";
  try { v.append(await renderValue(param, value, ctx)); } catch (e) { v.textContent = "?"; }
  row.append(k, v);
  return row;
}

function doc(key, fn) {
  const sig = fn.name + "(" + fn.inputs.map((i) => typeString(i)).join(",") + ")";
  return (ABI_DOCS[key] || {})[sig] || "";
}
function typeString(p) {
  if (p.type.startsWith("tuple")) return "(" + p.components.map(typeString).join(",") + ")" + p.type.slice(5);
  return p.type;
}

/* ---------- inputs ---------- */

function inputFor(param, fnName) {
  const wrap = document.createElement("div");
  wrap.className = "field";
  const lab = document.createElement("label");
  lab.innerHTML = "<code></code> <span></span>";
  lab.querySelector("code").textContent = param.name || "value";
  lab.querySelector("span").textContent = param.type;
  wrap.append(lab);
  let get;
  if (/^u?int\d*$/.test(param.type)) {
    const row = document.createElement("div");
    row.className = "unit";
    const inp = document.createElement("input");
    inp.type = "text";
    inp.placeholder = "number";
    const sel = document.createElement("select");
    for (const [t, d] of UNIT_OPTIONS) { const o = document.createElement("option"); o.value = d; o.textContent = t; sel.append(o); }
    if (/deadline/i.test(param.name)) {
      inp.value = String(Math.floor(Date.now() / 1000) + 3600 + (Admin.timeOffset || 0));
    }
    if (/^(maxFee)$/.test(param.name)) sel.value = "6";
    row.append(inp, sel);
    wrap.append(row);
    get = () => {
      const t = inp.value.trim();
      if (!t) throw new Error("Enter " + (param.name || "a number"));
      return ethers.parseUnits(t, Number(sel.value));
    };
  } else if (param.type === "bool") {
    const sel = document.createElement("select");
    for (const v of ["false", "true"]) { const o = document.createElement("option"); o.value = v; o.textContent = v; sel.append(o); }
    wrap.append(sel);
    get = () => sel.value === "true";
  } else {
    const inp = document.createElement("input");
    inp.type = "text";
    if (param.type === "address") {
      inp.placeholder = "0x... or: me, vault, hook, wethVault, wethHook, mining, b0x, xbtc, weth, usdc";
      if (/^(vault)$/.test(param.name)) inp.value = currentVault();
    } else if (param.type.endsWith("[]")) {
      inp.placeholder = "comma separated: " + param.type.slice(0, -2);
    } else if (param.type.startsWith("tuple")) {
      inp.placeholder = "JSON array of the fields, in order";
    }
    wrap.append(inp);
    get = () => parseInput(param, inp.value.trim());
  }
  return { el: wrap, get };
}

function parseAddress(t) {
  const alias = {
    me: App.user, vault: CONFIG.vault, hook: CONFIG.hook, wethvault: CONFIG.wethVault, wethhook: CONFIG.wethHook,
    mining: CONFIG.mining, b0x: CONFIG.b0x, xbtc: CONFIG.xbtc, weth: CONFIG.weth, usdc: CONFIG.usdc, router: CONFIG.router, lens: CONFIG.lens,
  };
  const a = alias[t.toLowerCase()] || t;
  if (!ethers.isAddress(a)) throw new Error("Not an address: " + t);
  return ethers.getAddress(a);
}
function parseInput(param, text) {
  if (param.type === "address") return parseAddress(text);
  if (param.type.endsWith("[]")) {
    if (!text) return [];
    const inner = { ...param, type: param.type.slice(0, -2) };
    return text.split(",").map((x) => parseInput(inner, x.trim()));
  }
  if (/^u?int/.test(param.type)) return BigInt(text);
  if (param.type === "bool") return text === "true";
  if (param.type.startsWith("tuple")) return JSON.parse(text);
  return text;
}

/* ---------- one function ---------- */

function fnBlock(key, fn) {
  const box = document.createElement("div");
  box.className = "fn";
  const head = document.createElement("div");
  head.className = "fn-head";
  const name = document.createElement("span");
  name.className = "fn-name";
  name.textContent = fn.name + (fn.stateMutability === "payable" ? "  (payable)" : "");
  head.append(name);
  const isWrite = !["view", "pure"].includes(fn.stateMutability);
  if (isWrite) {
    const role = (ROLES[key] || {})[fn.name];
    const tag = document.createElement("span");
    const [cls, text] = role ? ROLE_TEXT[role] : ["anyone", "Anyone"];
    tag.className = "role " + cls + (role && hasRole(key, role) ? " yours" : "");
    tag.textContent = text + (role && hasRole(key, role) ? " (you)" : "");
    head.append(tag);
  }
  box.append(head);
  const note = doc(key, fn);
  if (note) { const d = document.createElement("div"); d.className = "fn-doc"; d.textContent = note; box.append(d); }
  const inputs = document.createElement("div");
  inputs.className = "inputs";
  const getters = fn.inputs.map((p) => { const f = inputFor(p, fn.name); inputs.append(f.el); return f.get; });
  let valueGetter = null;
  if (fn.stateMutability === "payable") {
    const f = inputFor({ name: "ETH to send", type: "uint256" });
    f.el.querySelector("select").value = "18";
    inputs.append(f.el);
    valueGetter = f.get;
  }
  if (fn.inputs.length || valueGetter) box.append(inputs);
  const actions = document.createElement("div");
  actions.className = "fn-actions";
  const result = document.createElement("div");
  result.className = "result";
  const status = document.createElement("div");
  status.className = "status";

  const args = () => getters.map((g) => g());
  const overrides = () => (valueGetter ? { value: valueGetter() } : {});
  const showResult = async (out) => {
    result.replaceChildren();
    const outs = fn.outputs || [];
    const vals = outs.length === 1 ? [out] : out;
    const ctx = await contextFor(fn, args());
    for (let i = 0; i < outs.length; i++) {
      const p = { ...outs[i], name: outs[i].name || (outs.length === 1 ? fn.name : "") };
      result.append(await kvRow(outs[i].name || (outs.length === 1 ? fn.name : "result " + i), "", p, vals[i], ctx));
    }
    if (!outs.length) result.textContent = "Done (no return value).";
  };

  if (!isWrite) {
    const b = button("Read", async () => {
      clearStatus(status);
      try { await showResult(await readContract(key)[fn.name](...args())); }
      catch (e) { setStatus(status, "error", errorText(e)); }
    });
    b.className = "secondary small";
    actions.append(b);
  } else {
    const sim = button("Simulate", async () => {
      clearStatus(status);
      try {
        const c = App.signer ? writeContract(key) : readContract(key);
        const out = await c[fn.name].staticCall(...args(), { ...overrides(), from: App.user || undefined });
        await showResult(out);
        setStatus(status, "success", "Would succeed" + (App.user ? " from your address." : "."));
      } catch (e) { setStatus(status, "error", "Would fail: " + errorText(e)); }
    });
    sim.className = "secondary small";
    const send = button("Send", async () => {
      clearStatus(status);
      if (!App.signer) return setStatus(status, "error", "Connect a wallet first.");
      if (!Admin.rightChain) return setStatus(status, "error", "Switch the wallet to the right network first.");
      try {
        await sendTx(status, fn.name, writeContract(key)[fn.name](...args(), overrides()));
        await refreshCurrent(false);
      } catch (e) { setStatus(status, "error", errorText(e)); }
    });
    send.className = "primary small";
    actions.append(sim, send);
  }
  box.append(actions, result, status);
  return box;
}

/** Decimals to show amounts in, from a token argument where there is one. */
async function contextFor(fn, args) {
  const i = fn.inputs.findIndex((p) => p.type === "address" && /token/i.test(p.name));
  if (i >= 0) { try { const t = await tokenInfo(args[i]); return { decimals: t.decimals, symbol: t.symbol }; } catch {} }
  return {};
}

function button(text, onClick) {
  const b = document.createElement("button");
  b.textContent = text;
  b.addEventListener("click", () => { b.disabled = true; Promise.resolve(onClick()).finally(() => (b.disabled = false)); });
  return b;
}

/* ---------- roles ---------- */

async function loadRoles() {
  Admin.roles = {};
  if (!App.user) return;
  const me = App.user.toLowerCase();
  try {
    const list = [];
    for (const c of CONTRACTS.filter((x) => x.kind)) {
      const k = readContract(c.key);
      const [owner, manager, exempt] = await Promise.all([
        k.owner(), k.isFeeManager(App.user), PAGE_SET.exempt ? PAGE_SET.exempt(k, App.user) : false,
      ]);
      Admin.roles[c.key] = { owner: owner.toLowerCase() === me, manager, exempt };
      if (Admin.roles[c.key].owner) list.push(c.title + " owner");
      if (manager) list.push(c.title + " fee manager");
      if (exempt) list.push(c.title + " fee-exempt swapper");
    }
    $("myRoles").textContent = list.length ? list.join(", ") : "none (you can call the functions marked Anyone)";
  } catch { $("myRoles").textContent = "-"; }
}
function hasRole(key, role) {
  const r = Admin.roles[key];
  if (!r) return false;
  if (role === "owner") return r.owner;
  if (role === "manager") return r.owner || r.manager;
  if (role === "self") return r.manager;
  return false;
}

/* ---------- overviews ---------- */

/** The vault of the tab being shown, or the B0x/0xBTC vault on other tabs */
function currentVault() {
  const c = CONTRACTS.find((x) => x.key === Admin.current);
  const pool = c && c.pool && VAULT_POOLS.find((p) => p.key === c.pool);
  return pool ? pool.vault : CONFIG.vault;
}
function poolOf(key) {
  const c = CONTRACTS.find((x) => x.key === key);
  return VAULT_POOLS.find((p) => p.key === c.pool);
}

async function vaultOverview(key) {
  const pool = poolOf(key);
  const v = readContract(key), l = readContract("lens");
  const panel = section("Overview");
  const grid = document.createElement("div");
  grid.className = "grid";
  const [supply, excluded, exitFee, start, owner, managers] = await Promise.all([
    v.totalSupply(), v.excludedSupply(), v.exitFeeBps(), v.rewardsStartTime(), v.owner(), v.getFeeManagers(),
  ]);
  let principal = null;
  try { const r = await l.previewRedeem(pool.vault, supply); principal = unsortAmounts(pool, r[0] + r[2], r[1] + r[3]); } catch {}
  const price = await poolPrice(pool).catch(() => null);
  const [shareTo, shareBps] = await Promise.all([v.feeShareTo(), v.feeShareBps()]);
  const rows = [
    ["Pool price", priceText(pool, price, 6)],
    ["Total shares", fmt(supply, 13, 6)],
    ["Shares left out of rewards (contracts)", fmt(excluded, 13, 6)],
    [pool.a.symbol + " in the position", principal ? fmt(principal.a, pool.a.decimals, pool.a.places) : "-"],
    [pool.b.symbol + " in the position", principal ? fmt(principal.b, pool.b.decimals, pool.b.places) : "-"],
    ["Exit fee", Number(exitFee) / 100 + "%"],
    ["Swap fees shared", shareBps > 0n ? Number(shareBps) / 100 + "% to " + shareTo + (labelFor(shareTo) ? " (" + labelFor(shareTo) + ")" : "") + ", fixed" : "none, all stay with this vault"],
    ["Rewards can start", dateText(start)],
    ["Owner", owner + (labelFor(owner) ? " (" + labelFor(owner) + ")" : "")],
    ["Fee managers", managers.length ? managers.join(", ") : "none"],
  ];
  for (const [k, val] of rows) grid.append(simpleRow(k, val));
  panel.append(grid);

  // Every reward token ever listed
  const count = Number(await v.rewardTokenCount());
  const table = document.createElement("table");
  table.className = "list";
  table.innerHTML = "<tr><th>#</th><th>Token</th><th>State</th><th>In vault</th><th>Promised to holders</th><th>Current stream</th><th>Listing ends</th><th></th></tr>";
  const now = BigInt(Admin.chainTime);
  for (let i = 0; i < count; i++) {
    const token = await v.rewardTokens(i);
    const info = await tokenInfo(token);
    const [[finalTime, reserved], stream, active, archived, held] = await Promise.all([
      v.rewardData(token), v.currentStream(token), v.isActive(token), v.isArchived(token),
      new ethers.Contract(token, ABI.erc20, Admin.read).balanceOf(pool.vault),
    ]);
    const [amount, startDay, endDay] = stream;
    const tr = document.createElement("tr");
    const streaming = endDay > now / 86400n;
    const cells = [
      String(i + 1),
      info.symbol + " " + token,
      archived ? "archived" : active ? (streaming ? "streaming" : "active, no stream") : "not active",
      fmt(held, info.decimals, 4),
      fmt(reserved, info.decimals, 4),
      endDay === 0n ? "never started" : fmt(amount, info.decimals, 4) + " over " + new Date(Number(startDay) * 86400000).toISOString().slice(0, 10) + " to " + new Date(Number(endDay) * 86400000).toISOString().slice(0, 10),
      finalTime === ethers.MaxUint256 ? "core, never" : dateText(finalTime),
    ];
    for (const c of cells) { const td = document.createElement("td"); td.textContent = c; tr.append(td); }
    const td = document.createElement("td");
    if (active && !streaming) {
      td.append(txButton("Start stream", () => writeContract(key).setRewardParams(token)));
    }
    tr.append(td);
    table.append(tr);
  }
  const t = section("Reward tokens (every token ever listed)");
  t.append(table);
  const container = document.createElement("div");
  container.append(panel, t);
  if (App.user) container.append(await myRewards(key));
  return container;
}

async function myRewards(key) {
  const pool = poolOf(key);
  const l = readContract("lens");
  const s = section("Your rewards");
  try {
    const [tokens, owed, daily, ends, excluded, earns] = await l.getRewardOwedStats(pool.vault, App.user);
    const shares = await readContract(key).balanceOf(App.user);
    s.append(simpleRow("Your shares", fmt(shares, 13, 6)));
    s.append(simpleRow("Earning rewards", excluded ? "No" + (earns ? " (recheck to start)" : " (a contract that has not opted in)") : "Yes"));
    for (let i = 0; i < tokens.length; i++) {
      const info = await tokenInfo(tokens[i]);
      const row = simpleRow(info.symbol, fmt(owed[i], info.decimals, 6) + " claimable" + (daily[i] ? ", stream pays " + fmt(daily[i], info.decimals, 4) + " a day to all holders" : ""));
      if (owed[i] > 0n) row.append(txButton("Claim", () => writeContract(key).getRewardForTokens([tokens[i]])));
      s.append(row);
    }
    const b = document.createElement("div"); b.className = "btnrow";
    b.append(txButton("Claim every active token", () => writeContract(key).getReward()));
    s.append(b);
    s.append(note("Rewards are credited per UTC day: each day's share becomes claimable when the day ends."));
  } catch (e) { s.append(note("Could not read: " + errorText(e))); }
  return s;
}

async function routerOverview() {
  const r = readContract("router");
  const s = section("Overview");
  const [ur, quoter, permit2] = await Promise.all([r.universalRouter(), r.quoter(), r.permit2()]);
  s.append(simpleRow("Uniswap Universal Router", ur), simpleRow("Uniswap V4 Quoter", quoter), simpleRow("Permit2", permit2));
  s.append(note("The router holds no funds between transactions and has no owner. getOutput and getOutputMultiHop are quotes: use Simulate."));
  return s;
}

function miningOverview() {
  const s = section("About this contract");
  s.append(note("Proof of Work mining. It has no owner. Stakers' B0x and ETH go 9/10 to the B0x/0xBTC vault (AddressLPReward) and 1/10 to the 0xBTC/WETH vault (AddressLPReward2), four times per difficulty period. Mining bonus tokens go only to the B0x/0xBTC vault. Every value is below; Simulate any function to see what it would do."));
  return s;
}

function rewardMathOverview() {
  const s = section("About this contract");
  s.append(simpleRow("Address", CONFIG.rewardMath || "see the deployment file"));
  s.append(note("B0xRewardMath is a linked library: the vault runs its code on the vault's own storage (DELEGATECALL), to stay under the contract size limit. It has no storage, no owner and no functions to call from outside. Everything it works out is readable on the Vault tab: earned, rewardIndexAt, indexAt, claimedThrough."));
  return s;
}

/* ---------- small DOM helpers ---------- */

function section(title) {
  const p = document.createElement("div");
  p.className = "panel";
  const h = document.createElement("h2");
  h.textContent = title;
  p.append(h);
  return p;
}
function simpleRow(k, v) {
  const r = document.createElement("div");
  r.className = "kv";
  const a = document.createElement("div"); a.className = "k"; a.textContent = k;
  const b = document.createElement("div"); b.className = "v"; b.textContent = v;
  r.append(a, b);
  return r;
}
function note(text) { const n = document.createElement("div"); n.className = "small-note"; n.textContent = text; return n; }
function txButton(text, make) {
  const wrap = document.createElement("span");
  const st = document.createElement("div");
  st.className = "status";
  const b = button(text, async () => {
    // Results go to the page-level message too, since a refresh redraws this row.
    const page = $("pageStatus");
    if (!App.signer || !Admin.rightChain) return setStatus(page, "error", text + ": connect a wallet on the right network.");
    try { await sendTx(page, text, make()); await refreshCurrent(false); } catch (e) { setStatus(page, "error", text + ": " + errorText(e)); }
  });
  b.className = "secondary small";
  wrap.append(b, st);
  return wrap;
}

/* ---------- the generic part: every value and function ---------- */

async function genericSections(key) {
  const abi = ABIS[key].filter((f) => f.type === "function");
  const hidden = new Set(Object.entries(ROLES[key] || {}).filter(([, r]) => r === "poolManager").map(([n]) => n));
  const views = abi.filter((f) => ["view", "pure"].includes(f.stateMutability) && !hidden.has(f.name));
  const writes = abi.filter((f) => !["view", "pure"].includes(f.stateMutability) && !hidden.has(f.name));
  const out = document.createElement("div");

  // Stored values: every view with no inputs, read now.
  const stored = section("Every stored value and setting");
  const grid = document.createElement("div");
  grid.className = "grid";
  const c = readContract(key);
  const simple = views.filter((f) => !f.inputs.length).sort((a, b) => a.name.localeCompare(b.name));
  const values = await Promise.all(simple.map((f) => c[f.name]().then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }))));
  for (let i = 0; i < simple.length; i++) {
    const f = simple[i];
    if (!values[i].ok) { grid.append(simpleRow(f.name, "reverts: " + errorText(values[i].e))); continue; }
    if (f.outputs.length === 1) grid.append(await kvRow(f.name, doc(key, f), { ...f.outputs[0], name: f.outputs[0].name || f.name }, values[i].v, {}));
    else grid.append(await kvRow(f.name, doc(key, f), { type: "tuple", components: f.outputs }, values[i].v, {}));
  }
  stored.append(grid);
  if (!simple.length) stored.append(note("Nothing to read without inputs."));
  out.append(stored);

  // Lookups: views with inputs.
  const lookups = views.filter((f) => f.inputs.length).sort((a, b) => a.name.localeCompare(b.name));
  if (lookups.length) {
    const s = section("Look up (views with inputs)");
    s.append(note("Addresses accept shortcuts: me, vault, hook, wethVault, wethHook, mining, b0x, xbtc, weth, usdc. Pick the unit next to amounts, or leave it at raw."));
    for (const f of lookups) s.append(fnBlock(key, f));
    out.append(s);
  }

  // Actions: everything that writes, admin first.
  if (writes.length) {
    const rank = (f) => { const r = (ROLES[key] || {})[f.name]; return r === "owner" ? 0 : r ? 1 : 2; };
    writes.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    const s = section("Actions (functions that send a transaction)");
    s.append(note("Simulate shows whether a call would succeed and what it returns, without sending anything."));
    for (const f of writes) s.append(fnBlock(key, f));
    out.append(s);
  }
  if (hidden.size) out.append(note("Hidden: " + [...hidden].join(", ") + ", which only the Uniswap PoolManager can call."));
  return out;
}

/* ---------- page ---------- */

async function refreshCurrent(scrollTop = true) {
  const view = $("contractView");
  const key = Admin.current;
  const c = CONTRACTS.find((x) => x.key === key);
  await refreshChainTime();
  const header = section(c.title);
  header.append(simpleRow("Address", c.address() || "not set in config.js"));
  const parts = [header];
  try {
    if (c.kind === "vault") parts.push(await vaultOverview(key));
    if (PAGE_SET.overview && c.kind !== "vault") parts.push(await PAGE_SET.overview(key));
    if (key === "mining") parts.push(miningOverview());
    if (key === "router") parts.push(await routerOverview());
    if (key === "rewardMath") parts.push(rewardMathOverview());
    if (key !== "rewardMath") parts.push(await genericSections(key));
  } catch (e) {
    const s = section("Could not read this contract");
    s.append(note(errorText(e) + ". Is it deployed at this address on this chain?"));
    parts.push(s);
  }
  view.replaceChildren(...parts);
  if (scrollTop) window.scrollTo(0, 0);
}

function renderTabs() {
  const tabs = $("contractTabs");
  tabs.replaceChildren();
  for (const c of CONTRACTS) {
    const b = document.createElement("button");
    b.className = "secondary" + (c.key === Admin.current ? " active" : "");
    b.textContent = c.title;
    b.addEventListener("click", () => { Admin.current = c.key; history.replaceState(null, "", "#" + c.key); renderTabs(); refreshCurrent(); });
    tabs.append(b);
  }
}

async function refreshChainTime() {
  const block = await Admin.read.getBlock("latest");
  Admin.chainTime = Number(block.timestamp);
  Admin.timeOffset = Admin.chainTime - Math.floor(Date.now() / 1000);
  $("chainTime").textContent = dateText(block.timestamp) + (Math.abs(Admin.timeOffset) > 120 ? "  (moved from real time)" : "");
}

/* ---------- local test chain tools ---------- */

async function devRpc(method, params = []) {
  const res = await fetch(CONFIG.dev.rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await res.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
async function warpTo(ts) {
  await devRpc("evm_setNextBlockTimestamp", [ethers.toQuantity(ts)]);
  await devRpc("evm_mine", []);
}
async function setTokenBalance(token, slot, holder, amount) {
  const key = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [holder, slot]));
  await devRpc("anvil_setStorageAt", [token, key, ethers.toBeHex(amount, 32)]);
}
function setupDevTools() {
  if (!CONFIG.dev) return;
  $("devPanel").classList.remove("hidden");
  const st = $("devStatus");
  const run = async (label, fn) => {
    try { setStatus(st, "info", label + "..."); await fn(); setStatus(st, "success", label + ": done."); await refreshCurrent(false); }
    catch (e) { setStatus(st, "error", label + ": " + errorText(e)); }
  };
  for (const b of document.querySelectorAll("[data-warp]")) {
    b.addEventListener("click", () => run("Moving time forward", async () => {
      await devRpc("evm_increaseTime", [ethers.toQuantity(Number(b.dataset.warp))]);
      await devRpc("evm_mine", []);
    }));
  }
  $("warpToRewards").addEventListener("click", () => run("Moving to the rewards start", async () => {
    const start = Number(await vault(VAULT_POOLS[0]).rewardsStartTime());
    if (start > Admin.chainTime) await warpTo(start + 60);
  }));
  $("warpToNextDay").addEventListener("click", () => run("Moving to the next UTC midnight", async () => {
    await warpTo((Math.floor(Admin.chainTime / 86400) + 1) * 86400 + 1);
  }));
  // Any ERC-20: find its balance slot by setting a test value and checking balanceOf, then put back what
  // was there if that slot was wrong.
  const giveAny = (toVault) => run("Giving test tokens", async () => {
    const token = parseAddress($("devToken").value.trim());
    const holder = toVault ? currentVault() : (App.user || (() => { throw new Error("Connect a wallet first"); })());
    const t = new ethers.Contract(token, ABI.erc20, Admin.read);
    const decimals = Number(await t.decimals());
    const amount = ethers.parseUnits($("devAmount").value.trim() || "0", decimals);
    const marker = 123456789012345n;
    for (let slot = 0; slot < 80; slot++) {
      const key = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [holder, slot]));
      const old = await devRpc("eth_getStorageAt", [token, key, "latest"]);
      await devRpc("anvil_setStorageAt", [token, key, ethers.toBeHex(marker, 32)]);
      if ((await t.balanceOf(holder)) === marker) {
        await devRpc("anvil_setStorageAt", [token, key, ethers.toBeHex(amount, 32)]);
        return;
      }
      await devRpc("anvil_setStorageAt", [token, key, old]);
    }
    throw new Error("Could not find this token's balance storage");
  });
  $("devGiveMe").addEventListener("click", () => giveAny(false));
  $("devGiveVault").addEventListener("click", () => giveAny(true));
  $("faucetBtn").addEventListener("click", () => run("Sending test tokens", async () => {
    if (!App.user) throw new Error("Connect a wallet first");
    const me = App.user;
    await devRpc("anvil_setBalance", [me, ethers.toQuantity(ethers.parseEther("100"))]);
    const s = CONFIG.dev.slots;
    await setTokenBalance(CONFIG.xbtc, s.xbtc, me, 1000n * 10n ** 8n);
    await setTokenBalance(CONFIG.usdc, s.usdc, me, 100000n * 10n ** 6n);
    await setTokenBalance(CONFIG.weth, s.weth, me, 100n * 10n ** 18n);
    // B0x comes from the deployer, which holds the initial mint.
    await devRpc("anvil_impersonateAccount", [CONFIG.dev.deployer]);
    const data = new ethers.Interface(ABI.erc20.concat(["function transfer(address,uint256) returns (bool)"])).encodeFunctionData("transfer", [me, ethers.parseEther("100000")]);
    const hash = await devRpc("eth_sendTransaction", [{ from: CONFIG.dev.deployer, to: CONFIG.b0x, data }]);
    await Admin.read.waitForTransaction(hash);
    await devRpc("anvil_stopImpersonatingAccount", [CONFIG.dev.deployer]);
  }));
}

/* ---------- start ---------- */

App.onConnect = async () => {
  Admin.rightChain = true;
  await loadRoles();
  await refreshCurrent(false);
};

(async function main() {
  buildLabels();
  Admin.read = new ethers.JsonRpcProvider(CONFIG.rpc, Number(CONFIG.chainId), { staticNetwork: true });
  if (!App.provider) App.provider = Admin.read; // reads in app.js helpers work before a wallet connects
  $("readSource").textContent = (CONFIG.dev ? "Local test chain, " : "") + CONFIG.rpc + " (chain " + CONFIG.chainId + ")";
  setupDevTools();
  const wanted = location.hash.slice(1);
  if (CONTRACTS.some((c) => c.key === wanted)) Admin.current = wanted;
  renderTabs();
  await refreshCurrent();
})().catch((e) => alert("Could not start: " + errorText(e)));
