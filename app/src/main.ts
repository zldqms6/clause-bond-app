import "./style.css";
import {
  CONTRACT,
  EXPLORER,
  LIMITS,
  bondsFor,
  createBurner,
  exportPk,
  forgetBurner,
  fundAccount,
  getAccount,
  getBalance,
  getBond,
  getCount,
  onReadRetry,
  sendTx,
  type Arg,
  type Bond,
  type BondState,
  type Challenge,
  type TxOutcome,
} from "./chain";
import { esc, gen, kst, nowSec, parseGen, short } from "./format";
import { calendarUrl, latestCapture, nearestCapture, replayUrl, saveUrl, tsText, tsUnix, urlProblem, type Nearest } from "./wayback";

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) =>
  Array.from(root.querySelectorAll(sel)) as T[];

const PAGE = 12;
const DAY = 86_400;
const app = $("#app");
const view = () => $("#view");

/* =====================================================================
   Shell
   ===================================================================== */

app.innerHTML = `
  <header class="top">
    <div class="top-inner">
      <a class="brand" href="#/">
        <span class="logo" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="M8 7h16M8 13h16M8 19h9" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M20 18l3 3 5-6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
        <span class="brand-text"><b>ClauseBond</b><small>GEN behind one sentence of a docs page</small></span>
      </a>
      <nav class="tabs" aria-label="Screens">
        <a href="#/" data-tab="list">Bonds</a>
        <a href="#/new" data-tab="new">Bond a sentence</a>
        <a href="#/how" data-tab="how">How it works</a>
      </nav>
      <div class="top-right">
        <span class="net" title="GenLayer Studionet. Testnet, GEN here has no value."><i></i>Studionet</span>
        <button class="wallet-btn" id="wallet-btn" type="button"></button>
      </div>
    </div>
  </header>
  <div class="net-note wrap" id="net-note" hidden></div>
  <main id="view" class="wrap"></main>
  <footer class="foot wrap">
    <div>
      <b>Who decides.</b> Not the issuer and not the challenger. Each GenLayer validator fetches the Wayback Machine capture itself. Code settles whether the capture is the one asked for and whether the sentence is still there word for word; only when the words are gone does each validator ask its own model whether the promise is the same, changed or removed.
    </div>
    <div class="foot-meta">
      Contract <a href="${EXPLORER}/address/${CONTRACT}" target="_blank" rel="noopener"><code>${short(CONTRACT, 8)}</code></a>
      · GenLayer Studionet · testnet only, no real funds · pages from the <a href="https://web.archive.org" target="_blank" rel="noopener">Internet Archive</a>.
      A broken bond says a sentence changed, not that anyone did something wrong.
    </div>
  </footer>
  <aside class="dock" id="dock" hidden></aside>
  <dialog class="sheet" id="wallet-sheet"></dialog>
`;

onReadRetry((waitS) => {
  const n = $("#net-note");
  n.hidden = waitS === null;
  if (waitS !== null)
    n.textContent = `Studionet refused a read, most likely its limit of 30 contract reads per minute per IP. Retrying in ${waitS} s…`;
});

/* Bonds read by the list are reused by the detail page for a short while. */
const cache = new Map<number, { at: number; b: Bond }>();
async function loadBond(id: number, fresh = false): Promise<Bond> {
  const c = cache.get(id);
  if (!fresh && c && Date.now() - c.at < 60_000) return c.b;
  const b = await getBond(id);
  cache.set(id, { at: Date.now(), b });
  return b;
}

/* =====================================================================
   Wallet
   ===================================================================== */

let balance: bigint | null = null;

async function refreshBalance() {
  const acc = getAccount();
  if (!acc) balance = null;
  else {
    try {
      balance = await getBalance(acc.address);
    } catch {
      /* keep last */
    }
  }
  paintWalletBtn();
  if (($("#wallet-sheet") as HTMLDialogElement).open) paintWalletSheet();
}

