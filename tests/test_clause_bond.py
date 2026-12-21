import base64
import gzip
import json
import re
from datetime import datetime, timezone
from pathlib import Path

CONTRACT = "contracts/clause_bond.py"
GEN = 10**18
STAKE = GEN // 10
ARCHIVE = "https://web.archive.org"
FEES = "https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees"
REFERRALS = "https://hyperliquid.gitbook.io/hyperliquid-docs/referrals"

# Real Wayback answers captured on 2026-11-30 with scripts/capture_fixture.py: the index
# line of each capture and the replayed page (unzipped, as a node receives it).
FX = json.loads((Path(__file__).parent / "fixtures" / "wayback.json").read_text(encoding="utf-8"))
PAGES = {u: (p["memento"], gzip.decompress(base64.b64decode(p["body"]))) for u, p in FX["pages"].items()}

JAN25, JUN25, APR26, NOV26 = "20250125134440", "20250605085013", "20260415154841", "20261103020025"
REDIRECT = "20261016192232"     # the referrals page, captured as a 301

# Three sentences of Hyperliquid's fee page and what happened to them.
CAP = "Referral discounts and referral rewards only apply to your first $25M in volume."   # changed by 2025-06
CLAIM = "Users can claim referral rewards from the Referrals page."                        # gone by 2026-11
REBATE = "Maker rebates are paid out continuously on each trade directly to the trading wallet."  # still there
NEW_CAP = ("Referral rewards apply for a user's first $1B in volume and referral discounts apply "
           "for a user's first $25M in volume.")

NOW = datetime(2026, 11, 30, tzinfo=timezone.utc)
ENDS = int(NOW.timestamp()) + 30 * 86400


def cdx(url, ts):
    return (f"{ARCHIVE}/cdx/search/cdx?url={url}&from={ts}&to={ts}&output=json"
            "&fl=timestamp,original,statuscode,digest")


def replay(ts, url=FEES):
    return f"{ARCHIVE}/web/{ts}id_/{url}"


def serve(vm, *llm, override=None, at=NOW):
    """Every captured answer at its exact URL, plus the model's answers."""
    vm.clear_mocks()
    vm.warp(at.isoformat())
    answers = {u: (200, {}, body.encode("utf-8")) for u, body in FX["cdx"].items()}
    answers.update({u: (200, {"memento-datetime": m.encode()}, body) for u, (m, body) in PAGES.items()})
    answers.update(override or {})
    for url, (status, headers, body) in answers.items():
        vm.mock_web("^" + re.escape(url) + "$",
                    {"method": "GET", "response": {"status": status, "headers": headers, "body": body}})
    for ts, reply in llm:
        vm.mock_llm(rf'<page_now captured="{ts}">', reply)


def verdict(v, quote=""):
    return json.dumps({"verdict": v, "quote": quote})


def posted(vm, c, clause, ts, issuer, amount=GEN, stake=STAKE, ends=ENDS, at=NOW):
    serve(vm, at=at)
    vm.sender, vm.value = issuer, amount
    r = c.post(FEES, clause, ts, ends, stake)
    vm.value = 0
    return r["id"]


def challenged(vm, c, bid, ts, who, *llm, stake=STAKE, override=None, at=NOW):
    serve(vm, *llm, override=override, at=at)
    vm.sender, vm.value = who, stake
    r = c.challenge(bid, ts)
    vm.value = 0
    return r


# ---------- posting ----------

def test_post_finds_the_sentence_on_the_baseline(direct_vm, direct_deploy, direct_alice):
    c = direct_deploy(CONTRACT)
    bid = posted(direct_vm, c, CAP, JAN25, direct_alice)
    assert direct_vm.run_validator() is True
    b = c.get_bond(bid)
    assert b["baseline_digest"] == "RTCZPBEFIVFOZCP7PN3L5VU4NWF5BO6G"    # the Archive's own index
    assert CAP in b["context"] and "rolling 14 day volume" in b["context"]
    assert (b["state"], b["amount"], b["stake"], b["ends_at"]) == ("active", GEN, STAKE, ENDS)
    assert c.bonds_for("http://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees/") == [bid]
    # spacing and curly quotes don't matter; the words and numbers do
    loose = "Maker  rebates are paid out\ncontinuously on each trade directly to the trading wallet."
    assert c.get_bond(posted(direct_vm, c, loose, JAN25, direct_alice))["clause"] == REBATE


