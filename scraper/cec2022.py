#!/usr/bin/env python3
"""Build 2022 (111年) local-election data from CEC's official open-data database.

Source: https://data.cec.gov.tw/選舉資料庫/votedata.zip
        -> voteData/2022-111年地方公職人員選舉/  and  2022年_嘉義市長重行選舉/
Extracted CSVs live in data/cec2022/ (see README). Output: web/data/2022/*.json,
same schema as the 2026 files produced by cec.py.

    python3 scraper/cec2022.py
"""
import csv
import json
import os
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "cec2022")
OUT = os.path.join(ROOT, "web", "data", "2022")
PARTY_ALIAS = {"無黨籍及未經政黨推薦": "無黨籍", "無": "無黨籍"}


def rows(path):
    with open(path, encoding="utf-8-sig") as f:
        for r in csv.reader(f):
            if r:
                yield [x.strip() for x in r]


def num(s):
    s = (s or "").replace(",", "").replace("%", "").strip()
    try:
        return float(s) if "." in s else int(s)
    except ValueError:
        return 0


def load_folder(folder):
    """Return (base names, candidates, tickets, profile) for one CEC folder."""
    p = lambda n: os.path.join(SRC, folder, n)
    party = {r[0]: PARTY_ALIAS.get(r[1], r[1]) for r in rows(p("elpaty.csv"))}
    base = {tuple(r[:5]): r[5] for r in rows(p("elbase.csv"))}
    cand = defaultdict(list)  # race key (5 codes) -> candidates
    for r in rows(p("elcand.csv")):
        cand[tuple(r[:5])].append({
            "no": num(r[5]), "name": r[6], "party": party.get(r[7], r[7]),
            "female": r[8] == "2", "incumbent": r[13] == "Y", "elected": r[14] in ("*", "!"),
            "mark": {"!": "婦女保障", "?": "同票抽籤"}.get(r[14], ""),
        })
    tks = {}  # (key5, station) -> {no: (votes, pct)}
    for r in rows(p("elctks.csv")):
        if r[5] != "0000":
            continue
        tks.setdefault(tuple(r[:5]), {})[num(r[6])] = (num(r[7]), num(r[8]))
    prof = {}
    for r in rows(p("elprof.csv")):
        if r[5] != "0000":
            continue
        # elprof: 6 有效票, 7 無效票, 8 投票數, 9 選舉人數 (turnout derived; col 18 is the official %)
        electors, ballots = num(r[9]), num(r[8])
        prof[tuple(r[:5])] = [electors, ballots, num(r[6]), num(r[7]), round(ballots / electors * 100, 2) if electors else 0]
    return base, cand, tks, prof


def merge(*folders):
    out = [dict(), defaultdict(list), dict(), dict()]
    for fo in folders:
        if not os.path.exists(os.path.join(SRC, fo, "elcand.csv")):
            continue
        b, c, t, pr = load_folder(fo)
        out[0].update(b)
        for k, v in c.items():
            if k not in out[1]:
                out[1][k] = v
        out[2].update(t)
        out[3].update(pr)
    return out


PARTIES = Counter()


def finish(key, cands, tks):
    votes = tks.get(key, {})
    cs = []
    for c in cands:
        v, pc = votes.get(c["no"], (0, 0))
        cs.append([c["no"], c["name"], 1 if c["female"] else 0, v, pc, c["party"], 1 if c["elected"] else 0, c["mark"], 1 if c["incumbent"] else 0])
        PARTIES[c["party"]] += 1
    return sorted(cs, key=lambda x: x[0])


def districts_of(key, base, tks, prof, cands):
    """District (鄉鎮市區) breakdown rows under a county-wide or constituency race."""
    prv, city, area = key[:3]
    out = []
    for k, name in base.items():
        if k[0] == prv and k[1] == city and k[2] == area and k[3] != "000" and k[4] == "0000" and k in tks:
            out.append({"code": k[3], "name": name,
                        "votes": [tks[k].get(c["no"], (0, 0))[0] for c in sorted(cands, key=lambda c: c["no"])],
                        "turnout": prof.get(k)})
    return sorted(out, key=lambda d: d["code"])


def county(k):
    return k[0] + k[1]