function paintWalletBtn() {
  const acc = getAccount();
  const b = $("#wallet-btn");
  b.innerHTML = acc
    ? `<span class="dot"></span><span class="mono">${short(acc.address, 5)}</span><span class="bal">${balance === null ? "…" : gen(balance)} GEN</span>`
    : `Create wallet`;
  b.classList.toggle("empty", !acc);
}

function paintWalletSheet(msg = "") {
  const sheet = $("#wallet-sheet") as HTMLDialogElement;
  const acc = getAccount();
  sheet.innerHTML = `
    <form method="dialog" class="sheet-head"><h2>Testnet wallet</h2><button class="icon-btn" aria-label="Close">✕</button></form>
    <div class="callout warn">A <b>throwaway testnet key</b> made in this browser and kept in its localStorage. Don't send real assets to it. Studionet GEN has no value.</div>
    ${
      acc
        ? `<dl class="kv">
            <dt>Address</dt><dd><code class="mono break">${acc.address}</code></dd>
            <dt>Balance</dt><dd><b class="big">${balance === null ? "…" : gen(balance, 4)}</b> GEN</dd>
          </dl>
          <div class="row gap mt">
            <button class="btn primary" id="w-fund" type="button">Get 100 test GEN</button>
            <a class="btn ghost" href="${EXPLORER}/address/${acc.address}" target="_blank" rel="noopener">Explorer</a>
          </div>
          <details class="adv"><summary>Advanced</summary>
            <div class="row gap mt">
              <button class="btn ghost" id="w-export" type="button">Show private key</button>
              <button class="btn danger" id="w-forget" type="button">Delete wallet</button>
            </div><div id="w-pk"></div>
          </details>`
        : `<button class="btn primary mt" id="w-create" type="button">Create a testnet wallet</button>`
    }
    <div class="sheet-msg" id="w-msg">${msg}</div>`;
  $("#w-create", sheet)?.addEventListener("click", async () => {
    createBurner();
    paintWalletSheet(`<span class="muted">Wallet created. Funding it with 100 test GEN…</span>`);
    await doFund();
  });
  $("#w-fund", sheet)?.addEventListener("click", doFund);
  $("#w-export", sheet)?.addEventListener("click", () => {
    $("#w-pk", sheet).innerHTML = `<p class="small muted mt">Anyone with this key controls the wallet.</p><code class="mono break block">${esc(exportPk() ?? "")}</code>`;
  });
  $("#w-forget", sheet)?.addEventListener("click", () => {
    if (!confirm("Delete this wallet's key from the browser? Test GEN in it will be unreachable.")) return;
    forgetBurner();
    refreshBalance();
    paintWalletSheet();
  });
}

async function doFund() {
  const acc = getAccount();
  if (!acc) return;
  const m = () => $("#w-msg");
  if (m()) m().innerHTML = `<span class="muted">Calling sim_fundAccount…</span>`;
  try {
    await fundAccount(acc.address);
    await refreshBalance();
    if (m()) m().innerHTML = `<span class="ok-t">Funded with 100 test GEN.</span>`;
  } catch (e: any) {
    if (m()) m().innerHTML = `<span class="no-t">Faucet failed: ${esc(e?.message ?? e)}</span>`;
  }
}

function openWallet(msg = "") {
  paintWalletSheet(msg);
  ($("#wallet-sheet") as HTMLDialogElement).showModal();
}
$("#wallet-btn").addEventListener("click", () => openWallet());

/* =====================================================================
   Transactions: one at a time, shown in a dock
   ===================================================================== */

let busy = false;