def test_post_refuses_a_sentence_the_baseline_does_not_show(direct_vm, direct_deploy, direct_alice):
    c = direct_deploy(CONTRACT)
    serve(direct_vm)
    direct_vm.sender, direct_vm.value = direct_alice, GEN
    with direct_vm.expect_revert("not on the baseline capture word for word"):
        c.post(FEES, CAP, NOV26, ENDS, STAKE)                    # by 2026-11 it says $1B / $25M
    with direct_vm.expect_revert("not on the baseline capture word for word"):
        c.post(FEES, CAP.replace("$25M", "$50M"), JAN25, ENDS, STAKE)
    with direct_vm.expect_revert("is HTTP 301, not a page"):     # a captured redirect
        c.post(REFERRALS, "Earn rewards by referring other traders to the exchange.", REDIRECT, ENDS, STAKE)
    serve(direct_vm, override={cdx(FEES, "20250125134441"): (200, {}, b"[]")})
    with direct_vm.expect_revert("no capture of this URL at 20250125134441"):
        c.post(FEES, CAP, "20250125134441", ENDS, STAKE)


def test_post_checks_its_arguments(direct_vm, direct_deploy, direct_alice):
    c = direct_deploy(CONTRACT)
    serve(direct_vm)
    direct_vm.sender, direct_vm.value = direct_alice, GEN
    for bad in ("2025012513444", "20251325134440", "abc", "18990101000000"):
        with direct_vm.expect_revert("14 digits"):
            c.post(FEES, CAP, bad, ENDS, STAKE)
    with direct_vm.expect_revert("must be http(s)"):
        c.post("ftp://example.com/terms", CAP, JAN25, ENDS, STAKE)
    with direct_vm.expect_revert("20 to 600 characters"):
        c.post(FEES, "Fees apply.", JAN25, ENDS, STAKE)
    with direct_vm.expect_revert("end must be in the future"):
        c.post(FEES, CAP, JAN25, int(NOW.timestamp()) - 1, STAKE)
    with direct_vm.expect_revert("end must be in the future"):
        c.post(FEES, CAP, JAN25, int(NOW.timestamp()) + 401 * 86400, STAKE)
    with direct_vm.expect_revert("at most the bond"):
        c.post(FEES, CAP, JAN25, ENDS, GEN + 1)
    direct_vm.value = 0
    with direct_vm.expect_revert("send the bond"):
        c.post(FEES, CAP, JAN25, ENDS, STAKE)


# ---------- challenges ----------

def test_word_for_word_holds_without_asking_a_model(direct_vm, direct_deploy, direct_alice, direct_bob):
    c = direct_deploy(CONTRACT)
    bid = posted(direct_vm, c, REBATE, JAN25, direct_alice)
    r = challenged(direct_vm, c, bid, NOV26, direct_bob)        # no model answer is mocked at all
    assert (r["how"], r["verdict"], r["broken"], r["paid_to_challenger"]) == ("code", "SAME", False, 0)
    assert direct_vm.run_validator() is True
    b = c.get_bond(bid)
    assert b["state"] == "active" and b["amount"] == GEN        # the stake went to the issuer
    assert b["challenges"][0]["digest"] == "47MR2Q4QMXYUNCHQ4YV4Y6HLBXDNIRKO"
    serve(direct_vm)
    direct_vm.sender, direct_vm.value = direct_bob, STAKE
    with direct_vm.expect_revert("already examined"):
        c.challenge(bid, NOV26)


