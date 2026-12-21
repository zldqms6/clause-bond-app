# ClauseBond app

A web app for putting GEN behind one sentence of a docs page until a date, and for claiming that GEN when the sentence changes. You pick the page, the sentence and a [Wayback Machine](https://web.archive.org) capture that shows it; anyone who later finds a capture where it changed or disappeared can challenge, and GenLayer validators read both captures themselves. This repository is the full product: the Intelligent Contract, its tests, and the app.

**Live app:** https://zldqms6.github.io/clause-bond-app/
**Contract (Studionet):** [`0xAa0C15b776901C44d56bfcca11734c2864BF4808`](https://explorer-studio.genlayer.com/address/0xAa0C15b776901C44d56bfcca11734c2864BF4808), deployed for this app

## Why I built this

I trade Korean stocks and crypto, and a fair part of the crypto side is farming volume on perp DEXs for points and fee tiers. Each of those choices rests on a sentence in somebody's docs: what the fee is, what counts as volume, how a rebate is paid. Those pages change all the time, and when one does, nobody has a copy of what it said the day they started trading on it.

The contract ([ClauseBond](https://github.com/zldqms6/clause-bond), submitted separately as an Intelligent Contract) settles that from Internet Archive captures. Using it meant typing 14-digit Wayback timestamps into a script and reading JSON. This app makes it usable by the people it is for: paste a sentence, pick a date, see every bond on a page, and challenge one with the newest capture in two clicks.

## What you can do

- **Bonds**: every bond on the contract, with the sentence, the page, holding / broken / released, the end date and how many captures were examined.
- **Bond page**: the sentence highlighted inside the 500 characters around it as stored at posting, and every capture examined so far, each linked to the Archive, marked *same promise*, *changed* or *removed*, with who decided (code, or each validator's model) and the sentence validators accepted as the new wording.
  - *Find the newest capture* asks archive.org for it and says whether the contract will accept it: newer than the baseline, not after the end, not tried before, an HTTP status validators accept, and recorded under the bond's exact URL.
  - *Challenge with this capture* sends the stake.
  - The issuer gets *Release the bond* once the challenge period is over.
- **Bond a sentence**: URL, sentence, a baseline date turned into the nearest capture, end date, bond and stake. The form checks the same limits as the contract before you pay, shows bonds already on that URL, and links to the Archive's "save page now" when there is no capture yet.
- **How it works**, in plain words.
- A burner wallet in localStorage and a Studionet faucet button. One transaction at a time, and the leader's receipt is checked: a transaction that is `ACCEPTED` but whose leader hit an error (a refused capture, a rate-limited model, the Archive not answering) is shown as "not applied", with the contract's message.

A browser page can't read the Wayback index or the captures (no CORS headers). The one Archive endpoint that allows it is the [availability API](https://archive.org/help/wayback_api.php), "which capture is closest to this time", so the app uses that to turn dates into timestamps and leaves all reading to validators. It can't check that your sentence is on a capture before you pay; open the capture first.

## How the contract decides

| | decided by |
|---|---|
| the capture exists, its HTTP status, its URL | code: the Archive's index line for that exact timestamp |
| the replay is that capture and not the nearest one | code: `Memento-Datetime` must equal the timestamp |
| every node read the same bytes | code: SHA-1 of the page is part of the result |
| sentence still there word for word | code, no model asked |
| 404 / 410 capture | code: removed |
| same / changed / removed when the words are gone | model, each validator asking its own, with a quote that must be on the page |

A validator votes yes only if every code field equals the leader's and its own model lands on the same broken-or-not answer. The full description, the reasons behind each rule and the attack cases the tests cover are in the [contract repository](https://github.com/zldqms6/clause-bond).

## Live run (Studionet, real captures)

`app/scripts/live_run.ts` drives the app's own `src/chain.ts` and `src/wayback.ts` (the same client, faucet, receipt check and newest-capture lookup the screens use), 21 December 2026, on `https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees`. Bond 0.5 GEN, stake 0.05 GEN, end 2027-10-17. Every transaction and vote is in [`app/live_run_result.json`](app/live_run_result.json). These are sentences and captures not used in the contract's own run.

| bond | sentence (baseline) | challenged with | result | decided by | votes |
|---|---|---|---|---|---|
| – | "HIP-3 perps have 2x fees and the same rebates." on the 2026-12-06 capture | `post` | refused: `[EXPECTED] the clause is not on the baseline capture word for word` | code | 3 agree |
| 1 | "HIP-3 perps have 2x fees and the same rebates." (2025-10-27) | 2026-04-15 | **changed → broken**, 0.55 GEN to the challenger. Accepted wording: *"For each user, there is one fee tier across all assets, including perps, HIP-3 perps, and spot. When growth mode is activated for an HIP-3 perp, protocol fees, rebates, volume contributions, and L1 user rate limit contributions are reduced by 90%."* | model (words gone) | 3 agree, 1 disagree |
| 2 | "The assistance fund requires validator quorum to use in special situations." (2025-10-27) | 2026-12-06 | **removed → broken**, 0.55 GEN to the challenger | model (words gone) | 3 agree |
| 3 | "Outcome token trading only charges fees when closing or settling, not when opening outcome positions." (2026-04-15) | 2026-12-06 | **same promise, holds**, stake to the issuer. Accepted wording: *"Outcome trading only charges fees when closing or settling, not when opening outcome positions."* | model (words gone) | 3 agree |
| 4 | "Fees are based on your rolling 14 day volume and are assessed at the end of each day in UTC." (2025-10-27) | 2026-12-06 | **same, holds**, no model asked | code (word for word) | 3 agree |
| 4 | | 2026-12-06 again | refused: `[EXPECTED] this capture was already examined` | code | 3 agree |

Transactions: refused post [`0x10225ee7…`](https://explorer-studio.genlayer.com/tx/0x10225ee7d3e1f0242a1c76c6a7577f23b908b9a21a4ff8e69aebc3a7a73d765d), bond 1 [`0x7b9f5fca…`](https://explorer-studio.genlayer.com/tx/0x7b9f5fca599fb345b2460043874685a65264f42bce18de7252dfecfe5c3466f0) / [`0xdaab7e27…`](https://explorer-studio.genlayer.com/tx/0xdaab7e27822099d5771f762952df2b5239625c22f76ebb7d0da50e377b455735), bond 2 [`0xdc388282…`](https://explorer-studio.genlayer.com/tx/0xdc3882829f324855bb48b6ca6e7ae447486c29efae7e921404d4e7c591533113) / [`0xde557ff3…`](https://explorer-studio.genlayer.com/tx/0xde557ff3eb3513111a6d4bd547375dab8a41c62baafc9f1b3c7213f617043306), bond 3 [`0x8fa3a94d…`](https://explorer-studio.genlayer.com/tx/0x8fa3a94da10c2938d2545a4eb9d2daf478378a2f85c302c687e3fd55ab416a09) / [`0xf5a76971…`](https://explorer-studio.genlayer.com/tx/0xf5a7697128ee5c338a3c2f840f10648ef25d8a2cda978e1e26dca20ff3d96d09), bond 4 [`0xd99a98c2…`](https://explorer-studio.genlayer.com/tx/0xd99a98c2a1efdd859d0e7392213fdf39f190517b10d3b859df3fdd48d60b50bb) / [`0x18408339…`](https://explorer-studio.genlayer.com/tx/0x184083396063578575c921b51d4b17b504d5e7a2c09767e34001785a73208854) / [`0x18c95147…`](https://explorer-studio.genlayer.com/tx/0x18c95147ec98c17ecf4ae2ef7d8e4829d4ed88b99507216dfaf99923f6fda09b). 10 transactions, all decided on the first attempt; 8 applied and the 2 refusals are the ones the run asked for.

What the run showed, without dressing it up:

- **One validator disagreed on bond 1.** The old sentence promised a flat 2x; the new page talks about growth mode and deployer fee shares of 0 to 300%. Three models called that changed, one didn't. Three agreeing votes were enough. Had the split been even, nothing would have been stored and the challenger could retry.
- **Bond 3 is the case the model exists for.** "Outcome token trading" became "Outcome trading", so the words are gone and code can't decide. Every validator that voted reached the same answer with its own model: the same promise, and the stake went to the issuer.
- **The newest capture was unusable, and the app said so.** On the day of the run the Archive's newest capture of the page (2026-12-12 14:31) was recorded as `/Hyperliquid-docs/` with a capital H. The Archive's index folds case, so it offers that capture for the lowercase URL too, but the contract compares the recorded URL exactly and refused it (`[EXPECTED] the archive has no capture of this URL`, first attempt in [`app/live_run_attempt1.json`](app/live_run_attempt1.json)). I then added that check to the app, and the run fell back to the newest capture under the bond's own spelling, 2026-12-06.
- **Bond 0 is left open for you.** The first attempt was stopped while its second transaction was in flight; that transaction posted bond 0, the same HIP-3 sentence from 2025-10-27, and nobody has challenged it. Open it in the app, type `20260415154841` and challenge it to watch the payout yourself.

## Verify the deployed source

`deployments.json` lists the address; the `glcheck` workflow ([zldqms6/glcheck](https://github.com/zldqms6/glcheck)) fails the build if it stops running `contracts/clause_bond.py`.

```
glcheck manifest deployments.json
OK   0xAa0C15b776901C44d56bfcca11734c2864BF4808 (ClauseBond (app))  contracts/clause_bond.py
     local    d672c7f6f9232fd5
     deployed d672c7f6f9232fd5
```

`sha256(contracts/clause_bond.py)` = `d672c7f6f9232fd5d37885c59ed3794e26e0d2ca2494299fb84a1fbc1b7b01d7`, byte for byte the source of the Intelligent Contract submission, deployed at a separate address for the app.

## Tests

```
py -3.12 -m venv .venv && .venv\Scripts\pip install -r requirements-test.txt
.venv\Scripts\python -X utf8 -m pytest -q tests      # 16 passed
cd app && npm ci && npm run build                   # type check + production build
```

The contract tests run in gltest direct mode on real Wayback index lines and pages saved by `scripts/capture_fixture.py`, and cover lying leaders (flipped verdict, other bytes, a borrowed digest, a quote not on the page), disagreeing validators, the nearest-capture redirect, 404 captures, malformed model answers, timing and the money paths. CI runs them with genvm v0.2.16 pinned.

## Limits

- **The app can't read pages.** It knows a capture's timestamp, status and recorded URL from the availability API, not whether your sentence is on it. Open the capture before paying a stake: a challenge on a capture where the sentence is still there loses the stake.
- **The availability API answers "closest", not "all".** To pick an older or specific capture, use the "all captures" link (the Archive's calendar) and paste the timestamp.
- **URL spelling matters.** The contract compares the recorded URL exactly (scheme, `www.` and a trailing slash aside). A page the Archive captured under another spelling, like the capital-H capture above, can't be used for a bond on the lowercase URL. The app warns; it can't fix it.
- **Any change in meaning breaks a bond, including one in the reader's favour.** That is the contract's rule; the bond form says so.
- Everything the [contract's limits](https://github.com/zldqms6/clause-bond#limits) list applies: it needs the Archive to be up, gzipped captures are pinned by replay header and cross-node hash rather than the Archive's digest, and text that only appears after JavaScript runs is not seen.
- Studionet only. Studionet requires a fee deposit on every transaction; the app asks the chain for one (`estimateTransactionFees`).

## Files

```
contracts/clause_bond.py        the contract (same bytes as zldqms6/clause-bond)
tests/                          16 direct-mode tests, real Wayback fixtures
scripts/deploy.mjs              deploy with a local key and a fee preset
scripts/capture_fixture.py      re-captures the fixtures
app/src/chain.ts                Studionet client, burner wallet, faucet, sendTx with leader-error check
app/src/wayback.ts              availability API, URL spelling check
app/src/main.ts                 the screens
app/scripts/live_run.ts         the live run above, through the same modules
deployments.json                address ↔ source, re-checked by .github/workflows/glcheck.yml
examples/glcheck.yml            the same check for your own repo
```
