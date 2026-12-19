// Publishing a launched contract's source code, from the page, on any chain.
//
// Sourcify (free, no account, 290 chains) checks the code at the address against the source: it works for every way this
// site launches, including the loader, and Blockscout, Routescan and other explorers show what it verified.
// Etherscan needs the person's own free key (one key covers all of Etherscan's chains). It can check a contract only
// from the transaction that created it, which the loader hides: for those it shows the source once one normal copy of the
// same contract is verified on that chain (a Similar Match), and this page can launch and verify that copy.

const SOURCIFY = "https://sourcify.dev/server", ETHERSCAN_API = "https://api.etherscan.io/v2/api";
const TEMPLATES = () => [
  { name: "Simple token", code: SIMPLE_TOKEN_CODE, source: SIMPLE_TOKEN_SOURCE, id: "templates/SimpleToken.sol:SimpleToken" },
  { name: "Upgradeable proxy", code: UPGRADEABLE_PROXY_CODE, source: UPGRADEABLE_PROXY_SOURCE, id: "templates/UpgradeableProxy.sol:UpgradeableProxy" },
  { name: "Fixed proxy", code: FIXED_PROXY_CODE, source: FIXED_PROXY_SOURCE, id: "templates/FixedProxy.sol:FixedProxy" },
];
const TEMPLATE_COMPILER = "v0.8.28+commit.7893614a";
const MINIMAL_PROXY = /^0x363d3d373d3d3d363d73([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3$/i;

/* What was launched where, kept in this browser: the code (with its constructor arguments) and whether the loader placed it */
const launchKey = (address) => "b0x.launch." + CONFIG.chainId + "." + address.toLowerCase();
function rememberLaunch(address, code, label, any) { try { localStorage.setItem(launchKey(address), JSON.stringify({ code, label, any: !!any })); } catch {} }
function launchRecord(address) {
  try { const r = JSON.parse(localStorage.getItem(launchKey(address))); if (r) return r; } catch {}
  const old = typeof savedAny === "function" && savedAny(address); return old ? { ...old, any: true } : null;
}
const templateOf = (code) => code && TEMPLATES().find((t) => code.toLowerCase().startsWith(t.code.toLowerCase()));

const getJson = async (url, init) => { const r = await fetch(url, init); const j = await r.json().catch(() => ({})); return { ok: r.ok, status: r.status, j }; };
let sourcifyChains, etherscanChains;
async function sourcifyHas(chainId) {
  sourcifyChains ??= getJson(SOURCIFY + "/chains").then(({ j }) => new Set((Array.isArray(j) ? j : []).filter((c) => c.supported).map((c) => Number(c.chainId)))).catch(() => new Set());
  return (await sourcifyChains).has(Number(chainId));
}
async function etherscanHas(chainId) {
  etherscanChains ??= getJson("https://api.etherscan.io/v2/chainlist").then(({ j }) => new Map((j.result || []).map((c) => [Number(c.chainid), { url: c.blockexplorer.replace(/\/$/, ""), paid: /paid/i.test(c.comment || "") }]))).catch(() => new Map());
  return (await etherscanChains).get(Number(chainId));
}

/** Sourcify: { match } if already verified there */
async function sourcifyStatus(address) {
  const { j } = await getJson(`${SOURCIFY}/v2/contract/${CONFIG.chainId}/${address}`);
  return j.match ? j : null;
}
/** Sends source to Sourcify and waits for its answer */
async function sourcifyVerify(address, stdJson, compiler, id, tx) {
  const body = { stdJsonInput: typeof stdJson === "string" ? JSON.parse(stdJson) : stdJson, compilerVersion: compiler.replace(/^v/, ""), contractIdentifier: id };
  if (tx) body.creationTransactionHash = tx;
  const sent = await getJson(`${SOURCIFY}/v2/verify/${CONFIG.chainId}/${address}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (sent.status === 409) return { match: "already" };
  if (!sent.j.verificationId) throw new Error(sent.j.message || "Sourcify did not take it (" + sent.status + ").");
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const { j } = await getJson(`${SOURCIFY}/v2/verify/${sent.j.verificationId}`);
    if (!j.isJobCompleted) continue;
    if (j.contract?.match) return j.contract;
    throw new Error(j.error?.message || "The source does not match the code at this address.");
  }
  throw new Error("Sourcify is still working on it. Look again in a few minutes.");
}

/** Etherscan: sends source, waits for the answer. Gives true, or the reason it failed. */
async function etherscanVerify(key, address, stdJson, compiler, id, args) {
  const url = `${ETHERSCAN_API}?chainid=${CONFIG.chainId}&apikey=${encodeURIComponent(key)}`;
  const body = new URLSearchParams({ module: "contract", action: "verifysourcecode", contractaddress: address, sourceCode: stdJson, codeformat: "solidity-standard-json-input", contractname: id, compilerversion: compiler, constructorArguements: args.replace(/^0x/, ""), licenseType: "3" });
  for (let tries = 0; ; tries++) { // a contract made a moment ago may not be indexed yet
    const sent = (await getJson(url, { method: "POST", body })).j;
    if (sent.status === "1") {
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 5000));
        const r = String((await getJson(`${url}&module=contract&action=checkverifystatus&guid=${sent.result}`)).j.result || "");
        if (/pending|queue/i.test(r)) continue;
        return /^pass|already verified/i.test(r) ? true : r;
      }
      return "Etherscan is still working on it. Look again in a few minutes.";
    }
    const why = String(sent.result || sent.message || "");
    if (/already verified/i.test(why)) return true;
    if (!/unable to locate|not found|does not exist/i.test(why) || tries >= 5) return why;
    await new Promise((r) => setTimeout(r, 10000));
  }
}

/** What to verify at an address: { source, compiler, id, args, code, any, label } from what this browser remembers or what the chain shows */
async function whatToVerify(address) {
  const rec = launchRecord(address), t = templateOf(rec?.code);
  if (t) return { ...rec, template: t, source: t.source, compiler: TEMPLATE_COMPILER, id: t.id, args: rec.code.slice(t.code.length) };
  if (rec) { const found = inspectCode(rec.code); return { ...rec, compiler: found?.full, args: found?.args || "" }; }
  // Not launched from this browser: if Sourcify knows it is this site's simple token, a copy with any details matches it
  const known = await getJson(`${SOURCIFY}/v2/contract/${CONFIG.chainId}/${address}?fields=compilation.fullyQualifiedName`).catch(() => null);
  const simple = TEMPLATES()[0];
  if (known?.j?.compilation?.fullyQualifiedName === simple.id) return { template: simple, source: simple.source, compiler: TEMPLATE_COMPILER, id: simple.id, any: true, placeholder: true, args: "" };
  return null;
}

/** A section to publish the source of a contract launched at `address` on this page's chain */
function verifyBox(address) {
  const d = el("details", "verify-box"); d.append(el("summary", "", "Publish its source code"));
  const body = el("div", "small-note"), status = el("div", "status"); d.append(body, status);
  let drawn = false;
  d.addEventListener("toggle", () => { if (d.open && !drawn) { drawn = true; draw().catch((e) => setStatus(status, "error", errorText(e))); } });

  const line = (...parts) => { const p = el("p"); p.style.margin = "6px 0"; p.append(...parts); body.append(p); return p; };
  const out = (href, text) => { const a = el("a", "", text); a.href = href; a.target = "_blank"; a.rel = "noopener"; a.style.color = "inherit"; return a; };
  const button = (text, fn) => {
    const b = el("button", "secondary small", text);
    b.addEventListener("click", async () => { b.disabled = true; clearStatus(status); try { await fn(); } catch (e) { setStatus(status, "error", errorText(e)); } b.disabled = false; });
    return b;
  };

  async function draw() {
    body.textContent = ""; clearStatus(status);
    const live = await reader.getCode(address);
    if (live === "0x") return line("Nothing is launched at this address yet.");
    const proxy = live.match(MINIMAL_PROXY);
    if (proxy) {
      const impl = ethers.getAddress("0x" + proxy[1]);
      return line("This is a minimal proxy: explorers recognise it by themselves and show the code of the contract behind it, ", EXPLORER ? out(EXPLORER + "/address/" + impl + "#code", impl) : impl, ". Publish that contract's source if it is not shown yet.");
    }
    const what = await whatToVerify(address), sourcify = await sourcifyHas(CONFIG.chainId);
    const done = sourcify && (await sourcifyStatus(address));
    line(el("b", "", "1. Sourcify"), " (free, no account)");
    if (done) {
      line("Verified: its source code is public. ", out(`https://repo.sourcify.dev/${CONFIG.chainId}/${address}`, "See it on Sourcify"), ". Blockscout, Routescan and other explorers show it from there.");
    } else if (!sourcify) {
      line(`Sourcify does not cover ${CHAIN_NAME} yet. Use your explorer's own verify page below.`);
    } else {
      line(what?.template || !what ? "One click: the page sends the source code of the contract you launched." : "Choose your Standard-JSON input file: your compiler or tool writes it when it builds the contract (Foundry: forge verify-contract --show-standard-json-input; Hardhat: build-info).");
      body.append(button("Verify on Sourcify", async () => {
        setStatus(status, "info", "Sending the source code to Sourcify...");
        let r;
        if (what?.template) r = await sourcifyVerify(address, what.source, what.compiler, what.id);
        else if (!what) { // nothing remembered here: try this site's own contracts
          for (const t of TEMPLATES()) { try { r = await sourcifyVerify(address, t.source, TEMPLATE_COMPILER, t.id); break; } catch {} }
          if (!r) throw new Error("It is not one of this site's ready-made contracts. Open this page in the browser you launched from, or use your explorer's verify page with your own source code.");
        } else r = await ownSource(what);
        setStatus(status, "success", "Verified on Sourcify. Its source code is public."); await draw();
      }));
    }
    await etherscanPart(what);
  }

  async function ownSource(what) {
    if (!what.compiler) throw new Error("This page cannot read the compiler version from the code. Use your explorer's verify page.");
    const s = await pickStdJson(what.label); return sourcifyVerify(address, s.json, what.compiler, s.id);
  }

  async function etherscanPart(what) {
    const es = await etherscanHas(CONFIG.chainId), explorer = es?.url;
    line(el("b", "", "2. " + (explorer ? "Etherscan" : "Your chain's explorer")));
    if (!explorer) {
      line(`Etherscan does not run an explorer for ${CHAIN_NAME}. If its explorer is Blockscout, step 1 is enough. Otherwise verify on its own page, with the details below.`);
      if (what) manualPart(what, EXPLORER);
      return;
    }
    const keyInput = el("input"); keyInput.type = "password"; keyInput.placeholder = "Your Etherscan API key"; keyInput.autocomplete = "off"; keyInput.style.maxWidth = "320px";
    try { keyInput.value = localStorage.getItem("b0x.etherscanKey") || ""; } catch {}
    line("Etherscan needs your own free API key, from your account at etherscan.io (API Keys). One key works on all of Etherscan's chains. It is kept only in this browser and sent only to Etherscan.");
    line(keyInput);
    const key = () => { const k = keyInput.value.trim(); if (!k) throw new Error("Paste your Etherscan API key first."); try { localStorage.setItem("b0x.etherscanKey", k); } catch {} return k; };
    const page = out(explorer + "/address/" + address + "#code", "See it on Etherscan");
    if (es.paid) line(el("b", "", "Etherscan's free key does not cover " + CHAIN_NAME + ": it needs a paid plan."), " Step 1 already makes the source public. With a paid key, the buttons below work.");

    if (!what) return line("This browser did not launch it, so it does not have the code. Open this page where you launched it, or verify by hand on ", page, ".");
    if (!what.template && !what.compiler) return line("Use Etherscan's verify page with your own source code: ", page, ".");

    if (!what.any && what.code) {
      line("Your contract was launched with its exact code, so Etherscan can check it directly.");
      body.append(button("Verify on Etherscan", async () => {
        const source = what.template ? { json: what.source, id: what.id } : await pickStdJson(what.label);
        setStatus(status, "info", "Sending the source code to Etherscan. This can take a minute...");
        const r = await etherscanVerify(key(), address, source.json, what.compiler, source.id, what.args);
        if (r === true) return setStatus(status, "success", "Verified on Etherscan.");
        throw new Error("Etherscan said: " + r + " On some chains Etherscan cannot check contracts made by another contract. Then use the copy below: it works the same way.");
      }));
    }
    line(what.placeholder ? "This browser did not keep how it was launched, so Etherscan cannot check it directly. " : what.any ? "This contract was placed by the launcher's loader, which Etherscan cannot check directly. " : "If that does not work: ",
      `Etherscan shows the source of every contract whose code matches one it has verified (a Similar Match). This launches one normal copy from your wallet on ${CHAIN_NAME} and verifies it, which costs a little gas. Then Etherscan shows your contract's source within a few minutes. ${what.template ? `Once anyone has done this for the ${what.template.name.toLowerCase()} on ${CHAIN_NAME}, every later one shows by itself.` : ""}`);
    line("First look whether Etherscan already shows its source: ", out(explorer + "/address/" + address + "#code", "open it on Etherscan"), ". If it does, there is nothing to do.");
    body.append(button("Launch a copy and verify it", async () => {
      if (!App.signer) throw new Error(`Connect your wallet on ${CHAIN_NAME} first.`);
      const k = key(), source = what.template ? { json: what.source, id: what.id } : await pickStdJson(what.label);
      await walletOnChain();
      setStatus(status, "info", "Launching the copy: confirm in your wallet...");
      if (what.placeholder) { // any details give the same code apart from them, which is what Etherscan compares
        what.args = ethers.AbiCoder.defaultAbiCoder().encode(["string", "string", "address", "uint256"], ["Source copy", "COPY", App.user, 1n]).slice(2);
        what.code = what.template.code + what.args;
      }
      const tx = await App.signer.sendTransaction({ data: what.code });
      setStatus(status, "info", "Waiting for the copy to be confirmed...", tx.hash);
      const copy = (await (typeof reader !== "undefined" ? reader : App.provider).waitForTransaction(tx.hash)).contractAddress;
      setStatus(status, "info", "Sending the copy's source to Etherscan. This can take a minute...");
      const r = await etherscanVerify(k, copy, source.json, what.compiler, source.id, what.args);
      if (r !== true) throw new Error("The copy is at " + copy + ", but Etherscan said: " + r);
      setStatus(status, "success", "The copy is verified. Etherscan shows your contract's source within a few minutes (look for Similar Match).");
    }));
    line(page, ". To add a logo and links there later, use Verify Address Ownership on Etherscan, signing with the wallet you launched from.");
    manualPart(what, explorer);
  }

  /** Everything the explorer's verify form asks for, each ready to copy. Etherscan's website form is free on every chain. */
  function manualPart(what, base) {
    const box = el("details"); box.style.marginTop = "10px"; box.append(el("summary", "", "Verify by hand (free on every chain, even where the API needs a paid plan)"));
    const direct = !what.any && !what.placeholder;
    let target = direct ? address : null;
    const rows = el("div"), say = (...parts) => { const p = el("p"); p.style.margin = "6px 0"; p.append(...parts); rows.append(p); return p; };
    const field = (label, value, note = "") => {
      const r = el("div"); r.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0";
      const v = el("code", "", value.length > 90 ? value.slice(0, 44) + "…" + value.slice(-40) : value); v.style.wordBreak = "break-all";
      r.append(el("b", "", label + ":"), v, button("Copy", async () => { try { await navigator.clipboard.writeText(value); setStatus(status, "success", label + " copied."); } catch { setStatus(status, "info", value); } }));
      if (note) r.append(el("span", "", note)); rows.append(r);
    };
    const draw = () => {
      rows.textContent = "";
      if (!direct && !target) {
        say(what.any ? "The launcher's loader placed this contract, so the explorer cannot check it directly. " : "This browser did not keep how it was launched. ",
          "Launch one normal copy from your wallet (a little gas) and verify the copy with the details below. The explorer then shows your contract's source too, as a Similar Match.");
        rows.append(button("Launch a copy", async () => {
          if (!App.signer) throw new Error(`Connect your wallet on ${CHAIN_NAME} first.`);
          await walletOnChain();
          if (what.placeholder) { what.args = ethers.AbiCoder.defaultAbiCoder().encode(["string", "string", "address", "uint256"], ["Source copy", "COPY", App.user, 1n]).slice(2); what.code = what.template.code + what.args; }
          setStatus(status, "info", "Launching the copy: confirm in your wallet...");
          const tx = await App.signer.sendTransaction({ data: what.code });
          setStatus(status, "info", "Waiting for the copy to be confirmed...", tx.hash);
          target = (await (typeof reader !== "undefined" ? reader : App.provider).waitForTransaction(tx.hash)).contractAddress;
          setStatus(status, "success", "The copy is at " + target + ". Verify it with the details below."); draw();
        }));
        return;
      }
      if (base) say("Open ", out(base + "/verifyContract?a=" + target, "the explorer's verify page"), " and fill it in:");
      field("Contract address", ethers.getAddress(target), direct ? "" : "(the copy)");
      field("Compiler type", "Solidity (Standard-Json-Input)");
      field("Compiler version", what.compiler || "the version you built it with");
      if (what.template) {
        field("License", "MIT License (MIT)");
        const r = say("Standard-JSON input file: "); r.append(button("Download it", async () => { const a = el("a"); a.href = URL.createObjectURL(new Blob([what.source], { type: "application/json" })); a.download = what.id.split(":")[1] + "-standard-json.json"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }), " then upload it on the form.");
        field("Contract name, if asked", what.id);
      } else say("Standard-JSON input file: your own, from when you built the contract (Foundry: forge verify-contract --show-standard-json-input; Hardhat: the build-info file's \"input\" part).");
      if (what.args) {
        field("Constructor arguments (ABI-encoded)", what.args, "Paste these, not the plain words.");
        if (what.template?.id === TEMPLATES()[0].id) try {
          const [n, sym, owner, supply] = ethers.AbiCoder.defaultAbiCoder().decode(["string", "string", "address", "uint256"], "0x" + what.args);
          say(`They say: name "${n}", symbol "${sym}", owner ${owner}, supply ${ethers.formatUnits(supply, 18)}.`);
        } catch {}
      } else say("Constructor arguments: none" + (what.template ? "." : ", unless your contract takes some: then use the encoded ones you launched with."));
    };
    draw(); box.append(rows); body.append(box);
  }

  /** Asks for the person's Standard-JSON input file (or Hardhat build-info), then which contract in it */
  async function pickStdJson(label = "") {
    const file = await new Promise((ok) => { const i = el("input"); i.type = "file"; i.accept = ".json"; i.addEventListener("change", () => ok(i.files[0])); i.addEventListener("cancel", () => ok(null)); i.click(); });
    if (!file) throw new Error("No file chosen.");
    let j; try { j = JSON.parse(await file.text()); } catch { throw new Error("That file is not JSON."); }
    if (j.input?.sources) j = j.input;
    if (!j.sources) throw new Error("That is not a Standard-JSON input file.");
    const names = Object.entries(j.sources).flatMap(([path, s]) => [...String(s.content || "").matchAll(/^\s*(?:abstract\s+)?contract\s+(\w+)/gm)].map((m) => path + ":" + m[1]));
    const guess = names.find((n) => label.includes(n.split(":")[1])) || names[names.length - 1];
    const id = prompt("Which contract did you launch? (file path:ContractName)\n\n" + names.join("\n"), guess); if (!id) throw new Error("No contract chosen.");
    return { json: JSON.stringify(j), id };
  }

  return d;
}