def test_changed_referral_cap_breaks_the_bond(direct_vm, direct_deploy, direct_alice, direct_bob):
    c = direct_deploy(CONTRACT)
    bid = posted(direct_vm, c, CAP, JAN25, direct_alice)
    r = challenged(direct_vm, c, bid, JUN25, direct_bob, (JUN25, verdict("CHANGED", NEW_CAP)))
    assert (r["how"], r["verdict"], r["broken"]) == ("llm", "CHANGED", True)
    assert r["quote"] == NEW_CAP and r["paid_to_challenger"] == GEN + STAKE
    assert direct_vm.run_validator() is True
    s = c.status(bid)
    assert (s["state"], s["broken_by"], s["amount"]) == ("broken", JUN25, 0)
    serve(direct_vm)
    direct_vm.sender, direct_vm.value = direct_bob, STAKE
    with direct_vm.expect_revert("bond is broken"):
        c.challenge(bid, NOV26)
    direct_vm.sender, direct_vm.value = direct_alice, 0
    with direct_vm.expect_revert("bond is broken"):
        c.release(bid)


def test_removed_claim_sentence_breaks_the_bond(direct_vm, direct_deploy, direct_alice, direct_bob):
    c = direct_deploy(CONTRACT)
    bid = posted(direct_vm, c, CLAIM, APR26, direct_alice)
    r = challenged(direct_vm, c, bid, NOV26, direct_bob, (NOV26, verdict("REMOVED")))
    assert (r["how"], r["verdict"], r["broken"], r["quote"]) == ("llm", "REMOVED", True, "")
    assert direct_vm.run_validator() is True


def test_model_saying_same_keeps_it_and_a_validator_whose_model_disagrees_votes_no(
        direct_vm, direct_deploy, direct_alice, direct_bob):
    c = direct_deploy(CONTRACT)
    bid = posted(direct_vm, c, CAP, JAN25, direct_alice)
    r = challenged(direct_vm, c, bid, JUN25, direct_bob, (JUN25, verdict("SAME", NEW_CAP)))
    assert (r["verdict"], r["broken"], c.status(bid)["state"]) == ("SAME", False, "active")
    serve(direct_vm, (JUN25, verdict("CHANGED", NEW_CAP)))
    assert direct_vm.run_validator() is False
    serve(direct_vm, (JUN25, verdict("SAME", NEW_CAP)))
    assert direct_vm.run_validator() is True


def test_changed_and_removed_are_the_same_vote(direct_vm, direct_deploy, direct_alice, direct_bob):
    c = direct_deploy(CONTRACT)
    bid = posted(direct_vm, c, CLAIM, APR26, direct_alice)
    challenged(direct_vm, c, bid, NOV26, direct_bob, (NOV26, verdict("REMOVED")))
    serve(direct_vm, (NOV26, verdict("CHANGED", REBATE)))
    # this validator's model calls it CHANGED, quoting some sentence that is on the page:
    # broken either way, so it agrees
    assert direct_vm.run_validator() is True


def test_validator_refuses_a_lying_leader(direct_vm, direct_deploy, direct_alice, direct_bob):
    c = direct_deploy(CONTRACT)
    bid = posted(direct_vm, c, CAP, JAN25, direct_alice)
    challenged(direct_vm, c, bid, JUN25, direct_bob, (JUN25, verdict("CHANGED", NEW_CAP)))
    serve(direct_vm, (JUN25, verdict("CHANGED", NEW_CAP)))
    text_free = {"ts": JUN25, "digest": "32NRRSQN6OV27C6AZAMBGFDDYHS7OCEH", "status": 200, "how": "llm",
                 "verdict": "CHANGED", "broken": True, "quote": NEW_CAP, "text": ""}
    import hashlib
    sha = base64.b32encode(hashlib.sha1(PAGES[replay(JUN25)][1]).digest()).decode()
    honest = dict(text_free, sha1=sha, indexed=False)
    assert direct_vm.run_validator(leader_result=dict(honest)) is True
    for lie in ({"broken": False, "verdict": "SAME"},          # "it still holds"
                {"broken": False},
                {"sha1": "A" * 32},                             # read other bytes
                {"digest": "RTCZPBEFIVFOZCP7PN3L5VU4NWF5BO6G"},  # passed off the baseline as this capture
                {"indexed": True},
                {"ts": NOV26},
                {"how": "code", "verdict": "REMOVED"},          # claims code decided it
                {"quote": "Referral rewards apply for a user's first $5B in volume."},  # not on the page
                {"verdict": "REMOVED", "quote": NEW_CAP},
                {"verdict": "MAYBE"}):
        assert direct_vm.run_validator(leader_result=dict(honest, **lie)) is False, lie
    other = "Maker rebates are paid out continuously on each trade directly to the trading wallet."
    assert direct_vm.run_validator(leader_result=dict(honest, quote=other)) is True   # another real sentence
    assert direct_vm.run_validator(leader_result=dict(honest, verdict="REMOVED", quote="")) is True
    for junk in (None, "broken", 1, [], {}):
        assert direct_vm.run_validator(leader_result=junk) is False


