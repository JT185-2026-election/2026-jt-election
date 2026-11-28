#!/usr/bin/env python3
"""Fetch + build the 2026 local election dataset from the CEC results site.

Usage
    python3 scraper/cec.py fetch [--refresh]   # download result pages into data/raw (cached)
    python3 scraper/cec.py build               # parse data/raw -> web/data/*.json
    python3 scraper/cec.py all [--refresh]
    python3 scraper/cec.py gentle [hours]      # slow resume when CEC is throttling, then build

Prerequisite: data/links.json, produced by scraper/enumerate.html (CEC's own
tree engine; see README.md).
"""
import json
import os
import re
import sys
import time
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from html.parser import HTMLParser

BASE = "https://vote.cec.gov.tw/2026-local/zh-TW/"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "data", "raw")
OUT = os.path.join(ROOT, "web", "data")
UA = "Mozilla/5.0 (election-analysis; static snapshot)"

ELECTIONS = {"pbd0": "mayor", "qbd0": "council", "Gfd0": "township", "Ifd0": "rep", "Osd0": "village"}

# ---------------------------------------------------------------- selection


def load_links():
    with open(os.path.join(ROOT, "data", "links.json"), encoding="utf-8") as f:
        return json.load(f)


_SINGLE_REP = None


def single_rep_overviews():
    """Constituency-level turnout pages for townships that have no township-level page."""
    global _SINGLE_REP
    if _SINGLE_REP is None:
        links = [o for o in load_links() if o["e"] == "Ifd0" and o["m"] == "f000"]
        has_d = {tuple(o["ids"][:2]) for o in links if "D" in o["tags"]}
        _SINGLE_REP = {o["link"] for o in links if "Y" in o["tags"] and tuple(o["ids"][:2]) not in has_d}
    return _SINGLE_REP


def wanted(o):
    """Which CEC pages we need (≈12.8k of 21k)."""
    e, m, tags, pre = o["e"], o["m"], set(o["tags"]), o["link"].split("/")[0]
    if m == "c000":  # candidate votes
        if e == "pbd0":
            return True  # county + district breakdown (map)
        if e == "qbd0":
            return True  # constituency + district breakdown
        if e == "Gfd0":
            return "D" in tags
        if e == "Ifd0":
            return "Y" in tags
        if e == "Osd0":
            return "V" in tags
    if m == "f000":  # turnout overview; parent pages list children as rows
        if e in ("pbd0", "Gfd0"):
            return "C" in tags
        if e == "qbd0":
            return "C" in tags or "Y" in tags
        if e == "Ifd0":
            return "D" in tags or o["link"] in single_rep_overviews()
        if e == "Osd0":
            return "D" in tags
    return False


def raw_path(link):
    return os.path.join(RAW, link)


# ---------------------------------------------------------------- fetch


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    # CEC's CDN answers 307 -> portal home when the origin is busy; treat as retryable.
    def redirect_request(self, *a, **kw):
        return None


_opener = urllib.request.build_opener(_NoRedirect)


def is_valid(p):
    if not os.path.exists(p) or os.path.getsize(p) < 200:
        return False
    with open(p, encoding="utf-8", errors="ignore") as f:
        return "vote-table-content" in f.read()


def fetch_one(link, refresh=False, tries=6):
    p = raw_path(link)
    if not refresh and is_valid(p):
        return link, "cached"
    os.makedirs(os.path.dirname(p), exist_ok=True)
    err = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(BASE + link, headers={"User-Agent": UA, "Referer": BASE + "indexP.html"})
            with _opener.open(req, timeout=30) as r:
                body = r.read()
            if b"vote-table-content" not in body:
                raise ValueError("not a result page")
            with open(p, "wb") as f:
                f.write(body)
            return link, "ok"
        except Exception as ex:  # noqa: BLE001  (HTTPError 307, timeouts, portal page)
            err = ex
            time.sleep(min(2 ** attempt, 20))
    if os.path.exists(p) and not is_valid(p):
        os.remove(p)
    return link, f"fail {err}"


