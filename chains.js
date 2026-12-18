// Which chain the page is about. Loaded after config.js, chainlist.js and shops.js: ?chain=ID in the address picks one, and
// then everything on the page (reading, wallet, explorer links) is about that chain. HOME keeps the site's own settings.
"use strict";
const HOME = { ...CONFIG };
const CHAINS = new Map(CONFIG.testChains ? Object.entries(CONFIG.testChains).map(([id, c]) => [Number(id), c]) : Number(CONFIG.chainId) === 1 ? MAIN_CHAINS : KNOWN_TEST_CHAINS); // id: name, RPC, currency, explorer
const CUSTOM_KEY = "b0x.chains." + HOME.chainId; // chains this visitor added. Only ever from their own typing, never from a link.
try { for (const [id, c] of JSON.parse(localStorage.getItem(CUSTOM_KEY) || "[]")) if (!CHAINS.has(id)) CHAINS.set(id, c); } catch {}
const PICKED = Number(new URLSearchParams(location.search).get("chain"));
const PUBLIC_DEPLOYER = "0x4e59b44847b379578588920cA78FbF26c0B4956C";

/** The official address shop of any chain, deployed or not. Each chain's is different, on purpose: see AddressShop.sol. */
const shopSalt = (id) => SHOPS.salts[id] || ethers.ZeroHash;
const shopCode = (id) => SHOPS.code + ethers.AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [SHOPS.launcher, id]).slice(2);
const shopOn = (id) => (SHOPS.code ? ethers.getCreate2Address(PUBLIC_DEPLOYER, shopSalt(id), ethers.keccak256(shopCode(id))) : "");
/** The order contract on a chain, or "" if orders are not open there */
const ordersOn = (id) => (Number(id) === Number(HOME.chainId) ? HOME.orders : HOME.chains?.[id]?.orders) || "";

if (PICKED && CHAINS.has(PICKED) && PICKED !== Number(HOME.chainId)) {
  CONFIG.chainId = PICKED; CONFIG.rpc = CHAINS.get(PICKED)[1]; CONFIG.orders = ordersOn(PICKED); CONFIG.mining = "";
}
CONFIG.shop = shopOn(CONFIG.chainId);
const CHAIN_NAME = CHAINS.get(Number(CONFIG.chainId))?.[0] || "this chain", CURRENCY = CHAINS.get(Number(CONFIG.chainId))?.[2] || "ETH";

/** Turns a <select> into a chain picker, with a search box when the list is long. Opens the page again for another chain. */
function chainPicker(select, ids, canAdd) {
  const go = (id) => { const u = new URL(location.href); u.searchParams.set("chain", id); location.href = u; };
  const fill = (want) => {
    select.textContent = "";
    const rows = ids.filter((id) => id === Number(CONFIG.chainId) || (CHAINS.get(id)[0] + " " + id).toLowerCase().includes(want));
    for (const id of rows) { const o = document.createElement("option"); o.value = id; o.textContent = `${CHAINS.get(id)[0]} (${id})`; o.selected = id === Number(CONFIG.chainId); select.append(o); }
    if (canAdd) { const o = document.createElement("option"); o.value = "add"; o.textContent = "Add another chain..."; select.append(o); }
  };
  fill("");
  if (ids.length > 12) {
    const find = document.createElement("input"); find.type = "text"; find.placeholder = `Search ${ids.length} chains by name or id`; find.autocomplete = "off"; find.id = "chainSearch";
    find.addEventListener("input", () => { const t = find.value.trim().toLowerCase(); fill(t); select.size = t ? Math.min(8, Math.max(2, select.options.length)) : 1; });
    select.before(find);
  }
  select.addEventListener("change", () => (select.value === "add" ? addChain().then((id) => id && go(id), (e) => alert(errorText(e))).finally(() => fill("")) : go(select.value)));
}

/** Adds a chain that is not in our list, by its RPC address */
async function addChain() {
  const url = prompt("RPC address of the chain, starting with https://"); if (!url) return null;
  if (!/^https:\/\/|^http:\/\/(127\.0\.0\.1|localhost)/.test(url.trim())) throw new Error("It has to start with https://");
  const id = Number((await new ethers.JsonRpcProvider(url.trim()).getNetwork()).chainId);
  if (!CHAINS.has(id)) {
    const name = (prompt(`Connected to chain ${id}. What is it called?`) || "Chain " + id).slice(0, 40), symbol = (prompt("What is its currency called?", "ETH") || "ETH").slice(0, 10);
    let own = []; try { own = JSON.parse(localStorage.getItem(CUSTOM_KEY) || "[]"); } catch {}
    localStorage.setItem(CUSTOM_KEY, JSON.stringify([...own, [id, [name, url.trim(), symbol, ""]]]));
  }
  return id;
}

