// Everything that talks to Studionet lives here: the read client, the burner
// wallet, funding, typed contract reads, and the write-and-wait loop with
// leader-error detection. scripts/live_run.ts imports this same module.
import { createAccount, createClient, generatePrivateKey } from "genlayer-js";
import { studionet } from "genlayer-js/chains";
import { TransactionHashVariant } from "genlayer-js/types";

/** ClauseBond (contracts/clause_bond.py), deployed for this app. */
export const CONTRACT = "0xAa0C15b776901C44d56bfcca11734c2864BF4808" as const;

export const RPC_URL = studionet.rpcUrls.default.http[0];
export const EXPLORER = "https://explorer-studio.genlayer.com";
export const GEN = 10n ** 18n;

// constants of the contract (contracts/clause_bond.py)
export const LIMITS = { minClause: 20, maxClause: 600, maxTermDays: 400, releaseGraceDays: 14 };

const PK_KEY = "clausebond.burner.pk";

export const reader = createClient({ chain: studionet });

/* ---------- burner wallet ---------- */

type Pk = `0x${string}`;

function loadPk(): Pk | null {
  try {
    const v = localStorage.getItem(PK_KEY);
    return v && /^0x[0-9a-fA-F]{64}$/.test(v) ? (v as Pk) : null;
  } catch {
    return null;
  }
}

let account = (() => {
  const pk = typeof localStorage === "undefined" ? null : loadPk();
  return pk ? createAccount(pk) : null;
})();

export function getAccount() {
  return account;
}

export function createBurner() {
  const pk = generatePrivateKey();
  try {
    localStorage.setItem(PK_KEY, pk);
  } catch {
    /* private mode: the wallet lives for this tab only */
  }
  account = createAccount(pk);
  return account;
}

/** Use a given key without storing it (the node live-run script). */
export function useKey(pk: Pk) {
  account = createAccount(pk);
  return account;
}

export function forgetBurner() {
  try {
    localStorage.removeItem(PK_KEY);
  } catch {
    /* ignore */
  }
  account = null;
}

export function exportPk(): string | null {
  return loadPk();
}

export async function getBalance(address: `0x${string}`): Promise<bigint> {
  return reader.getBalance({ address });
}

/** Studionet's faucet. studio.genlayer.com/api reflects the request origin in CORS, so this works from a browser. */
export async function fundAccount(address: string, gen = 100n): Promise<void> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "sim_fundAccount",
      params: [address, Number(gen * GEN)],
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(body.error.message ?? JSON.stringify(body.error));
}

/* ---------- contract reads ---------- */

export type BondState = "active" | "broken" | "released";
export type Verdict = "SAME" | "CHANGED" | "REMOVED";

/** One challenge as the contract stores it. `how` says whether code or the model decided. */
export type Challenge = {
  ts: string;
  digest: string;
  status: number;
  how: string;
  sha1: string;
  verdict: Verdict;
  broken: boolean;
  quote: string;
  by: string;
};

export type Bond = {
  id: number;
  issuer: string;
  url: string;
  clause: string;
  context: string;
  baseline_ts: string;
  baseline_digest: string;
  baseline_sha1: string;
  ends_at: number;
  stake: bigint;
  amount: bigint;
  state: BondState;
  broken_by: string;
  challenges: Challenge[];
};

const plain = (v: any): any => {
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [k, plain(x)]));
  if (Array.isArray(v)) return v.map(plain);
  return v;
};

// Studionet allows each IP 30 gen_call reads a minute. The 429 it sends past that
// has no CORS header, so a browser only sees "Failed to fetch". Reads that fail
// that way are retried with a pause; listeners can tell the user why.
let retryListener: (waitS: number | null) => void = () => {};
export function onReadRetry(fn: (waitS: number | null) => void) {
  retryListener = fn;
}
const RETRY_WAITS = [8, 15, 25];
const looksThrottled = (e: any) => /fetch|unknown rpc|429|rate|network|html|json/i.test(String(e?.shortMessage ?? e?.message ?? e));

// "latest-nonfinal": state as accepted by consensus, before the appeal window closes.
// Without it a fresh write would not be visible for a long time on Studionet.
async function read(functionName: string, args: Arg[] = []): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    try {
      const v = await reader.readContract({
        address: CONTRACT,
        functionName,
        args,
        transactionHashVariant: TransactionHashVariant.LATEST_NONFINAL,
      });
      if (attempt) retryListener(null);
      return plain(v);
    } catch (e) {
      if (attempt >= RETRY_WAITS.length || !looksThrottled(e)) {
        if (attempt) retryListener(null);
        throw e;
      }
      retryListener(RETRY_WAITS[attempt]);
      await new Promise((r) => setTimeout(r, RETRY_WAITS[attempt] * 1000));
    }
  }
}

