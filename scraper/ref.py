#!/usr/bin/env python3
"""Fetch the 2026 national referendum results (CEC) -> web/data/referendum.json.

    python3 scraper/ref.py

Only the national page, the 22 county pages and the question text are needed.
Raw pages are not kept; the CDN's redirect-to-portal response is treated as a failure.
"""
import json
import os
import re
import time
import urllib.request
from html.parser import HTMLParser

BASE = "https://vote.cec.gov.tw/2026-ref/zh-TW/F1/"
SOURCE = "https://vote.cec.gov.tw/2026-ref/zh-TW/indexP.html"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "data", "referendum.json")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **kw):
        return None


_opener = urllib.request.build_opener(_NoRedirect)


def fetch(name, must_contain, tries=6):
    err = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(BASE + name, headers={"User-Agent": "Mozilla/5.0 (election-analysis)"})
            with _opener.open(req, timeout=30) as r:
                body = r.read().decode("utf-8")
            if must_contain not in body:
                raise ValueError("unexpected page")
            return body
        except Exception as ex:  # noqa: BLE001
            err = ex
            time.sleep(min(2 ** attempt, 20))
    raise SystemExit(f"cannot fetch {name}: {err}")


class _Text(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_data(self, d):
        if d.strip():
            self.parts.append(d.strip())


def text_of(body):
    p = _Text()
    p.feed(body)
    return re.sub(r"\s+", " ", " ".join(p.parts))


def parse_result(body):
    t = text_of(body)

    def pair(labels, n):
        # labels appear as a header row, followed by the same number of values
        m = re.search(re.escape(labels) + r"\s+" + r"\s+".join([r"([\d,.]+)"] * n), t)
        if not m:
            raise SystemExit(f"layout changed, cannot find: {labels}")
        return [float(x.replace(",", "")) if "." in x else int(x.replace(",", "")) for x in m.groups()]

    yes, no = pair("同意票數 不同意票數", 2)
    valid, invalid, ballots = pair("有效票數 無效票數 投票數", 3)
    _, turnout = pair("已完成投票所投票權人數 已完成投票所投票率%", 2)
    electors, yes_of_electors = pair("投票權人總數 有效同意票數對投票權人總數百分比%", 2)
    if yes + no != valid or valid + invalid != ballots:
        raise SystemExit("totals do not add up")
    passed = re.search(r"投票結果:\s*(通過|不通過)", t)
    stations = re.search(r"已送投票所數/總投票所數:\s*(\d+)/(\d+)", t)
    when = re.search(r"資料時間:\s*([\d/]+ [\d:]+)", t)
    return {
        "yes": yes, "no": no, "valid": valid, "invalid": invalid, "ballots": ballots,
        "electors": electors, "turnout": turnout, "yesOfElectors": yes_of_electors,
        "passed": passed.group(1) if passed else None,
        "stations": [int(stations.group(1)), int(stations.group(2))] if stations else None,
        "time": when.group(1) if when else "",
    }


def main():
    with open(os.path.join(ROOT, "web", "data", "meta.json"), encoding="utf-8") as f:
        counties = json.load(f)["counties"]
    q = text_of(fetch("question.html", "公民投票"))
    m = re.search(r"主文\s*(你是否.+?[？?])", q)
    if not m:
        raise SystemExit("cannot find the referendum question")
    national = parse_result(fetch("00000000000000000.html", "同意票數"))
    rows = []
    for c in counties:
        r = parse_result(fetch(f"{c['code']}000000000000.html", "同意票數"))
        r["county"], r["name"] = c["code"], c["name"]
        r.pop("passed")  # the legal outcome is decided nationally, not per county
        rows.append(r)
        time.sleep(0.8)
    for k in ("yes", "no", "invalid", "electors"):
        total = sum(r[k] for r in rows)
        if total != national[k]:
            raise SystemExit(f"county sum of {k} ({total}) != national ({national[k]})")
    data = {"no": 22, "question": m.group(1), "source": SOURCE, "national": national, "counties": rows}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"ok: {len(rows)} counties, national yes {national['yes']:,} / no {national['no']:,} -> {national['passed']}")


if __name__ == "__main__":
    main()