/** Asks the wallet to move to this page's chain, adding it first if the wallet does not know it */
async function switchChain() {
  const chainId = "0x" + Number(CONFIG.chainId).toString(16), c = CHAINS.get(Number(CONFIG.chainId));
  try { sessionStorage.setItem("b0x.reconnect", "1"); } catch {}
  try { await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] }); }
  catch (e) {
    if ((e.code ?? e.data?.originalError?.code) !== 4902 || !c) throw e;
    await window.ethereum.request({ method: "wallet_addEthereumChain", params: [{ chainId, chainName: c[0], rpcUrls: [c[1]], nativeCurrency: { name: c[2], symbol: c[2], decimals: 18 }, blockExplorerUrls: c[3] ? [c[3]] : [] }] });
  }
}

/** Before sending anything: the wallet must be on this page's chain, or the transaction would go to another chain */
async function walletOnChain() {
  const on = async () => Number((await App.provider.getNetwork()).chainId);
  if ((await on()) === Number(CONFIG.chainId)) return;
  try { await switchChain(); } catch {}
  App.provider = new ethers.BrowserProvider(window.ethereum); App.signer = await App.provider.getSigner();
  const now = await on();
  if (now !== Number(CONFIG.chainId)) throw new Error(`Your wallet is on ${CHAINS.get(now)?.[0] || "chain " + now}. Switch it to ${CHAIN_NAME} and try again.`);
}

/* ---------- putting our contracts on a chain that does not have them yet ---------- */

// The public deployer is everybody's, not ours. On a new chain it comes from one ready-made transaction that works only
// there and whose sender has no known key: it has to be given 0.01 of the chain's currency first. Some chains refuse it.
const DEPLOYER_TX = "0xf8a58085174876e800830186a08080b853604580600e600039806000f350fe7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf31ba02222222222222222222222222222222222222222222222222222222222222222a02222222222222222222222222222222222222222222222222222222222222222";
const DEPLOYER_SENDER = ethers.Transaction.from(DEPLOYER_TX).from, DEPLOYER_COST = 10n ** 16n; // its gas limit times its gas price

/** The next thing missing on this chain before the launcher (and the shop, if wanted) can be used: { why, label, run }, or null */
async function missingPart(withShop) {
  const has = async (a) => (await reader.getCode(a)) !== "0x";
  if (withShop && (await has(CONFIG.shop))) return null;
  const place = (what, address, salt, code) => ({
    label: `Launch ${what} on ${CHAIN_NAME}`,
    run: async (status) => {
      const tx = { to: PUBLIC_DEPLOYER, data: salt + code.slice(2) };
      if (!(await has(address))) {
        if (!same(await reader.call(tx), address)) throw new Error(`It would not get its official address on ${CHAIN_NAME}.`);
        await walletOnChain();
        await sendTx(status, "Launch " + what, App.signer.sendTransaction(tx));
      }
    },
  });
  if (!(await has(CONFIG.addressLauncher))) {
    if (!(await has(PUBLIC_DEPLOYER))) return {
      why: `${CHAIN_NAME} does not have the public deployer yet, a small contract that many projects share. Installing it costs 0.01 ${CURRENCY} plus gas, once. Some chains do not allow it. This page checks that before you pay.`,
      label: "Install the public deployer",
      run: async (status) => {
        await walletOnChain();
        const sender = await reader.getBalance(DEPLOYER_SENDER), submit = () => reader.send("eth_sendRawTransaction", [DEPLOYER_TX]);
        if (sender < DEPLOYER_COST) {
          try { await submit(); } // not paid for yet, so the chain refuses either way. What matters is why.
          catch (e) { if (!/insufficient|funds|balance/i.test(JSON.stringify(e.error || e.info || "") + errorText(e))) throw new Error(`${CHAIN_NAME} does not allow the public deployer, so our contracts cannot go there. You have not paid anything.`); }
          await sendTx(status, "Pay for the public deployer", App.signer.sendTransaction({ to: DEPLOYER_SENDER, value: DEPLOYER_COST - sender }));
        }
        setStatus(status, "info", "Installing the public deployer...");
        await submit().catch(() => {}); // it may be there already
        for (let i = 0; i < 40 && !(await has(PUBLIC_DEPLOYER)); i++) await new Promise((r) => setTimeout(r, 1500));
        if (!(await has(PUBLIC_DEPLOYER))) throw new Error("The public deployer did not appear. Try again in a minute: what you paid is kept for it.");
      },
    };
    return { why: `Our launcher is not on ${CHAIN_NAME} yet. Anyone can put it there, once. It has no owner, and gets the same address as everywhere else.`, ...place("the launcher", CONFIG.addressLauncher, ANYCHAIN.launcher.salt, ANYCHAIN.launcher.code) };
  }
  if (!withShop) return null;
  return { why: `There is no address shop on ${CHAIN_NAME} yet. Anyone can launch it, once, at its official address ${CONFIG.shop}. You pay the gas. It has no owner and no fee, so launching it gives you no special rights.`, ...place("the shop", CONFIG.shop, shopSalt(CONFIG.chainId), shopCode(CONFIG.chainId)) };
}