def test_a_validator_that_read_other_bytes_votes_no(direct_vm, direct_deploy, direct_alice, direct_bob):
    c = direct_deploy(CONTRACT)
    bid = posted(direct_vm, c, REBATE, JAN25, direct_alice)
    challenged(direct_vm, c, bid, NOV26, direct_bob)
    memento, body = PAGES[replay(NOV26)]
    serve(direct_vm, override={replay(NOV26): (200, {"memento-datetime": memento.encode()}, body + b" ")})
    assert direct_vm.run_validator() is False


def test_nearest_capture_replayed_instead_is_refused(direct_vm, direct_deploy, direct_alice, direct_bob):
    c = direct_deploy(CONTRACT)
    bid = posted(direct_vm, c, REBATE, JAN25, direct_alice)
    _, body = PAGES[replay(NOV26)]
    wrong = {replay(NOV26): (200, {"memento-datetime": b"Tue, 24 Nov 2026 07:03:28 GMT"}, body)}
    serve(direct_vm, override=wrong)
    direct_vm.sender, direct_vm.value = direct_bob, STAKE
    with direct_vm.expect_revert("replayed the capture of 20261124070328, not 20261103020025"):
        c.challenge(bid, NOV26)
    challenged(direct_vm, c, bid, NOV26, direct_bob)                    # the Archive gets it right again
    err = Exception("[TRANSIENT] the archive replayed the capture of 20261124070328, not 20261103020025")
    assert direct_vm.run_validator(leader_error=err) is False         # this validator got the right capture
    serve(direct_vm, override=wrong)
    assert direct_vm.run_validator() is False                         # can't confirm what the leader read
    assert direct_vm.run_validator(leader_error=err) is True          # sees the same kind of problem
    assert direct_vm.run_validator(leader_error=Exception("[EXPECTED] bond is broken")) is False


def test_a_404_capture_is_removed_by_code(direct_vm, direct_deploy, direct_alice, direct_bob):
    # Synthetic: the page as if it had been deleted. The index line is shaped like the real
    # ones; the contract does not fetch the replay of a 404.
    c = direct_deploy(CONTRACT)
    bid = posted(direct_vm, c, REBATE, JAN25, direct_alice)
    ts = "20261201000000"
    gone = {cdx(FEES, ts): (200, {}, json.dumps([["timestamp", "original", "statuscode", "digest"],
                                                  [ts, FEES, "404", "5MADIKFKQ4JRWFJ7CORBGVOKJ4U3U3HM"]]).encode())}
    r = challenged(direct_vm, c, bid, ts, direct_bob, override=gone)
    assert (r["how"], r["verdict"], r["broken"]) == ("code", "REMOVED", True)
    assert direct_vm.run_validator() is True


def test_bad_model_answers_are_errors_not_verdicts(direct_vm, direct_deploy, direct_alice, direct_bob):
    c = direct_deploy(CONTRACT)
    bid = posted(direct_vm, c, CAP, JAN25, direct_alice)
    for reply, msg in (("I think it changed.", "expected JSON"),
                       (verdict("WEAKENED", NEW_CAP), "unknown verdict"),
                       (verdict("CHANGED", "Referral rewards apply for a user's first $5B."), "quote is not on the page"),
                       (verdict("SAME", ""), "quote is not on the page")):
        serve(direct_vm, (JUN25, reply))
        direct_vm.sender, direct_vm.value = direct_bob, STAKE
        with direct_vm.expect_revert(msg):
            c.challenge(bid, JUN25)
    assert c.get_bond(bid)["challenges"] == []                # nothing recorded, the capture can be retried