async function runTx(label: string, fn: string, args: Arg[], value = 0n): Promise<TxOutcome | null> {
  if (busy) return null;
  if (!getAccount()) {
    openWallet(`<span class="no-t">Create and fund a wallet first.</span>`);
    return null;
  }
  busy = true;
  document.body.dataset.busy = "1";
  const dock = $("#dock");
  dock.hidden = false;
  const t0 = Date.now();
  const secs = () => Math.round((Date.now() - t0) / 1000);
  const link = (h: string) => `<a href="${EXPLORER}/tx/${h}" target="_blank" rel="noopener" class="mono">${short(h, 8)}</a>`;
  let hash = "";
  let phase = "Signing";
  const paint = () => {
    dock.innerHTML = `<div class="dock-in"><span class="spin"></span><div><b>${esc(label)}</b>
      <div class="small muted">${phase} · ${secs()}s${hash ? ` · ${link(hash)}` : ""}</div></div></div>`;
  };
  paint();
  const timer = setInterval(paint, 1000);
  const done = (cls: string, body: string) => {
    clearInterval(timer);
    dock.innerHTML = `<div class="dock-in ${cls}">${body}<button class="icon-btn" data-close>✕</button></div>`;
    $("[data-close]", dock).addEventListener("click", () => (dock.hidden = true));
  };
  try {
    const r = await sendTx(fn, args, value, (p, h) => {
      if (h) hash = h;
      phase = p === "signing" ? "Signing" : fn === "release" ? "Waiting for validators" : "Validators are reading the capture";
      paint();
    });
    if (r.ok)
      done("ok", `<b>${esc(label)}: accepted</b><div class="small muted">${secs()}s · ${link(r.hash)}${r.votes.length ? ` · votes ${esc(r.votes.join(", "))}` : ""}</div>`);
    else {
      const hint = /RATE|LLM/i.test(r.code + r.message)
        ? " The model provider throttled the leader or its answer failed a check; try again in a minute."
        : /TRANSIENT/.test(r.message)
          ? " The Archive did not answer the leader in time; try again in a minute."
          : "";
      done("bad", `<b>${esc(label)}: not applied</b><div class="small">${esc(r.message)}</div><div class="small muted">Nothing changed on chain.${hint} ${secs()}s · ${link(r.hash ?? "")}</div>`);
    }
    refreshBalance();
    return r;
  } catch (e: any) {
    done("bad", `<b>${esc(label)}: error</b><div class="small">${esc(e?.shortMessage ?? e?.message ?? e)}</div>`);
    return null;
  } finally {
    busy = false;
    delete document.body.dataset.busy;
  }
}

/* =====================================================================
   Helpers
   ===================================================================== */

const PILL: Record<BondState, [string, string]> = {
  active: ["live", "Holding"],
  broken: ["bad", "Broken"],
  released: ["done", "Released"],
};
const pill = (s: BondState) => `<span class="pill ${PILL[s][0]}">${PILL[s][1]}</span>`;
const VERDICT: Record<string, [string, string]> = {
  SAME: ["done", "same promise"],
  CHANGED: ["bad", "changed"],
  REMOVED: ["bad", "removed"],
};

const host = (u: string) => {
  try {
    const x = new URL(u);
    return x.host + x.pathname.replace(/\/$/, "");
  } catch {
    return u;
  }
};
const day = (unix: number) => kst(unix).slice(0, 10);
const errBox = (e: any) => `<div class="callout bad">${esc(e?.shortMessage ?? e?.message ?? e)}</div>`;
const capLink = (ts: string, url: string) =>
  `<a class="mono" href="${replayUrl(ts, url)}" target="_blank" rel="noopener">${tsText(ts)}</a>`;

/** Show the clause inside the 500 characters around it, as stored at posting. */
function contextHtml(b: Bond) {
  const i = b.context.toLowerCase().indexOf(b.clause.slice(0, 30).toLowerCase());
  if (i < 0) return esc(b.context);
  const end = Math.min(b.context.length, i + b.clause.length);
  return `…${esc(b.context.slice(0, i))}<mark>${esc(b.context.slice(i, end))}</mark>${esc(b.context.slice(end))}…`;
}