def build():
    os.makedirs(OUT, exist_ok=True)
    cname = {}

    # --- mayor
    base, cand, tks, prof = merge("C1/city", "C1/prv")
    for k, n in base.items():
        if k[2:] == ("00", "000", "0000") and k[0] != "00":
            cname[county(k)] = n
    mayor = []
    for k, cs in cand.items():
        mayor.append({"county": county(k), "name": cname.get(county(k), base.get(k, "")), "seats": 1,
                      "cands": finish(k, cs, tks), "turnout": prof.get(k),
                      "districts": districts_of(k, base, tks, prof, cs)})
    # Chiayi City mayor election was postponed to 2022-12-18 (separate file layout)
    if not any(m["county"] == "10020" for m in mayor):
        cl = list(rows(os.path.join(SRC, "C1_chiayi", "cand.csv")))[1:]
        pr = list(rows(os.path.join(SRC, "C1_chiayi", "prof.csv")))
        n = len(cl)
        tot = [0] * n
        dist = defaultdict(lambda: [0] * (n + 5))
        valid = invalid = ballots = electors = 0
        for r in pr[1:]:
            vals = [num(x) for x in r[3:3 + n]]
            for i, v in enumerate(vals):
                tot[i] += v
            valid += num(r[3 + n]); invalid += num(r[4 + n]); ballots += num(r[5 + n]); electors += num(r[9 + n])
            d = dist[r[0]]
            for i, v in enumerate(vals):
                d[i] += v
            d[n] += num(r[3 + n]); d[n + 1] += num(r[4 + n]); d[n + 2] += num(r[5 + n]); d[n + 3] += num(r[9 + n])
        s = sum(tot)
        win = max(range(n), key=lambda i: tot[i])
        cs = []
        for i, r in enumerate(cl):
            p = PARTY_ALIAS.get(r[2], r[2])
            PARTIES[p] += 1
            cs.append([num(r[0]), r[1], 0, tot[i], round(tot[i] / s * 100, 2), p, 1 if i == win else 0, "", 0])
        dcode = {"東區": "010", "西區": "020"}
        mayor.append({"county": "10020", "name": "嘉義市", "seats": 1, "cands": cs,
                      "turnout": [electors, ballots, valid, invalid, round(ballots / electors * 100, 2)],
                      "note": "2022-12-18 重行選舉",
                      "districts": [{"code": dcode.get(k, k), "name": k, "votes": v[:n],
                                     "turnout": [v[n + 3], v[n + 2], v[n], v[n + 1], round(v[n + 2] / v[n + 3] * 100, 2)]}
                                    for k, v in dist.items()]})

    # --- council
    council = []
    for kind, fo in (("general", "T1"), ("plain", "T2"), ("mountain", "T3")):
        base, cand, tks, prof = merge(f"{fo}/city", f"{fo}/prv")
        suffix = {"general": "", "plain": "(平地原住民)", "mountain": "(山地原住民)"}[kind]
        for k, cs in cand.items():
            council.append({"county": county(k), "y": k[2], "label": f"第{int(k[2])}選舉區{suffix}", "kind": kind,
                            "seats": sum(1 for c in cs if c["elected"]), "cands": finish(k, cs, tks),
                            "districts": districts_of(k, base, tks, prof, cs), "turnout": prof.get(k)})

    # --- township mayors (+ indigenous district chiefs)
    township = []
    for fo in ("D1", "D2"):
        base, cand, tks, prof = merge(fo)
        for k, cs in cand.items():
            township.append({"county": county(k), "code": k[3], "name": base.get((k[0], k[1], "00", k[3], "0000")) or base.get(k, ""),
                             "seats": 1, "cands": finish(k, cs, tks), "turnout": prof.get(k)})

    # --- representatives
    rep = []
    for kind, fo in (("general", "R1"), ("plain", "R2"), ("mountain", "R3")):
        base, cand, tks, prof = merge(fo)
        for k, cs in cand.items():
            dname = base.get((k[0], k[1], "00", k[3], "0000")) or next((v for kk, v in base.items() if kk[:2] == k[:2] and kk[3] == k[3] and kk[4] == "0000"), "")
            rep.append({"county": county(k), "code": k[3], "dname": dname, "y": k[2],
                        "label": f"第{int(k[2])}選舉區" + {"general": "", "plain": "(平地原住民)", "mountain": "(山地原住民)"}[kind],
                        "kind": kind, "seats": sum(1 for c in cs if c["elected"]), "cands": finish(k, cs, tks),
                        "turnout": prof.get(k)})

    # --- village chiefs
    base, cand, tks, prof = merge("V1")
    village = []
    for k, cs in cand.items():
        village.append({"county": county(k), "code": k[3], "dname": base.get((k[0], k[1], "00", k[3], "0000"), ""),
                        "v": k[4][-3:], "name": base.get(k, ""), "seats": 1, "cands": finish(k, cs, tks),
                        "turnout": prof.get(k)})

    plist = [p for p, _ in PARTIES.most_common()]
    pidx = {p: i for i, p in enumerate(plist)}
    for coll in (mayor, council, township, rep, village):
        for r in coll:
            for c in r["cands"]:
                c[5] = pidx[c[5]]
                if not c[8]:
                    c.pop()  # incumbent flag only when set
                    if not c[7]:
                        c.pop()  # mark only when set

    def dump(name, obj):
        with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        print(f"  2022/{name}: {os.path.getsize(os.path.join(OUT, name))/1024:.0f} KB, {len(obj) if isinstance(obj, list) else ''}")

    meta = {"title": "111年地方公職人員選舉", "electionDate": "2022-11-26", "parties": plist,
            "source": "https://data.cec.gov.tw/選舉資料庫/votedata.zip",
            "candFields": ["no", "name", "female", "votes", "pct", "party", "elected", "mark", "incumbent"],
            "counts": {"mayor": len(mayor), "council": len(council), "township": len(township), "rep": len(rep), "village": len(village)}}
    dump("meta.json", meta)
    for n, o in (("mayor", mayor), ("council", council), ("township", township), ("rep", rep), ("village", village)):
        dump(f"{n}.json", o)


if __name__ == "__main__":
    build()
