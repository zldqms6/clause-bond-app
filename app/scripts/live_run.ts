// Live run through the app's own code path (src/chain.ts: client, faucet, sendTx with
// leader-error check, typed reads; src/wayback.ts: newest capture) on the app's contract.
//   npm run live-run            post the bonds below and challenge each
//   npm run live-run -- resume  continue from live_run_result.json
// Keys are demo keys in app/.env (gitignored), generated on first run, never printed.
// Every attempt is kept in the result file, retried ones included.
import fs from "node:fs";
import { generatePrivateKey } from "genlayer-js";
import { CONTRACT, GEN, fundAccount, getBond, getCount, sendTx, useKey, type Arg } from "../src/chain";
import { latestCapture, urlProblem } from "../src/wayback";

const OUT = "live_run_result.json";
const BOND = GEN / 2n;
const STAKE = GEN / 20n;
const PAUSE = 20_000;
const FEES = "https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees";

function key(name: string): `0x${string}` {
  const env = fs.existsSync(".env") ? fs.readFileSync(".env", "utf8") : "";
  const m = env.match(new RegExp(`^${name}=(0x[0-9a-f]{64})`, "m"));
  if (m) return m[1] as `0x${string}`;
  const pk = generatePrivateKey();
  fs.appendFileSync(".env", `${name}=${pk}\n`);
  return pk;
}
const ISSUER = key("DEMO_ISSUER_PK");
const CHALLENGER = key("DEMO_CHALLENGER_PK");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x)));

// Real sentences of Hyperliquid's fee page and real captures of it.
// "latest" is the newest capture the contract accepts. On 2026-12-21 the Archive's newest
// (20261212143109) was recorded as /Hyperliquid-docs/ with a capital H, which the contract
// refuses (first attempt: live_run_attempt1.json), so the run falls back to the newest
// capture recorded under the bond's own spelling.
const NEWEST_SAME_SPELLING = "20261206093407";
const PLAN: { label: string; clause: string; baseline: string; challenges: string[] }[] = [
  { label: "refused: not on the baseline", clause: "HIP-3 perps have 2x fees and the same rebates.", baseline: "latest", challenges: [] },
  { label: "hip3-2x-fees", clause: "HIP-3 perps have 2x fees and the same rebates.", baseline: "20251027063256", challenges: ["20260415154841"] },
  { label: "assistance-fund-quorum", clause: "The assistance fund requires validator quorum to use in special situations.", baseline: "20251027063256", challenges: ["latest"] },
  { label: "outcome-fees", clause: "Outcome token trading only charges fees when closing or settling, not when opening outcome positions.", baseline: "20260415154841", challenges: ["latest"] },
  { label: "rolling-14d", clause: "Fees are based on your rolling 14 day volume and are assessed at the end of each day in UTC.", baseline: "20251027063256", challenges: ["latest", "latest"] },
];

type Tx = { fn: string; args: string[]; ok: boolean; hash?: string; votes: string[]; returned?: unknown; code?: string; message?: string };
type Row = { label: string; id: number; txs: Tx[]; done: number; bond?: unknown };
const resume = process.argv[2] === "resume";
const out: { network: string; contract: string; ends_at: number; latest?: string; rows: Row[] } = resume
  ? JSON.parse(fs.readFileSync(OUT, "utf8"))
  : { network: "studionet", contract: CONTRACT, ends_at: Math.floor(Date.now() / 1000) + 300 * 86400, rows: [] };
const save = () => fs.writeFileSync(OUT, JSON.stringify(out, null, 2));

async function tx(row: Row, as: `0x${string}`, fn: string, args: Arg[], value = 0n): Promise<boolean> {
  useKey(as);
  for (let i = 1; i <= 4; i++) {
    await sleep(PAUSE);
    const r = await sendTx(fn, args, value);
    row.txs.push({
      fn, args: args.map(String), ok: r.ok, hash: r.hash, votes: r.votes,
      ...(r.ok ? { returned: json(r.returned) } : { code: r.code, message: r.message }),
    });
    save();
    log(`${row.label} ${fn}(${args.map((a) => String(a).slice(0, 30)).join(", ")}) -> ${r.ok ? "ok" : `ERROR ${r.code} ${r.message}`.slice(0, 160)} ${r.hash} ${r.votes.join(",")}`);
    if (r.ok) return true;
    if (!/RATE|LLM|TRANSIENT|UNDETERMINED/i.test(r.code + r.message)) return false;
    await sleep(60_000 * i);
  }
  return false;
}

for (const pk of [ISSUER, CHALLENGER]) await fundAccount(useKey(pk).address);
if (!out.latest) {
  const c = await latestCapture(FEES);
  if (!c) throw new Error("no capture");
  const problem = urlProblem(c, FEES);
  out.latest = problem ? NEWEST_SAME_SPELLING : c.ts;
  log(`newest capture of the fee page: ${c.ts} (HTTP ${c.status}) ${problem ? `refused by the app: ${problem}` : "usable"} -> using ${out.latest}`);
}

for (const [i, p] of PLAN.entries()) {
  const row: Row = out.rows[i] ?? { label: p.label, id: -1, txs: [], done: 0 };
  out.rows[i] = row;
  if (row.done === 0) {
    const before = await getCount();
    const base = p.baseline === "latest" ? out.latest! : p.baseline;
    const ok = await tx(row, ISSUER, "post", [FEES, p.clause, base, out.ends_at, STAKE], BOND);
    row.id = ok ? before : -1;
    row.done = 1;
    save();
    if (!ok) continue;
  }
  if (row.id < 0) continue;
  for (let k = row.done - 1; k < p.challenges.length; k++) {
    const ts = p.challenges[k] === "latest" ? out.latest! : p.challenges[k];
    await tx(row, CHALLENGER, "challenge", [row.id, ts], STAKE);
    row.done = k + 2;
    save();
  }
  row.bond = json(await getBond(row.id));
  save();
}
log("done");