function challengeLi(b: Bond, c: Challenge) {
  const [tone, word] = VERDICT[c.verdict] ?? ["", c.verdict.toLowerCase()];
  const who = c.how === "code" ? (c.status !== 200 ? `HTTP ${c.status}, decided by code` : "words still there, decided by code") : "words gone, judged by each validator's model";
  return `<li class="f ${c.broken ? "out" : "in"}">
    <div class="f-head">${capLink(c.ts, b.url)}<span class="pill ${tone}">${word}</span><span class="tiny muted">${who}</span></div>
    ${c.quote ? `<blockquote>${esc(c.quote)}</blockquote>` : ""}
    <div class="tiny muted">${c.broken ? "Bond and stake paid to" : "Stake paid to the issuer. Challenger"} <span class="mono">${short(c.by, 6)}</span> · page SHA-1 <span class="mono">${esc(c.sha1.slice(0, 10))}…</span></div>
  </li>`;
}

/* =====================================================================
   Screen: list
   ===================================================================== */

async function screenList() {
  view().innerHTML = `
    <section class="hero">
      <h1>A promise on a docs page, with GEN behind it until a date.</h1>
      <p>Fee tiers, referral caps, what counts toward points: people pay real fees on the strength of one sentence in a project's docs, and the docs can change any afternoon. A ClauseBond is the writer saying <i>this sentence stays as it is until then</i>. Anyone who finds a <a href="https://web.archive.org" target="_blank" rel="noopener">Wayback Machine</a> capture where it changed or disappeared can claim the bond.</p>
      <div class="row gap"><a class="btn primary" href="#/new">Bond a sentence</a><a class="btn ghost" href="#/how">How it works</a></div>
    </section>
    <div class="list-head"><h2>Bonds</h2><span class="muted small" id="count"></span></div>
    <div class="grid" id="items"><div class="muted">Loading from Studionet…</div></div>`;
  try {
    const n = await getCount();
    if (!$("#count")) return;
    $("#count").textContent = `${n} on chain, newest first`;
    if (!n) {
      $("#items").innerHTML = `<div class="card">None yet. <a href="#/new">Bond the first sentence.</a></div>`;
      return;
    }
    const cards: string[] = [];
    for (const id of Array.from({ length: Math.min(n, PAGE) }, (_, i) => n - 1 - i)) {
      try {
        const b = await loadBond(id);
        cards.push(`<a class="card pool" href="#/bond/${id}">
          <div class="pool-top"><span class="muted small">#${id} · ${esc(host(b.url))}</span>${pill(b.state)}</div>
          <div class="pool-scope">“${esc(b.clause)}”</div>
          <div class="small muted">since ${tsText(b.baseline_ts).slice(0, 10)} · until ${day(b.ends_at)} · ${b.challenges.length} challenge${b.challenges.length === 1 ? "" : "s"} · ${b.state === "active" ? `${gen(b.amount)} GEN bonded` : b.state === "broken" ? `broken by ${tsText(b.broken_by).slice(0, 10)}` : "released"}</div>
        </a>`);
      } catch (e) {
        cards.push(`<div class="card">#${id}: ${errBox(e)}</div>`);
      }
      if (!$("#items")) return;
      $("#items").innerHTML = cards.join("");
    }
  } catch (e) {
    if ($("#items")) $("#items").innerHTML = errBox(e);
  }
}

/* =====================================================================
   Screen: one bond
   ===================================================================== */

/** Why a capture can't be used against this bond, or "" if it can. Mirrors the contract's checks. */
function challengeProblem(b: Bond, ts: string): string {
  if (!/^(19|20)\d{12}$/.test(ts)) return "A Wayback timestamp is 14 digits.";
  if (ts <= b.baseline_ts) return `The capture must be newer than the baseline (${tsText(b.baseline_ts)}).`;
  if (tsUnix(ts) > b.ends_at) return "The capture is dated after the bond's end.";
  if (b.challenges.some((c) => c.ts === ts)) return "This capture was already examined.";
  return "";
}