def cmd_gentle(max_hours=3.0, pause=1.0, cooldown=300):
    """One request at a time; on repeated refusals, wait `cooldown` seconds.

    For when CEC's CDN is throttling (307 -> portal). Stops after max_hours.
    """
    todo = [o["link"] for o in load_links() if wanted(o) and not is_valid(raw_path(o["link"]))]
    # race pages first (they matter most), then turnout/breakdown pages
    todo.sort(key=lambda l: (l.split("/")[0] in ("ST", "SR", "SV", "SD", "SC"), l))
    print(f"{len(todo)} pages missing", flush=True)
    t_end = time.time() + max_hours * 3600
    streak = done = 0
    while todo and time.time() < t_end:
        link = todo[0]
        _, s = fetch_one(link, tries=1)
        if s == "ok":
            todo.pop(0)
            done += 1
            streak = 0
            if done % 200 == 0:
                print(f"  {done} fetched, {len(todo)} left", flush=True)
            time.sleep(pause)
        else:
            streak += 1
            if streak >= 5:
                print(f"  blocked ({s[:40]}); cooling down {cooldown}s, {len(todo)} left", flush=True)
                time.sleep(cooldown)
                streak = 0
            else:
                todo.append(todo.pop(0))  # try another page
                time.sleep(pause * 3)
    print(f"gentle done: {done} fetched, {len(todo)} still missing", flush=True)


def cmd_fetch(refresh=False, workers=4):
    links = [o["link"] for o in load_links() if wanted(o)]
    print(f"{len(links)} pages wanted")
    stat = Counter()
    t0 = time.time()
    with ThreadPoolExecutor(workers) as ex:
        futs = [ex.submit(fetch_one, l, refresh) for l in links]
        for i, fu in enumerate(as_completed(futs), 1):
            link, s = fu.result()
            stat[s.split()[0]] += 1
            if s.startswith("fail"):
                print("  ", link, s)
            if i % 1000 == 0:
                print(f"  {i}/{len(links)} {dict(stat)} {time.time()-t0:.0f}s")
    print("fetch done", dict(stat), f"{time.time()-t0:.0f}s")


# ---------------------------------------------------------------- parse


class PageParser(HTMLParser):
    """Extracts title, subtitle bullets, data time and the result table."""

    def __init__(self):
        super().__init__()
        self.title = ""
        self.bullets = []
        self.time = ""
        self.head, self.rows = [], []
        self._in = None
        self._cell = None
        self._row = None
        self._b = False
        self._bullet = None
        self._span = False
        self._table = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "b":
            self._b = True
        elif tag == "div" and "bullet" in (a.get("class") or ""):
            self._bullet = ""
        elif tag == "table" and "tablesaw" in (a.get("class") or ""):
            self._table = 1
        elif tag == "table" and self._table:
            self._table += 1
        elif self._table == 1 and tag == "tr":
            self._row = []
        elif self._table == 1 and tag in ("td", "th"):
            self._cell = ""
        elif tag == "span":
            self._span = True

    def handle_endtag(self, tag):
        if tag == "b":
            self._b = False
        elif tag == "div" and self._bullet is not None:
            self.bullets.append(self._bullet.strip())
            self._bullet = None
        elif tag == "table" and self._table:
            self._table -= 1
        elif self._table == 1 and tag in ("td", "th") and self._cell is not None:
            self._row.append(re.sub(r"\s+", " ", self._cell).strip())
            self._cell = None
        elif self._table == 1 and tag == "tr" and self._row is not None:
            if self._row and not self.head:
                self.head = self._row
            elif self._row:
                self.rows.append(self._row)
            self._row = None
        elif tag == "span":
            self._span = False

    def handle_data(self, d):
        if self._b and not self.title:
            self.title = d.strip()
        if self._bullet is not None:
            self._bullet += d
        if self._cell is not None:
            self._cell += d
        if self._span and "資料時間" in d:
            self.time = d.replace("資料時間:", "").replace("\xa0", " ").strip()


def parse(link):
    p = raw_path(link)
    if not is_valid(p):
        return None
    with open(p, encoding="utf-8") as f:
        pp = PageParser()
        pp.feed(f.read())
    info = {}
    for b in pp.bullets:
        if ":" in b:
            k, v = b.split(":", 1)
            info[k.strip()] = v.strip()
    return {"title": pp.title, "info": info, "time": pp.time, "head": pp.head, "rows": pp.rows}


