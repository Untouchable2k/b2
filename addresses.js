// Shared by the Orders page and its page for other chains: showing mined addresses, reading contract code, and choosing what to launch.
"use strict";
const GHS = 1.5, GPU_NAME = "one RTX 5070"; // what the time estimates assume
const DAY = 86400;
// No short-term cache: a read made just before a transaction must not be reused just after it
const reader = new ethers.JsonRpcProvider(CONFIG.rpc, Number(CONFIG.chainId), { staticNetwork: true, cacheTimeout: -1 });
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
function link(path, text) {
  if (!EXPLORER) return el("span", "addr", text);
  const a = el("a", "addr", text); a.href = EXPLORER + path; a.target = "_blank"; a.rel = "noopener"; a.style.color = "inherit"; return a;
}
const short = (a) => a.slice(0, 8) + "..." + a.slice(-6);
const eth = (wei) => ethers.formatEther(wei).replace(/\.0$/, "") + " " + CURRENCY;
function plural(n, unit) { return n + " " + unit + (n === 1 ? "" : "s"); }
function span(seconds) {
  for (const [unit, size] of [["year", 31557600], ["day", DAY], ["hour", 3600], ["minute", 60]]) {
    if (seconds >= size) { const n = seconds / size; return plural(n < 10 ? Number(n.toFixed(1)) : Math.round(n), unit); }
  }
  return seconds < 1 ? "under a second" : plural(Math.round(seconds), "second");
}
const bitsOf = (mask) => mask.toString(2).split("1").length - 1;
const aboutSpan = (s) => (s < 1 ? "" : "about ") + span(s);
const secondsFor = (bits) => 2 ** bits / (GHS * 1e9);

/** The 40 digits of a mask and pattern as text, with the free ones as dots and the fixed ones highlighted */
function patternNode(mask, pattern) {
  const m = mask.toString(16).padStart(40, "0"), p = pattern.toString(16).padStart(40, "0");
  const out = el("span", "", "0x");
  for (let i = 0; i < 40; i++) {
    const fixed = m[i] === "f", part = m[i] !== "0" && !fixed;
    out.append(fixed ? el("b", "fixed", p[i]) : part ? el("b", "fixed", "?") : "·");
  }
  return out;
}

/** What can be read from Solidity creation code, or null if it has no compiler stamp.
 *  Version: from the stamp Solidity puts in every contract. Arguments: a constructor that takes any starts by pushing the
 *  code's own length and subtracting it from the total size, so that number is exactly where the arguments begin. */
function inspectCode(code) {
  const hex = code.slice(2).toLowerCase(), size = hex.length / 2; let length = size, takesArgs = false;
  for (const m of hex.slice(0, 240).matchAll(/(?=(61[0-9a-f]{4}|62[0-9a-f]{6})(?:..){0,4}?38(?:..){0,3}?03)/g)) {
    const n = parseInt(m[1].slice(2), 16);
    if (m.index % 2 === 0 && n > 64 && n <= size && (size - n) % 32 === 0) { length = n; takesArgs = true; break; }
  }
  let version = null;
  for (const m of hex.slice(0, length * 2).matchAll(/64736f6c6343([0-9a-f]{6})([0-9a-f]{4})/g)) {
    const start = m.index + 18 - parseInt(m[2], 16) * 2;
    if (m.index % 2 === 0 && start >= 0 && /^a[1-4]/.test(hex.slice(start, start + 2))) version = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).join(".");
  }
  return version && { version, full: SOLC_VERSIONS[version] || "v" + version, takesArgs, args: hex.slice(length * 2) };
}

/** A best guess at what encoded arguments say. The types are not in the code, so this can only show what they look like. */
function guessArgs(args) {
  const words = args.match(/.{64}/g) || [], out = []; let heads = words.length;
  for (let i = 0; i < Math.min(words.length, heads); i++) {
    const v = BigInt("0x" + words[i]), at = Number(v / 32n);
    if (v % 32n === 0n && v > 0n && at > i && at < words.length) { // points at something longer further on, such as text
      const size = BigInt("0x" + words[at]);
      if (size <= BigInt((words.length - at - 1) * 32)) {
        heads = Math.min(heads, at);
        const bytes = words.slice(at + 1).join("").slice(0, Number(size) * 2);
        let text = null; try { text = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes.match(/../g) || [], (b) => parseInt(b, 16))); } catch {}
        out.push(text !== null && !/[\x00-\x08\x0e-\x1f]/.test(text) ? `text "${text.slice(0, 80)}"` : plural(Number(size), "byte") + " of data or a list"); continue;
      }
    }
    if (v >> 160n === 0n && v >> 88n > 0n) { const a = ethers.getAddress("0x" + words[i].slice(24)); out.push("address " + a + (App.user && same(a, App.user) ? " (your wallet)" : "")); }
    else out.push(v < 10n ** 15n ? "number " + v : v >> 200n ? "0x" + words[i] : `number ${v} (${ethers.formatEther(v)} with 18 decimals)`);
  }
  return out;
}