async function screenBond(id: number, fresh = false) {
  view().innerHTML = `<a class="back" href="#/">← Bonds</a><div class="muted">Loading bond #${id}…</div>`;
  let b: Bond;
  try {
    b = await loadBond(id, fresh);
  } catch (e) {
    view().innerHTML = `<a class="back" href="#/">← Bonds</a>${errBox(e)}`;
    return;
  }
  const mine = getAccount()?.address.toLowerCase() === b.issuer.toLowerCase();
  const now = nowSec();
  const closeAt = b.ends_at + LIMITS.releaseGraceDays * DAY;
  const open = b.state === "active" && now < closeAt;
  const canRelease = mine && b.state === "active" && now >= closeAt;
  view().innerHTML = `
    <a class="back" href="#/">← Bonds</a>
    <div class="detail-head"><h1>Bond #${id}</h1>${pill(b.state)}</div>
    <p class="lead clause">“${esc(b.clause)}”</p>
    <p class="small"><a href="${esc(b.url)}" target="_blank" rel="noopener" class="break">${esc(b.url)}</a> · <a href="${calendarUrl(b.url)}" target="_blank" rel="noopener">all captures</a></p>
    <div class="stats">
      <div><b>${gen(b.amount)}</b><span>GEN bonded now</span></div>
      <div><b>${gen(b.stake)}</b><span>GEN to challenge</span></div>
      <div><b>${day(b.ends_at)}</b><span>holds until</span></div>
      <div><b>${b.challenges.length}</b><span>captures examined</span></div>
    </div>
    <div class="cols">
      <div class="col">
        <section class="card">
          <div class="card-head"><h3>Baseline</h3><span class="tiny muted">${capLink(b.baseline_ts, b.url)}</span></div>
          <p class="ctx">${contextHtml(b)}</p>
          <p class="tiny muted">The 500 characters around the sentence, stored when the bond was posted. Index digest <span class="mono">${esc(b.baseline_digest.slice(0, 10))}…</span>, page SHA-1 <span class="mono">${esc(b.baseline_sha1.slice(0, 10))}…</span></p>
        </section>
        <section class="card">
          <div class="card-head"><h3>Captures examined</h3><span class="tiny muted">dates open the capture</span></div>
          ${b.challenges.length ? `<ul class="line">${b.challenges.map((c) => challengeLi(b, c)).join("")}</ul>` : `<p class="small muted">None yet.</p>`}
        </section>
      </div>
      <div class="col side">
        ${
          open
            ? `<section class="card"><h3>Did it change?</h3>
          <button class="btn wide" id="b-latest" type="button">Find the newest capture</button>
          <div class="small mt" id="latest-out"></div>
          <label class="mt">Or a capture timestamp<input id="i-ts" inputmode="numeric" maxlength="14" placeholder="20261212143109" /></label>
          <button class="btn primary wide mt" data-tx id="b-ch">Challenge with this capture</button>
          <p class="tiny muted mt">Sends ${gen(b.stake, 4)} GEN. If validators find the sentence changed or removed, you get it back with the ${gen(b.amount, 4)} GEN bond. If it is the same promise, the stake goes to the issuer and that capture can't be used again. The page has no fresh capture? <a href="${saveUrl(b.url)}" target="_blank" rel="noopener">Ask the Archive to take one.</a></p>
        </section>`
            : `<section class="card"><h3>${b.state === "broken" ? "Broken" : b.state === "released" ? "Released" : "Challenge period over"}</h3><p class="small">${
                b.state === "broken"
                  ? `The capture of ${capLink(b.broken_by, b.url)} no longer carried the promise. The bond went to its challenger.`
                  : b.state === "released"
                    ? "The sentence held until the end and the issuer took the bond back."
                    : "Captures can no longer be submitted. The issuer can release the bond."
              }</p></section>`
        }
        <section class="card"><h3>Bond</h3>
          <dl class="kv"><dt>Issuer</dt><dd class="mono">${short(b.issuer, 6)}${mine ? " (you)" : ""}</dd><dt>Ends</dt><dd>${kst(b.ends_at)}</dd><dt>Challenges until</dt><dd>${kst(closeAt)}</dd></dl>
          ${mine && b.state === "active" ? `<button class="btn wide mt" data-tx id="b-rel" ${canRelease ? "" : "disabled"}>Release the bond</button>${canRelease ? "" : `<p class="tiny muted mt">Possible from ${kst(closeAt)}.</p>`}` : ""}
          <p class="tiny muted mt">Other contracts read <code>status(${id})</code>: a points program can count volume only while this is <code>active</code>.</p>
        </section>
      </div>
    </div>`;
  const tsIn = $("#i-ts") as HTMLInputElement | null;
  $("#b-latest")?.addEventListener("click", async () => {
    const out = $("#latest-out");
    out.innerHTML = `<span class="muted">Asking archive.org…</span>`;
    try {
      const c = await latestCapture(b.url);
      if (!c) {
        out.innerHTML = `<span class="no-t">The Archive has no capture of this URL.</span>`;
        return;
      }
      const problem =
        urlProblem(c, b.url) ||
        (c.status !== 200 && c.status !== 404 && c.status !== 410 ? `It is HTTP ${c.status}, which validators refuse.` : challengeProblem(b, c.ts));
      out.innerHTML = `Newest: ${capLink(c.ts, b.url)} (HTTP ${c.status}). ${problem ? `<span class="no-t">${esc(problem)}</span>` : `<span class="ok-t">Usable.</span> Open it and look for the sentence before you pay.`}`;
      if (tsIn && !problem) tsIn.value = c.ts;
    } catch (e: any) {
      out.innerHTML = `<span class="no-t">${esc(e?.message ?? e)}</span>`;
    }
  });
  const act = (sel: string, run: () => Promise<TxOutcome | null> | null) =>
    $(sel)?.addEventListener("click", async () => {
      const r = await run();
      if (r?.ok && location.hash === `#/bond/${id}`) screenBond(id, true);
    });
  act("#b-ch", () => {
    const ts = (tsIn?.value ?? "").trim();
    const problem = challengeProblem(b, ts);
    if (problem) {
      $("#latest-out").innerHTML = `<span class="no-t">${esc(problem)}</span>`;
      tsIn?.focus();
      return null;
    }
    return runTx(`Challenge bond #${id}`, "challenge", [id, ts], b.stake);
  });
  act("#b-rel", () => runTx(`Release bond #${id}`, "release", [id]));
}

