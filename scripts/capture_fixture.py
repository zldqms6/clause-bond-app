"""Capture the Wayback answers the tests replay, byte for byte.

    python scripts/capture_fixture.py

For each (url, timestamp) it saves the Archive index answer for that exact capture and,
for 200 captures, the replayed page (unzipped, which is what a GenLayer node's HTTP
client hands the contract) with its Memento-Datetime header. Pages are stored gzipped
and base64 encoded in tests/fixtures/wayback.json.
"""
import base64
import gzip
import json
import time
import urllib.request
from pathlib import Path

FEES = "https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees"
REFERRALS = "https://hyperliquid.gitbook.io/hyperliquid-docs/referrals"
CAPTURES = [
    (FEES, "20250125134440"),       # "Referral discounts and referral rewards only apply to your first $25M"
    (FEES, "20250605085013"),       # rewards cap is now $1B, discounts $25M
    (FEES, "20260415154841"),       # "Users can claim referral rewards from the Referrals page." still there
    (FEES, "20261103020025"),       # ...and gone
    (REFERRALS, "20261016192232"),  # a captured 301 redirect
]
UA = {"User-Agent": "clause-bond-fixture/1.0"}
OUT = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "wayback.json"


def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read(), dict(r.headers)


def main():
    out = {"cdx": {}, "pages": {}}
    for url, ts in CAPTURES:
        q = (f"https://web.archive.org/cdx/search/cdx?url={url}&from={ts}&to={ts}&output=json"
             "&fl=timestamp,original,statuscode,digest")
        body, _ = get(q)
        out["cdx"][q] = body.decode("utf-8")
        rows = json.loads(body)
        print(ts, rows[1:])
        time.sleep(2)
        if rows[1][2] != "200":
            continue
        page, headers = get(f"https://web.archive.org/web/{ts}id_/{rows[1][1]}")
        if page[:2] == b"\x1f\x8b":
            page = gzip.decompress(page)
        replay = f"https://web.archive.org/web/{ts}id_/{rows[1][1]}"
        out["pages"][replay] = {"memento": headers.get("memento-datetime") or headers.get("Memento-Datetime"),
                                "body": base64.b64encode(gzip.compress(page, 9, mtime=0)).decode()}
        print("  page", len(page))
        time.sleep(2)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