/** True if this looks like the code of a deployed contract. Solidity's creation code has the contract's own code inside it. */
const looksDeployed = (code) => !!inspectCode(code) && !/fe60[0-9a-f]{2}(80){0,3}60405[0-9a-f]/.test(code);

/** Fills `box` with what can be read from creation code, and what looks wrong with it */
function showCodeInfo(box, code) {
  clearStatus(box);
  const found = inspectCode(code);
  if (!found) return setStatus(box, "info", "Could not read a compiler version or constructor arguments from this code. That is fine if it was not built with Solidity, or if its metadata was switched off.");
  if (looksDeployed(code)) return setStatus(box, "error", `Solidity ${found.version}. This looks like the code of a contract that is already deployed, not its creation code. Its constructor would not run, so it cannot have constructor arguments. Paste the creation code (your compiler calls it bytecode, not deployedBytecode).`);
  setStatus(box, "info", "Solidity " + found.version + ".");
  if (found.takesArgs && !found.args) return setStatus(box, "warn", `Solidity ${found.version}. This contract's constructor needs arguments, and there are none on the end of the code. Add them, encoded, before you go on.`);
  if (!found.args) { box.append(el("br"), "Its constructor takes no arguments."); return; }
  box.append(el("br"), `Constructor arguments found (${found.args.length / 2} bytes). In plain words they look like:`);
  const list = el("ul"); list.style.margin = "6px 0 0"; list.style.paddingLeft = "18px";
  for (const t of guessArgs(found.args)) list.append(el("li", "", t));
  box.append(list);
  const raw = el("div", "preview", found.args); raw.id = "codeArgs"; raw.style.margin = "6px 0"; raw.style.maxHeight = "96px"; raw.style.overflowY = "auto";
  const copy = el("button", "secondary small", "Copy for Etherscan");
  copy.addEventListener("click", async () => { try { await navigator.clipboard.writeText(found.args); copy.textContent = "Copied"; } catch { getSelection().selectAllChildren(raw); } });
  const how = el("div", "", "Etherscan wants this encoded version, not the words, and without 0x in front:"); how.style.marginTop = "8px";
  box.append(how, raw, copy);
}

/** Pasted creation code, cleaned up, or what is wrong with it */
function cleanCode(text, limit) {
  let code = text.replace(/\s+/g, "");
  if (code && !code.startsWith("0x")) code = "0x" + code;
  if (code.includes("__$")) return { error: "This code has an unlinked library. Link it first." };
  if (!ethers.isHexString(code) || code.length % 2 || code.length < 10) return { error: "Paste the contract's creation code as hex." };
  if ((code.length - 2) / 2 > limit) return { error: `This code is over the ${limit.toLocaleString("en-US")} byte limit${limit < 49152 ? " here. Launch it normally first, then use a fixed proxy to it" : ""}.` };
  return { code: code.toLowerCase(), label: "Your own contract" };
}

/** The creation code of a simple token with these details */
function tokenCode({ name, symbol, supply, owner }) {
  name = name.trim(); symbol = symbol.trim(); owner = owner.trim();
  const amount = parseAmount(supply.replace(/,/g, ""), 18);
  if (!name || !symbol) return { error: "Enter the token's name and symbol." };
  if (amount <= 0n) return { error: "Enter the total supply." };
  if (!ethers.isAddress(owner) || BigInt(owner) === 0n) return { error: "Enter the owner's address." };
  const args = ethers.AbiCoder.defaultAbiCoder().encode(["string", "string", "address", "uint256"], [name, symbol, owner, amount]);
  return { code: SIMPLE_TOKEN_CODE + args.slice(2), label: `${name} (${symbol})` };
}

/* ---------- choosing what to launch at an address that can hold any contract ---------- */

const ANY_CODE_LIMIT = 24576;
const LAUNCH_KINDS = {
  fixed: ["Fixed proxy to a contract you already deployed", "A tiny contract that passes every call on to yours, for good. Works with a contract of any size."],
  upgradeable: ["Upgradeable proxy to a contract you already deployed", "The same, but its owner can replace the contract behind it at any time. People who use it have to trust that owner."],
  code: ["Real code, no proxy", "Your whole contract sits at the address. Its constructor runs normally, with its arguments."],
  token: ["A simple token", "A plain token with 18 decimals, as real code. The supply is fixed: nobody can ever create more."],
};