def test_challenge_window_and_stake(direct_vm, direct_deploy, direct_alice, direct_bob):
    c = direct_deploy(CONTRACT)
    then = datetime(2025, 2, 1, tzinfo=timezone.utc)
    ends = int(datetime(2025, 3, 1, tzinfo=timezone.utc).timestamp())
    bid = posted(direct_vm, c, CAP, JAN25, direct_alice, ends=ends, at=then)
    serve(direct_vm, at=then)
    direct_vm.sender, direct_vm.value = direct_bob, STAKE
    with direct_vm.expect_revert("dated after the bond's end"):          # June is past a March end
        c.challenge(bid, JUN25)
    with direct_vm.expect_revert("newer than the baseline"):
        c.challenge(bid, JAN25)
    with direct_vm.expect_revert("newer than the baseline"):
        c.challenge(bid, "20240101000000")
    direct_vm.value = STAKE - 1
    with direct_vm.expect_revert("exactly the challenge stake"):
        c.challenge(bid, "20250210000000")
    serve(direct_vm, at=datetime(2025, 3, 16, tzinfo=timezone.utc))      # end + 15 days
    direct_vm.sender, direct_vm.value = direct_bob, STAKE
    with direct_vm.expect_revert("challenge period is over"):
        c.challenge(bid, "20250210000000")
    with direct_vm.expect_revert("unknown bond"):
        c.status(5)


def test_release_after_the_grace_period_by_the_issuer_only(direct_vm, direct_deploy, direct_alice, direct_bob):
    c = direct_deploy(CONTRACT)
    bid = posted(direct_vm, c, REBATE, JAN25, direct_alice)
    challenged(direct_vm, c, bid, NOV26, direct_bob)                     # failed challenge
    direct_vm.sender, direct_vm.value = direct_alice, 0
    direct_vm.warp(datetime.fromtimestamp(ENDS + 13 * 86400, timezone.utc).isoformat())
    with direct_vm.expect_revert("open until 14 days after the end"):
        c.release(bid)
    direct_vm.warp(datetime.fromtimestamp(ENDS + 14 * 86400, timezone.utc).isoformat())
    direct_vm.sender = direct_bob
    with direct_vm.expect_revert("only the issuer"):
        c.release(bid)
    direct_vm.sender = direct_alice
    assert c.release(bid) == GEN
    assert c.status(bid)["state"] == "released"
    with direct_vm.expect_revert("bond is released"):
        c.release(bid)


def test_archive_trouble_is_transient_and_long_pages_are_refused(direct_vm, direct_deploy, direct_alice, direct_bob):
    c = direct_deploy(CONTRACT)
    bid = posted(direct_vm, c, REBATE, JAN25, direct_alice)
    offline = b"<html><head><title>Internet Archive: Temporarily Offline</title></head></html>"
    for override, msg in (({cdx(FEES, NOV26): (200, {}, offline)}, "[TRANSIENT] archive index did not answer with JSON"),
                          ({cdx(FEES, NOV26): (503, {}, b"")}, "[TRANSIENT] archive index returned HTTP 503"),
                          ({replay(NOV26): (502, {}, b"")}, "[TRANSIENT] archive replay returned HTTP 502")):
        serve(direct_vm, override=override)
        direct_vm.sender, direct_vm.value = direct_bob, STAKE
        with direct_vm.expect_revert(msg):
            c.challenge(bid, NOV26)
    memento, body = PAGES[replay(NOV26)]
    huge = body.replace(b"</body>", b"<p>" + b"padding words " * 5000 + b"</p></body>")
    serve(direct_vm, override={replay(NOV26): (200, {"memento-datetime": memento.encode()}, huge)})
    direct_vm.sender, direct_vm.value = direct_bob, STAKE
    with direct_vm.expect_revert("more than 60000 characters"):
        c.challenge(bid, NOV26)
    two = json.dumps([["timestamp", "original", "statuscode", "digest"],
                      [NOV26, FEES, "200", "47MR2Q4QMXYUNCHQ4YV4Y6HLBXDNIRKO"],
                      [NOV26, FEES, "200", "IYYRRAQKQRJMTOBDBDNDGUBDEE7LWXAF"]]).encode()
    serve(direct_vm, override={cdx(FEES, NOV26): (200, {}, two)})
    direct_vm.sender, direct_vm.value = direct_bob, STAKE
    with direct_vm.expect_revert("lists different captures"):
        c.challenge(bid, NOV26)