/* =====================================================================
   Screen: new bond
   ===================================================================== */

function screenNew() {
  const in300 = new Date((nowSec() + 180 * DAY) * 1000).toISOString().slice(0, 10);
  view().innerHTML = `
    <h1>Bond a sentence</h1>
    <div class="cols">
      <section class="card">
        <div class="form">
          <label>Page URL<input id="n-url" placeholder="https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees" /><span class="hint" id="n-url-hint">The page as people read it. One URL per bond.</span></label>
          <label>The sentence<textarea id="n-clause" rows="3" placeholder="Copy it from the page exactly."></textarea><span class="hint" id="n-len">${LIMITS.minClause} to ${LIMITS.maxClause} characters. Validators look for it word for word on the baseline capture (spacing, curly quotes and dash variants don't matter).</span></label>
          <fieldset>
            <label>Baseline date<input id="n-date" type="date" /><span class="hint">A day the page said it.</span></label>
            <label>Capture timestamp<input id="n-ts" inputmode="numeric" maxlength="14" placeholder="14 digits" /><span class="hint" id="n-ts-hint">Filled from the date, or paste one.</span></label>
          </fieldset>
          <button class="btn ghost" id="n-find" type="button">Find the capture closest to that date</button>
          <fieldset>
            <label>Holds until<input id="n-end" type="date" value="${in300}" /><span class="hint">At most ${LIMITS.maxTermDays} days from now.</span></label>
            <label>Bond (GEN)<input id="n-amt" value="1" /><span class="hint">Paid to whoever proves the sentence changed.</span></label>
            <label>Stake to challenge (GEN)<input id="n-stake" value="0.1" /><span class="hint">Above 0, at most the bond. Keeps out lazy challenges.</span></label>
          </fieldset>
          <div class="callout bad" id="n-err" hidden></div>
          <button class="btn primary" data-tx id="n-go">Post the bond</button>
        </div>
        <p class="tiny muted mt">Validators refuse the bond if the sentence isn't on the baseline capture, or the capture is a redirect or an error page. The baseline can be old: that only lets challengers use every capture since.</p>
      </section>
      <section class="card prose">
        <h3>Before you post</h3>
        <ol class="tight">
          <li>Open the page and copy the sentence you want to stand behind.</li>
          <li>Pick a day it was already on the page. The button asks archive.org for the nearest capture; open it and check the sentence is there.</li>
          <li>No capture yet? <a id="n-save" href="${saveUrl("")}" target="_blank" rel="noopener">Ask the Archive to take one</a>, wait a minute, then pick today.</li>
          <li>Choose how long the sentence should hold. Any change in meaning breaks the bond, including one in the reader's favour, so a shorter term is safer if you expect to improve the terms.</li>
        </ol>
        <div id="n-existing"></div>
      </section>
    </div>`;
  const urlIn = $("#n-url") as HTMLInputElement;
  const clauseIn = $("#n-clause") as HTMLTextAreaElement;
  const tsIn = $("#n-ts") as HTMLInputElement;
  const dateIn = $("#n-date") as HTMLInputElement;
  let seq = 0;
  urlIn.addEventListener("change", async () => {
    const u = urlIn.value.trim();
    ($("#n-save") as HTMLAnchorElement).href = saveUrl(u);
    if (!/^https?:\/\/\S+$/.test(u)) return;
    const my = ++seq;
    try {
      const ids = await bondsFor(u);
      if (my === seq)
        $("#n-existing").innerHTML = ids.length
          ? `<p class="small mt">Already bonded on this page: ${ids.map((i) => `<a href="#/bond/${i}">#${i}</a>`).join(", ")}</p>`
          : "";
    } catch {
      /* not important */
    }
  });
  clauseIn.addEventListener("input", () => {
    const n = clauseIn.value.replace(/\s+/g, " ").trim().length;
    $("#n-len").textContent = `${n} characters (${LIMITS.minClause} to ${LIMITS.maxClause}).`;
  });
  $("#n-find").addEventListener("click", async () => {
    const hint = $("#n-ts-hint");
    const u = urlIn.value.trim();
    if (!/^https?:\/\/\S+$/.test(u) || !dateIn.value) {
      hint.innerHTML = `<span class="no-t">Enter the URL and a date first.</span>`;
      return;
    }
    hint.textContent = "Asking archive.org…";
    try {
      const c: Nearest = await nearestCapture(u, new Date(dateIn.value + "T12:00:00Z"));
      if (!c) {
        hint.innerHTML = `<span class="no-t">No capture of this URL.</span>`;
        return;
      }
      const bad = urlProblem(c, u) || (c.status === 200 ? "" : "Validators need a 200 page for the baseline.");
      if (!bad) tsIn.value = c.ts;
      hint.innerHTML = `${capLink(c.ts, u)} · HTTP ${c.status}${bad ? ` <span class="no-t">${esc(bad)}</span>` : ""}`;
    } catch (e: any) {
      hint.innerHTML = `<span class="no-t">${esc(e?.message ?? e)}</span>`;
    }
  });
  $("#n-go").addEventListener("click", async () => {
    const err = $("#n-err");
    const u = urlIn.value.trim();
    const clause = clauseIn.value.replace(/\s+/g, " ").trim();
    const ts = tsIn.value.trim();
    const endDay = ($("#n-end") as HTMLInputElement).value;
    const ends = endDay ? Math.floor(Date.parse(endDay + "T23:59:59+09:00") / 1000) : 0;
    const amt = parseGen(($("#n-amt") as HTMLInputElement).value || "0");
    const stake = parseGen(($("#n-stake") as HTMLInputElement).value || "0");
    const now = nowSec();
    const problem = !/^https?:\/\/[^\s"'<>]+$/.test(u) || u.length > 300
      ? "The URL must be http(s), at most 300 characters."
      : clause.length < LIMITS.minClause || clause.length > LIMITS.maxClause
        ? `The sentence must be ${LIMITS.minClause} to ${LIMITS.maxClause} characters.`
        : !/^(19|20)\d{12}$/.test(ts)
          ? "Pick a baseline capture (a 14-digit timestamp)."
          : !(ends > now && ends <= now + LIMITS.maxTermDays * DAY)
            ? `The end must be in the future and within ${LIMITS.maxTermDays} days.`
            : tsUnix(ts) >= ends
              ? "The baseline capture must be older than the end."
              : amt === null || stake === null || amt <= 0n
                ? "Bond and stake are amounts in GEN."
                : stake <= 0n || stake > amt
                  ? "The stake must be above 0 and at most the bond."
                  : "";
    err.hidden = !problem;
    err.textContent = problem;
    if (problem) return;
    const before = await getCount().catch(() => -1);
    const r = await runTx("Post bond", "post", [u, clause, ts, ends, stake!], amt!);
    if (!r?.ok) return;
    const id = typeof r.returned?.id === "number" ? r.returned.id : before;
    location.hash = id >= 0 ? `#/bond/${id}` : "#/";
  });
}

/* =====================================================================
   Screen: how it works
   ===================================================================== */

function screenHow() {
  view().innerHTML = `<h1>How it works</h1>
  <div class="card prose">
    <h3>Why a bond on one sentence</h3>
    <p>Hyperliquid's fee page said in October 2025 that <i>“HIP-3 perps have 2x fees and the same rebates.”</i> By April 2026 that sentence was gone and the page described deployer fee shares of 0 to 300% and a growth mode. Nothing wrong happened; docs change. But anyone who sized a strategy on the old sentence has no record of it except the Internet Archive, and no way to act on that record without someone reading both pages and deciding.</p>
    <h3>Posting</h3>
    <p>The issuer names the page, the sentence, a Wayback capture where the sentence is on the page, an end date, a bond and a challenge stake. Every validator fetches that capture, checks the Archive served exactly that timestamp and finds the sentence word for word. The 500 characters around it are stored for later.</p>
    <h3>Challenging</h3>
    <p>Anyone can name a newer capture, dated before the end, and send the stake. Validators fetch it. A 404 or 410 capture means removed, by code. If the sentence is still there word for word, it is the same, by code, and no model is asked. Only when the words are gone does each validator ask its own model: same promise in other words, changed, or removed? The model has to quote the sentence that now covers the subject, and code checks the quote is really on the page.</p>
    <h3>Agreement</h3>
    <p>A validator votes yes only if every code-decided field matches the leader's, including the SHA-1 of the page bytes, and if its own model reaches the same broken-or-not answer. Changed and removed count as the same vote. A split leaves the transaction undecided and nothing is paid.</p>
    <h3>Money</h3>
    <p>Broken: the bond and the stake go to the challenger, and the bond is over. Same: the stake goes to the issuer and that capture can't be tried again. After the end, captures dated before it can still be submitted for ${LIMITS.releaseGraceDays} days; then the issuer can release the bond.</p>
    <h3>What this page can and can't do</h3>
    <p>A browser page can't read the Wayback index or the captures (no CORS), so the app uses archive.org's availability API to turn a date into the nearest capture and leaves the reading to validators. Open the capture before you pay a stake: the app can't check the sentence for you.</p>
  </div>`;
}

/* =====================================================================
   Router
   ===================================================================== */

function route() {
  const h = location.hash || "#/";
  const m = h.match(/^#\/bond\/(\d+)$/);
  const tab = h === "#/new" ? "new" : h === "#/how" ? "how" : "list";
  $$(".tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === tab && !m));
  window.scrollTo(0, 0);
  if (m) screenBond(Number(m[1]));
  else if (tab === "new") screenNew();
  else if (tab === "how") screenHow();
  else screenList();
}

window.addEventListener("hashchange", route);
paintWalletBtn();
refreshBalance();
route();