def num(s):
    s = (s or "").replace(",", "").strip()
    if not s or s in ("-",):
        return 0
    try:
        return float(s) if "." in s else int(s)
    except ValueError:
        return 0


PARTY_ALIAS = {"無黨籍及未經政黨推薦": "無黨籍"}
# CEC electmark legend: ◎ 當選, ● 婦女應當選, - 排擠, ? 同票待抽籤, ＜ 未達最低當選票數
MARKS = {"●": "婦女保障", "-": "排擠", "?": "同票抽籤", "＜": "未達最低票"}


def cands_of(pg):
    if not pg:
        return []
    h = pg["head"]
    ix = {k: h.index(k) for k in h}
    out = []
    for r in pg["rows"]:
        if len(r) < len(h):
            continue
        mark = r[ix["註記"]]
        party = r[ix["推薦之政黨"]] if "推薦之政黨" in ix else ""
        out.append({
            "no": num(r[ix["號次"]]),
            "name": r[ix["姓名"]],
            "sex": r[ix["性別"]] if "性別" in ix else "",
            "votes": num(r[ix["得票數"]]),
            "pct": num(r[ix["得票率%"]]),
            "party": PARTY_ALIAS.get(party, party),
            "elected": "◎" in mark or "●" in mark,
            "mark": MARKS.get(mark, mark if mark not in ("◎",) else ""),
        })
    return out


def overview_rows(pg):
    """選舉概況 table -> {label: turnout dict}."""
    out = {}
    if not pg:
        return out
    h = pg["head"]
    for r in pg["rows"]:
        d = dict(zip(h, r))
        label = r[0]
        out[label] = {
            "electors": num(d.get("選舉人數")),
            "ballots": num(d.get("投票數")),
            "valid": num(d.get("有效票數")),
            "invalid": num(d.get("無效票數")),
            "turnout": num(d.get("投票率%")),
        }
    return out


def code17(link):
    return link.split("/")[1].replace(".html", "")


# ---------------------------------------------------------------- build