const big = (v: unknown) => BigInt(String(v ?? 0));
const num = (v: unknown) => Number(v ?? 0);

export async function getCount(): Promise<number> {
  return num(await read("get_count"));
}

export async function bondsFor(url: string): Promise<number[]> {
  return ((await read("bonds_for", [url])) as unknown[]).map(num);
}

export async function getBond(id: number): Promise<Bond> {
  const b = await read("get_bond", [id]);
  return {
    id,
    issuer: String(b.issuer),
    url: String(b.url),
    clause: String(b.clause),
    context: String(b.context ?? ""),
    baseline_ts: String(b.baseline_ts),
    baseline_digest: String(b.baseline_digest ?? ""),
    baseline_sha1: String(b.baseline_sha1 ?? ""),
    ends_at: num(b.ends_at),
    stake: big(b.stake),
    amount: big(b.amount),
    state: b.state as BondState,
    broken_by: String(b.broken_by ?? ""),
    challenges: (b.challenges ?? []).map((c: any) => ({
      ts: String(c.ts),
      digest: String(c.digest ?? ""),
      status: num(c.status),
      how: String(c.how ?? ""),
      sha1: String(c.sha1 ?? ""),
      verdict: String(c.verdict) as Verdict,
      broken: !!c.broken,
      quote: String(c.quote ?? ""),
      by: String(c.by ?? ""),
    })),
  };
}

/* ---------- writes ---------- */

export type Arg = string | number | bigint | boolean;

export type TxOutcome =
  | { ok: true; hash: string; status: string; votes: string[]; returned?: any }
  | { ok: false; hash?: string; status?: string; code: string; message: string; votes: string[] };

export type TxProgress = (phase: "signing" | "pending", hash?: string) => void;

/**
 * Send a write and wait until consensus decides it. "ACCEPTED" alone is not
 * success: if the leader hit a contract UserError (e.g. "the clause is not on
 * the baseline capture") or the model provider rate-limited it, validators
 * agree on the error and the tx is still ACCEPTED with no state change. So look
 * at the leader receipt.
 */
export async function sendTx(
  functionName: string,
  args: Arg[],
  value: bigint,
  onProgress: TxProgress = () => {},
): Promise<TxOutcome> {
  if (!account) throw new Error("no wallet");
  const writer = createClient({ chain: studionet, account });
  onProgress("signing");
  // Studionet charges a fee deposit on every transaction since late November 2026.
  const est = await writer.estimateTransactionFees();
  const fees = { distribution: est.distribution, feeValue: est.feeValue };
  const hash = (await writer.writeContract({ account, address: CONTRACT, functionName, args, value, fees })) as string;
  onProgress("pending", hash);
  let r: any;
  for (let i = 0; !r; i++) {
    try {
      r = await reader.waitForTransactionReceipt({ hash: hash as any, waitUntil: "decided", retries: 150, interval: 5000 });
    } catch (e) {
      // Studionet's RPC sometimes answers with an HTML error page; the transaction is still there
      if (i >= 4) throw e;
      await new Promise((res) => setTimeout(res, 10_000));
    }
  }
  const leader = r?.consensus_data?.leader_receipt?.[0];
  const exec = leader?.execution_result;
  const status = r?.statusName ?? r?.status_name ?? "ACCEPTED";
  const votes: string[] = r?.last_round?.validator_votes_name ?? [];
  if (exec !== "ERROR" && !/UNDETERMINED/i.test(String(status)))
    return { ok: true, hash, status, votes, returned: plain(leader?.result?.payload?.readable ?? leader?.result?.payload) };
  const code: string = leader?.genvm_result?.error_code ?? (exec === "ERROR" ? "ERROR" : String(status));
  const message: string =
    (typeof leader?.result?.payload === "string" ? leader.result.payload : "") ||
    leader?.genvm_result?.error_description ||
    leader?.result?.payload?.readable ||
    leader?.genvm_result?.stderr ||
    code;
  return { ok: false, hash, status, code, message: String(message).replace(/^"|"$/g, "").trim(), votes };
}