// Tested on Sepolia 2026-12-17: contracts launched by the loader cannot be verified directly, but show as a Similar Match
const COPY_HELP = "After it launches, this page helps publish its source code: keep your Standard-JSON input file (your compiler or tool writes it when it builds). Sourcify checks this contract directly. Etherscan needs one normal copy of it verified, which the page can launch for you.";

/** A form for choosing a contract. `read()` gives { code, label, value } after checking it, or throws what is wrong. */
function launchForm() {
  const box = el("div", "launch-form"), inputs = {}, parts = {};
  const field = (into, key, label, placeholder, value = "") => {
    const l = el("label", "", label), i = el("input"); i.type = "text"; i.autocomplete = "off"; i.spellcheck = false; i.placeholder = placeholder; i.value = value; i.dataset.field = key;
    l.append(i); into.append(l); inputs[key] = i; return i;
  };
  const warn = (into, ...text) => { const w = el("div", "status warn show"); w.style.margin = "0 0 10px"; w.append(...text); into.append(w); return w; };
  const pick = el("select"); pick.dataset.field = "kind";
  for (const [key, [name]] of Object.entries(LAUNCH_KINDS)) { const o = el("option", "", name); o.value = key; pick.append(o); }
  const pickLabel = el("label", "", "What will you launch here?"); pickLabel.append(pick);
  const about = el("div", "small-note"); about.style.margin = "0 0 12px"; box.append(pickLabel, about);
  for (const key of Object.keys(LAUNCH_KINDS)) { parts[key] = el("div"); box.append(parts[key]); }

  for (const key of ["fixed", "upgradeable"]) {
    const at = parts[key];
    field(at, key + "To", "Your deployed contract", "0x...");
    if (key === "upgradeable") field(at, "admin", "Owner, who can replace the contract", "0x...", App.user || "");
    field(at, key + "Setup", "Setup call, encoded (optional)", "0x...");
    warn(at, "A proxy cannot use the constructor arguments of the contract behind it. Anything its constructor stored, such as an owner, is ", el("b", "", "not"), " there. Set it up with a function like initialize(...) and put that call above. It runs in the same transaction. If you leave it out, anyone could call it before you.");
  }
  const area = el("textarea"), info = el("div", "status"), codeLabel = el("label", "", "Creation code, with its constructor arguments on the end");
  area.placeholder = "0x6080..."; area.spellcheck = false; area.dataset.field = "code"; info.style.margin = "0 0 10px"; codeLabel.append(area);
  area.addEventListener("input", () => {
    clearStatus(info); if (!area.value.trim()) return;
    const c = cleanCode(area.value, ANY_CODE_LIMIT); if (c.error) setStatus(info, "error", c.error); else showCodeInfo(info, c.code);
  });
  parts.code.append(codeLabel, info);
  warn(parts.code, "Constructor arguments must be encoded and on the end of the code. They cannot be added or changed after launching.");
  warn(parts.code, "Your contract is created by a helper contract, not your wallet. If it gives its supply or ownership to ", el("b", "", "msg.sender"), ", they are lost for good. Pass your wallet as a constructor argument instead.");
  parts.code.append(el("div", "small-note", COPY_HELP));
  field(parts.token, "name", "Token name", ""); field(parts.token, "symbol", "Symbol", ""); field(parts.token, "supply", "Total supply", "1000000"); field(parts.token, "owner", "Owner, who receives the whole supply", "0x...", App.user || "");
  const ethPart = el("div"); box.append(ethPart); field(ethPart, "value", CURRENCY + " to send along (optional)", "0");

  const show = () => { for (const [k, d] of Object.entries(parts)) d.classList.toggle("hidden", k !== pick.value); about.textContent = LAUNCH_KINDS[pick.value][1]; ethPart.classList.toggle("hidden", pick.value === "token"); };
  pick.addEventListener("change", show); show();

  const read = async () => {
    const kind = pick.value, v = (k) => inputs[k].value.trim(), coder = ethers.AbiCoder.defaultAbiCoder();
    let out;
    if (kind === "token") out = tokenCode({ name: v("name"), symbol: v("symbol"), supply: v("supply"), owner: v("owner") });
    else if (kind === "code") {
      out = cleanCode(area.value, ANY_CODE_LIMIT);
      if (!out.error && looksDeployed(out.code) && !confirm("This looks like the code of a contract that is already deployed. Its constructor would not run, so it cannot have constructor arguments. Use it anyway?")) return null;
      if (!out.error && inspectCode(out.code)?.takesArgs && !inspectCode(out.code).args) out = { error: "This contract's constructor needs arguments. Add them, encoded, on the end of the code." };
    } else {
      const to = v(kind + "To"), setup = v(kind + "Setup") || "0x";
      if (!ethers.isAddress(to)) throw new Error("Enter the address of your deployed contract.");
      if (!ethers.isHexString(setup) || setup.length % 2 || (setup.length > 2 && setup.length < 10)) throw new Error("The setup call must be encoded as hex, starting with 0x.");
      if (await reader.getCode(to) === "0x") throw new Error("There is no contract at that address on this network.");
      if (kind === "fixed") out = { code: FIXED_PROXY_CODE + coder.encode(["address", "bytes"], [to, setup]).slice(2), label: "Fixed proxy to " + short(to) };
      else {
        if (!ethers.isAddress(v("admin")) || BigInt(v("admin")) === 0n) throw new Error("Enter who will own the upgradeable proxy.");
        out = { code: UPGRADEABLE_PROXY_CODE + coder.encode(["address", "address", "bytes"], [to, v("admin"), setup]).slice(2), label: "Upgradeable proxy to " + short(to) };
      }
      if (setup === "0x" && !confirm("You left out the setup call. If your contract has one, anyone could make it before you and take control. Launch without it?")) return null;
    }
    if (out.error) throw new Error(out.error);
    const text = kind === "token" ? "" : v("value"), value = parseAmount(text, 18);
    if (text && value === 0n && Number(text) !== 0) throw new Error(`Enter a valid amount of ${CURRENCY}.`);
    return { ...out, value };
  };
  return { box, read };
}