def cmd_build():
    links = load_links()
    by = defaultdict(list)
    for o in links:
        by[(o["e"], o["m"])].append(o)
    os.makedirs(OUT, exist_ok=True)
    data_times = Counter()
    parties = Counter()

    missing = Counter()

    def pg(o, top=False):
        r = parse(o["link"])
        if r and r["time"]:
            data_times[r["time"]] += 1
        if r is None:
            missing[o["link"].split("/")[0] + (" (race)" if top else "")] += 1
        return r

    # --- counties (from mayor C nodes)
    counties = []
    ctype = {}
    for o in by[("pbd0", "c000")]:
        if "C" in o["tags"]:
            kind = "CM" if "CM" in o["tags"] else ("CI" if "CI" in o["tags"] else "CO")
            code = code17(o["link"])[:5]
            counties.append({"code": code, "name": o["names"][0], "kind": kind})
            ctype[o["names"][0]] = code
    cname = {c["code"]: c["name"] for c in counties}

    # turnout tables (county-level pages list district rows)
    def ov_map(e):
        m = {}
        for o in by[(e, "f000")]:
            if "C" in o["tags"] or "D" in o["tags"] or "Y" in o["tags"]:
                if os.path.exists(raw_path(o["link"])):
                    m[code17(o["link"])] = (o, overview_rows(pg(o)))
        return m

    # --- 1. mayor
    ov = ov_map("pbd0")
    mayor = []
    dist_rows = defaultdict(list)
    for o in by[("pbd0", "c000")]:
        if "D" in o["tags"]:
            dist_rows[code17(o["link"])[:5]].append(o)
    for o in by[("pbd0", "c000")]:
        if "C" not in o["tags"]:
            continue
        c = code17(o["link"])
        p = pg(o, top=True)
        if p is None:
            continue
        cands = cands_of(p)
        for x in cands:
            parties[x["party"]] += 1
        sc = ov.get(c, (None, {}))[1]
        districts = []
        for d in dist_rows[c[:5]]:
            dp = pg(d)
            dc = cands_of(dp)
            dname = d["names"][-1]
            districts.append({
                "code": code17(d["link"])[7:10],
                "name": dname,
                "votes": [x["votes"] for x in dc],
                "turnout": sc.get(dname),
            })
        mayor.append({
            "county": c[:5], "name": o["names"][0], "seats": num(p["info"].get("應選人數")),
            "cands": cands, "turnout": sc.get("總計"), "districts": districts,
        })

    # --- 2. council
    ov = ov_map("qbd0")
    council = []
    cdist = defaultdict(list)
    for o in by[("qbd0", "c000")]:
        if "D" in o["tags"]:
            cdist[tuple(o["ids"][:2])].append(o)
    for o in by[("qbd0", "c000")]:
        if "Y" not in o["tags"]:
            continue
        c = code17(o["link"])
        pre = o["link"].split("/")[0]
        p = pg(o, top=True)
        if p is None:
            continue
        cands = cands_of(p)
        for x in cands:
            parties[x["party"]] += 1
        st = next((v for k, v in ov.items() if k[:5] == c[:5] and "C" in v[0]["tags"]), (None, {}))[1]
        sty = ov.get(c, (None, {}))[1]
        label = o["names"][-1]
        dl = []
        for d in cdist[tuple(o["ids"][:2])]:
            dc = cands_of(pg(d))
            dl.append({"code": code17(d["link"])[7:10], "name": d["names"][-1],
                       "votes": [x["votes"] for x in dc], "turnout": sty.get(d["names"][-1])})
        council.append({
            "county": c[:5], "y": c[5:7], "label": label,
            "kind": {"T1": "general", "T2": "plain", "T3": "mountain"}[pre],
            "seats": num(p["info"].get("應選人數")), "women": num(p["info"].get("婦女應當選名額")),
            "cands": cands, "districts": dl,
            "turnout": sty.get("總計") or st.get(label),
        })

    # --- 3. township mayors
    ov = ov_map("Gfd0")
    township = []
    for o in by[("Gfd0", "c000")]:
        if "D" not in o["tags"]:
            continue
        c = code17(o["link"])
        p = pg(o, top=True)
        if p is None:
            continue
        cands = cands_of(p)
        for x in cands:
            parties[x["party"]] += 1
        sd = next((v for k, v in ov.items() if k[:5] == c[:5] and "C" in v[0]["tags"]), (None, {}))[1]
        township.append({"county": c[:5], "code": c[7:10], "name": o["names"][-1],
                         "indig": next(x["kind"] for x in counties if x["code"] == c[:5]) == "CM",
                         "seats": num(p["info"].get("應選人數")), "cands": cands,
                         "turnout": sd.get(o["names"][-1])})

    # --- 4. township representatives
    ov = ov_map("Ifd0")
    rep = []
    for o in by[("Ifd0", "c000")]:
        if "Y" not in o["tags"]:
            continue
        c = code17(o["link"])
        pre = o["link"].split("/")[0]
        p = pg(o, top=True)
        if p is None:
            continue
        cands = cands_of(p)
        for x in cands:
            parties[x["party"]] += 1
        dcode = c[7:10]
        sr = next((v for k, v in ov.items() if k[:5] == c[:5] and k[7:10] == dcode and "D" in v[0]["tags"]), (None, {}))[1]
        if not sr:  # single-constituency townships only publish the constituency-level page
            sr = ov.get(c, (None, {}))[1]
        label = o["names"][-1]
        rep.append({"county": c[:5], "code": dcode, "dname": o["names"][1] if len(o["names"]) > 2 else o["names"][-1],
                    "y": c[5:7], "label": label,
                    "kind": {"T4": "general", "T5": "plain", "T6": "mountain"}.get(pre, "general"),
                    "seats": num(p["info"].get("應選人數")), "women": num(p["info"].get("婦女應當選名額")),
                    "cands": cands, "turnout": sr.get(label) or sr.get("總計")})

    # --- 5. village chiefs (compact)
    ov = ov_map("Osd0")
    sv = {k[:10]: v[1] for k, v in ov.items() if "D" in v[0]["tags"]}
    village = []
    for o in by[("Osd0", "c000")]:
        c = code17(o["link"])
        p = pg(o, top=True)
        if p is None:
            continue
        cands = cands_of(p)
        for x in cands:
            parties[x["party"]] += 1
        t = sv.get(c[:10], {}).get(o["names"][-1])
        village.append({"county": c[:5], "code": c[7:10], "dname": o["names"][1], "v": c[10:13],
                        "name": o["names"][-1], "seats": num(p["info"].get("應選人數")) or 1,
                        "cands": cands, "turnout": t})

    # ---------------- compact & write
    plist = [p for p, _ in parties.most_common()]
    pidx = {p: i for i, p in enumerate(plist)}

    def pack_c(cs):
        # [no, name, sex(0=男,1=女), votes, pct, partyIdx, elected(1/0), mark]
        return [[x["no"], x["name"], 1 if x["sex"] == "女" else 0, x["votes"], x["pct"],
                 pidx[x["party"]], 1 if x["elected"] else 0] + ([x["mark"]] if x["mark"] else [])
                for x in cs]

    def pack_t(t):
        return [t["electors"], t["ballots"], t["valid"], t["invalid"], t["turnout"]] if t else None

    def dump(name, obj):
        with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        print(f"  {name}: {os.path.getsize(os.path.join(OUT, name))/1024:.0f} KB")

    for coll in (mayor, council, township, rep, village):
        for r in coll:
            r["cands"] = pack_c(r["cands"])
            r["turnout"] = pack_t(r.get("turnout"))
            for d in r.get("districts", []):
                d["turnout"] = pack_t(d.get("turnout"))

    # district names lookup (code -> name) per county for maps / labels
    dnames = defaultdict(dict)
    for o in links:
        if o["e"] == "Osd0" and o["m"] == "c000":
            c = code17(o["link"])
            dnames[c[:5]][c[7:10]] = o["names"][1]
    for t in township:
        dnames[t["county"]][t["code"]] = t["name"]

    tm = data_times.most_common(1)[0][0] if data_times else ""
    tops = {"pbd0": ("C",), "qbd0": ("Y",), "Gfd0": ("D",), "Ifd0": ("Y",), "Osd0": ("V",)}
    expected = {ELECTIONS[e]: sum(1 for o in by[(e, "c000")] if set(o["tags"]) & set(t)) for e, t in tops.items()}
    # expected race counts per town / county, so the site can compare only fully-loaded areas
    exp_town = {}
    for e in ("Gfd0", "Ifd0", "Osd0"):
        t = Counter()
        for o in by[(e, "c000")]:
            if set(o["tags"]) & set(tops[e]):
                c = code17(o["link"])
                t[c[:5] + c[7:10]] += 1
        exp_town[ELECTIONS[e]] = dict(t)
    exp_county = {"council": dict(Counter(code17(o["link"])[:5] for o in by[("qbd0", "c000")] if "Y" in o["tags"]))}
    meta = {
        "title": "115年地方公職人員選舉", "electionDate": "2026-11-28", "dataTime": tm,
        "builtAt": time.strftime("%Y-%m-%d %H:%M"), "source": BASE + "indexP.html",
        "parties": plist, "counties": counties, "districts": dnames,
        "candFields": ["no", "name", "female", "votes", "pct", "party", "elected", "mark"],
        "turnoutFields": ["electors", "ballots", "valid", "invalid", "turnout"],
        "missing": {k: v for k, v in missing.items()},
        "expected": expected, "expectedTown": exp_town, "expectedCounty": exp_county,
        "counts": {"mayor": len(mayor), "council": len(council), "township": len(township),
                   "rep": len(rep), "village": len(village)},
    }
    dump("meta.json", meta)
    dump("mayor.json", mayor)
    dump("council.json", council)
    dump("township.json", township)
    dump("rep.json", rep)
    dump("village.json", village)
    print("data time:", dict(data_times.most_common(3)))
    if missing:
        print("MISSING pages (re-run fetch):", dict(missing))
    meta_missing = sum(v for k, v in missing.items() if k.endswith("(race)"))
    if meta_missing:
        print(f"  -> {meta_missing} races omitted from output")


if __name__ == "__main__":
    args = sys.argv[1:] or ["all"]
    refresh = "--refresh" in args
    if args[0] in ("fetch", "all"):
        cmd_fetch(refresh)
    if args[0] == "gentle":
        cmd_gentle(float(args[1]) if len(args) > 1 else 3.0)
    if args[0] in ("build", "all", "gentle"):
        cmd_build()
