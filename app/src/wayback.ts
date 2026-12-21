// The Wayback Machine from a browser page. Its index (CDX) and replay endpoints
// send no CORS headers, so a page can't list captures or read them. The one
// endpoint that does is the availability API: "which capture of this URL is
// closest to this time?". That is enough to turn a date into a capture timestamp
// the contract accepts; validators then read the capture themselves.

/** `original` is the URL the Archive recorded for that capture, with the spelling it saw. */
export type Nearest = { ts: string; status: number; url: string; original: string } | null;

const AVAIL = "https://archive.org/wayback/available";

/** 14-digit Wayback timestamp for a Date (UTC). */
export function toTs(d: Date): string {
  return d.toISOString().replace(/[-:T]/g, "").slice(0, 14);
}

/** "20251027063256" -> "2025-10-27 06:32 UTC" */
export function tsText(ts: string): string {
  return `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)} ${ts.slice(8, 10)}:${ts.slice(10, 12)} UTC`;
}

/** "20251027063256" -> unix seconds */
export function tsUnix(ts: string): number {
  return Math.floor(
    Date.UTC(+ts.slice(0, 4), +ts.slice(4, 6) - 1, +ts.slice(6, 8), +ts.slice(8, 10), +ts.slice(10, 12), +ts.slice(12, 14)) / 1000,
  );
}

/** Replay link a person can open; `id_` would give the raw bytes validators read. */
export const replayUrl = (ts: string, url: string) => `https://web.archive.org/web/${ts}/${url}`;
export const calendarUrl = (url: string) => `https://web.archive.org/web/*/${url}`;
export const saveUrl = (url: string) => `https://web.archive.org/save/${url}`;

/** The capture closest to `when`, or null if the Archive has none. */
export async function nearestCapture(url: string, when: Date): Promise<Nearest> {
  const q = `${AVAIL}?url=${encodeURIComponent(url)}&timestamp=${toTs(when)}`;
  const res = await fetch(q);
  if (!res.ok) throw new Error(`archive.org answered HTTP ${res.status}`);
  const body = await res.json();
  const c = body?.archived_snapshots?.closest;
  if (!c?.timestamp) return null;
  const url_ = String(c.url);
  const original = url_.replace(/^https?:\/\/web\.archive\.org\/web\/\d+[a-z_]*\//, "");
  return { ts: String(c.timestamp), status: Number(c.status), url: url_, original };
}

/** The contract's own URL comparison: scheme, "www." and a trailing slash ignored, the rest exact. */
export const sameUrl = (a: string, b: string) => {
  const k = (u: string) => u.trim().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "");
  return k(a) === k(b);
};

/**
 * The Archive files captures under a case-folded key, so a capture of
 * /Hyperliquid-docs/ is the "closest" answer for /hyperliquid-docs/ too.
 * The contract compares the recorded URL exactly and refuses those.
 */
export function urlProblem(c: NonNullable<Nearest>, url: string): string {
  return sameUrl(c.original, url) ? "" : `The Archive recorded this capture as ${c.original}, not as the bond's URL, so validators will refuse it. Pick another capture from the list of all captures.`;
}

/** The newest capture: the one closest to now. */
export const latestCapture = (url: string) => nearestCapture(url, new Date());