/* ---------- what both pages need to launch ---------- */

const LAUNCHER_ABI = [
  "function launch(bytes32,bytes32,bytes) payable returns (address)", "function launchAny(bytes32,bytes32,bytes) payable returns (address)", "function LOADER_HASH() view returns (bytes32)",
  "function released(address) view returns (bool)", "function releaseBySig(address,address,bytes32,uint96,bytes32,bytes) returns (address)",
];
const ORDER_TUPLE = "tuple(address customer, uint96 payment, bytes32 initCodeHash, uint64 refundableAt, uint32 notice, uint160 mask, uint160 pattern)";
const FILL_TUPLE = "tuple(address mined, uint96 payment, bytes32 challenge, bytes32 salt, bytes signature)";

/* An order for finished code only fits that exact code, so the code is kept in this browser and offered as a file. */
const codeKey = (hash) => "b0x.order." + HOME.chainId + "." + hash.toLowerCase();
function saveCode(hash, code, label) { try { localStorage.setItem(codeKey(hash), JSON.stringify({ code, label })); return true; } catch { return false; } }
function savedCode(hash) { try { const s = JSON.parse(localStorage.getItem(codeKey(hash))); return s && same(ethers.keccak256(s.code), hash) ? s : null; } catch { return null; } }

/** Asks for an order file. Gives { code, label }, or null if nothing was picked. */
function pickOrderFile() {
  return new Promise((done, stop) => {
    const pick = el("input"); pick.type = "file"; pick.accept = ".json,.txt";
    pick.addEventListener("cancel", () => done(null));
    pick.addEventListener("change", async () => {
      try {
        const t = (await pick.files[0].text()).trim(); let code = t, label = "Your own contract";
        if (t.startsWith("{")) { const j = JSON.parse(t); code = j.code; label = j.label || label; }
        if (!ethers.isHexString(code)) throw new Error("That file has no contract code in it.");
        done({ code, label });
      } catch (e) { stop(e); }
    });
    pick.click();
  });
}

/** What was launched at an address for "any contract", remembered in this browser to help verify it later */
const anyKey = (mined) => "b0x.any." + CONFIG.chainId + "." + mined.toLowerCase();
function savedAny(mined) { try { return JSON.parse(localStorage.getItem(anyKey(mined))); } catch { return null; } }

/** Launches code at an ordered address on this page's chain. `any`: the order left the contract open. */
async function launchAt(status, { challenge, salt, mined }, { code, label, value = 0n }, any) {
  const launcher = new ethers.Contract(CONFIG.addressLauncher, LAUNCHER_ABI, App.signer), method = any ? launcher.launchAny : launcher.launch;
  setStatus(status, "info", "Checking that your contract can launch...");
  let at; try { at = await method.staticCall(challenge, salt, code, { value }); } catch (e) { throw new Error("This contract would fail to launch, so nothing was sent: " + errorText(e)); }
  if (!same(at, mined)) throw new Error("This would not land at the ordered address.");
  await sendTx(status, "Launch", method(challenge, salt, code, { value }));
  if (any) try { localStorage.setItem(anyKey(mined), JSON.stringify({ code, label })); } catch {}
  rememberLaunch(mined, code, label, any);
}
