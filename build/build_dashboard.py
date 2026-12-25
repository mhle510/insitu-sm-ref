#!/usr/bin/env python3
"""
Build the data files of the ISMN reference soil moisture dashboard.

Reads the ismn_ref product (and, optionally, the station_record pipeline folder and the
expert decision tables) and writes one small JavaScript file per station into web/data/,
so that web/index.html can be opened straight from disk, with no server.

    python3 build/build_dashboard.py \
        --product   products/ismn_ref_global_v1 \
        --pipeline  products/station_record_global_v1 \
        --decisions-v1     products/station_record_v1/review/decisions.csv \
        --decisions-global products/station_record_global_v1/review/decisions.csv

Output (see docs/data_spec.md):
    web/data/stations.js         one entry per station (map, lists, status, root-zone layers)
    web/data/decisions.js        the two decision tables, every column kept
    web/data/refs.js             ISMN and network references (from refs/)
    web/data/lsm/<station>.js    LSM mode: 5 cm and root-zone sm_qaqc (selected stations)
    web/data/qc/<station>.js     QAQC mode: every depth, raw + flags + soil T + tests

Needs Python 3.8+, numpy and pandas.
Author: Hung Le
"""
import argparse
import glob
import json
import os
import re
import shutil
import sys
import tempfile
from datetime import date, timedelta

import numpy as np
import pandas as pd

STD_DEPTHS = [5, 10, 15, 20, 30, 50, 100]
FILL_CODES = {10, 50, 60, 80, 340}
# Root zone: (candidate depths in order, weight). Each depth fills one layer only;
# layers are filled in the order L1, L3, L2 so that a 5;10;20 cm station gets L2=10, L3=20.
RZ_LAYERS = [([5, 10], 0.1), ([20, 10, 15], 0.3), ([50, 30, 20], 0.6)]
RZ_FILL_ORDER = [0, 2, 1]


def log(*a):
    print(*a, flush=True)


def safe_name(station_id):
    return re.sub(r"[^A-Za-z0-9._-]", "_", station_id)


def day_index(dates, start):
    d = pd.to_datetime(dates, errors="coerce")
    return ((d - pd.Timestamp(start)).dt.days).to_numpy()


def num(s):
    return pd.to_numeric(s, errors="coerce")


def rle(codes):
    """[[code, run], ...] for an int array (missing = -1)."""
    out = []
    if len(codes) == 0:
        return out
    cur, n = int(codes[0]), 0
    for c in codes:
        c = int(c)
        if c == cur:
            n += 1
        else:
            out.append([cur, n])
            cur, n = c, 1
    out.append([cur, n])
    return out


def ints(a, scale):
    """Float array -> list of ints (value*scale) with None for NaN."""
    v = np.round(a * scale)
    return [None if np.isnan(x) else int(x) for x in v]


def read_csv_opt(path, **kw):
    """Table, or None when the file is missing or empty."""
    if path and os.path.exists(path) and os.path.getsize(path) > 0:
        try:
            return pd.read_csv(path, **kw)
        except pd.errors.EmptyDataError:
            return None
    return None


def read_many(files, **kw):
    """Concatenate the non-empty files; None when there is nothing to read."""
    parts = [t for t in (read_csv_opt(f, **kw) for f in files) if t is not None and not t.empty]
    return pd.concat(parts, ignore_index=True) if parts else None


def rz_layers(depths):
    """Depths used for L1, L2, L3, or None when three different depths are not available."""
    have = set(depths)
    used, pick = set(), [None, None, None]
    for k in RZ_FILL_ORDER:
        for d in RZ_LAYERS[k][0]:
            if d in have and d not in used:
                pick[k] = d
                used.add(d)
                break
    return pick if all(p is not None for p in pick) else None


def write_js(path, kind, key, obj):
    with open(path, "w") as f:
        f.write("ISMN.add(%s,%s," % (json.dumps(kind), json.dumps(key)))
        json.dump(obj, f, separators=(",", ":"))
        f.write(");\n")


# ---------- references (refs/ismn_reference.bibtex, refs/ismn_acknowledgement.txt) ----------
def read_bibtex(path):
    """Entries of a bibtex file as dicts of lower-case field -> value."""
    text = open(path, encoding="utf-8").read()
    out, i = [], 0
    while True:
        i = text.find("@", i)
        if i < 0:
            break
        j = text.find("{", i)
        depth, k = 1, j + 1
        while k < len(text) and depth:
            depth += {"{": 1, "}": -1}.get(text[k], 0)
            k += 1
        body = text[j + 1:k - 1]
        e, pos = {"_type": text[i + 1:j].strip().lower()}, body.find(",") + 1
        for m in re.finditer(r"(\w+)\s*=\s*\{", body[pos:]):
            a = pos + m.end()
            d, b = 1, a
            while b < len(body) and d:
                d += {"{": 1, "}": -1}.get(body[b], 0)
                b += 1
            e[m.group(1).lower()] = " ".join(body[a:b - 1].split())
        out.append(e)
        i = k
    return out


def authors(au, keep=10):
    """Author names as 'Last, F., Last, F.' (the first `keep`, then 'et al.')."""
    au = " ".join(au.split())
    etal = bool(re.search(r"et al\.?$", au))
    au = re.sub(r",?\s*et al\.?$", "", au)
    initials = r"(?:[A-Z][a-z]?\.?[\s.-]*)+"
    parts = [p.strip() for p in re.split(r"\s+and\s+", au) if p.strip()]
    if len(parts) > 2 or (len(parts) == 2 and all(p.count(",") <= 1 for p in parts)):
        names = []                                      # "Last, First and Last, First"
        for p in parts:
            if "," in p:
                last, first = [x.strip() for x in p.split(",", 1)]
                if not re.fullmatch(initials, first):
                    first = " ".join(w[0] + "." for w in re.split(r"[\s]+", first) if w)
                names.append(f"{last}, {first}")
            else:
                names.append(p)
    else:                                               # "Last, F., Last, F., and Last, F."
        toks = [t.strip() for t in re.split(r",\s*", re.sub(r",?\s+and\s+", ", ", au)) if t.strip()]
        names, k = [], 0
        while k < len(toks):
            nxt = toks[k + 1] if k + 1 < len(toks) else ""
            if nxt and re.fullmatch(initials, nxt) and not re.fullmatch(initials, toks[k]):
                names.append(toks[k] + ", " + nxt); k += 2
            else:
                names.append(toks[k]); k += 1
    if not names:
        return ""
    return ", ".join(names[:keep]) + (", et al." if len(names) > keep or etal else "")


def ref_text(e):
    """One line: First author et al. (year). Title. Journal, volume(number), pages."""
    au = authors(e.get("author", ""))
    ok = lambda v: v and v != "-1"
    title = e.get("title", "").replace("{", "").replace("}", "").strip(' "').rstrip(".")
    where = e.get("journal", "")
    if ok(e.get("volume")):
        where += ", " + e["volume"] + ("(" + e["number"] + ")" if ok(e.get("number")) else "")
    if ok(e.get("pages")):
        where += ", " + e["pages"].replace("--", "-")
    t = f"{au.rstrip('.')}. ({e.get('year', 'n.d.')}). {title}." if au else f"({e.get('year', 'n.d.')}). {title}."
    if where.strip(", "):
        t += " " + where.strip(", ") + "."
    raw = e.get("doi", "").strip() or (e.get("url", "") if "doi.org/" in e.get("url", "") else "")
    doi = re.sub(r"^(doi:|https?://(dx\.)?doi\.org/)", "", raw, flags=re.I).rstrip(".")
    link = "https://doi.org/" + doi if doi else e.get("url", "")
    return {"text": t, "doi": doi, "url": link}


def build_refs(refs_dir):
    """{"ismn": [...], "net": {network: [...]}, "ack": text}; empty if refs_dir has no bibtex."""
    out = {"ismn": [], "net": {}, "ack": ""}
    bib = os.path.join(refs_dir, "ismn_reference.bibtex")
    if os.path.exists(bib):
        for e in read_bibtex(bib):
            r, note = ref_text(e), e.get("note", "")
            if note.startswith("Network:"):
                lst = out["net"].setdefault(note.split(":", 1)[1].strip(), [])
                if all(x["text"] != r["text"] for x in lst):
                    lst.append(r)
            elif "ISMN" in note:
                out["ismn"].append(r)
        out["ismn"].sort(key=lambda r: "2021" not in r["text"])   # Dorigo et al. (2021) first
    # curated table: one reference per network (refs/network_references.md) replaces the bibtex list
    table = os.path.join(refs_dir, "network_references.md")
    if os.path.exists(table):
        for line in open(table, encoding="utf-8"):
            c = [x.strip() for x in line.strip().strip("|").split("|")]
            if len(c) < 5 or c[0] in ("Network", "") or set(c[0]) <= set("-"):
                continue
            doi = c[4]
            prev = (out["net"].get(c[0]) or [{}])[0].get("url", "")      # keep the bibtex URL when there is no DOI
            out["net"][c[0]] = [{"text": c[3], "doi": doi, "url": "https://doi.org/" + doi if doi else prev}]
    ack = os.path.join(refs_dir, "ismn_acknowledgement.txt")
    if os.path.exists(ack):
        out["ack"] = " ".join(open(ack, encoding="utf-8").read().split())
    return out


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--product", required=True, help="ismn_ref product folder (meta_final.csv, depth_*cm/, other_depths/)")
    ap.add_argument("--pipeline", help="station_record pipeline folder (algorithm period, tests, sensor changes)")
    ap.add_argument("--decisions-v1", help="decision table of the NLDAS-3 (v1) review")
    ap.add_argument("--decisions-global", help="decision table of the global review")
    ap.add_argument("--out", default=os.path.join(here, "..", "web", "data"))
    ap.add_argument("--version", default="1.0", help="dataset version shown in the header")
    ap.add_argument("--refs", default=os.path.join(here, "..", "refs"), help="folder with ismn_reference.bibtex and ismn_acknowledgement.txt")
    ap.add_argument("--networks", help="only these networks, comma separated")
    ap.add_argument("--start", default="2001-01-01")
    ap.add_argument("--end", default="2025-12-31")
    a = ap.parse_args()

    P, Q = a.product, a.pipeline
    start = date.fromisoformat(a.start)
    n_days = (date.fromisoformat(a.end) - start).days + 1
    nets = set(a.networks.split(",")) if a.networks else None

    meta = pd.read_csv(os.path.join(P, "meta_final.csv"), dtype=str, keep_default_na=False)
    if nets:
        meta = meta[meta.network.isin(nets)]
    mdep = read_csv_opt(os.path.join(P, "meta_depth.csv"), dtype=str, keep_default_na=False)
    site2id = dict(zip(meta.site_id, meta.station_id))
    log(f"stations: {len(meta)}  (selected {sum(meta.station_flag == '0')})")

    # ---- pipeline extras (optional) -------------------------------------------------
    cand = homog = coup = breaks = None
    if Q:
        cand = read_csv_opt(os.path.join(Q, "2_period", "candidates.csv"), dtype=str, keep_default_na=False)
        homog = read_csv_opt(os.path.join(Q, "2_period", "qc_homog", "homog_summary.csv"), dtype=str, keep_default_na=False)
        coup = read_csv_opt(os.path.join(Q, "3_coupling", "coupling_summary.csv"), dtype=str, keep_default_na=False)
        bfiles = glob.glob(os.path.join(Q, "2_period", "qc_period", "*", "triage_breaks.csv"))
        if not bfiles and os.path.exists(os.path.join(Q, "triage_breaks_all.csv")):
            bfiles = [os.path.join(Q, "triage_breaks_all.csv")]
        breaks = read_many(bfiles, dtype=str, keep_default_na=False)
        if breaks is not None:
            breaks = breaks[(breaks.station_id != "station_id") & (breaks.accepted.str.upper() == "TRUE")]
        for nm, x in (("candidates", cand), ("homog", homog), ("coupling", coup), ("sensor changes", breaks)):
            log(f"  pipeline {nm}: {'found' if x is not None else 'not found'}")
    cand_by = {r.station_id: r for r in cand.itertuples()} if cand is not None else {}
    homog_by = {}
    if homog is not None:
        for r in homog.to_dict("records"):
            homog_by[(r["station_id"], r["std_depth_cm"])] = {"class": r["class"], "change": r["change_month"]}
    coup_by = {}
    if coup is not None:
        coup = coup.assign(_r=num(coup["round"])).sort_values("_r")
        for r in coup.itertuples():
            coup_by[(r.station_id, r.std_depth_cm)] = {"status": r.status, "text": r.coupling}
    breaks_by = {}
    if breaks is not None:
        for r in breaks.itertuples():
            if r.depth_from_cm != r.depth_to_cm:
                continue
            d = str(int(float(r.depth_from_cm))) if r.depth_from_cm else ""
            ds = r.date
            ds = f"{ds[:4]}-{ds[4:6]}-{ds[6:8]}" if re.fullmatch(r"\d{8}", ds) else ds
            breaks_by.setdefault((r.station_id, d), []).append(ds)

    # ---- daily data: one pass per depth, kept per station in a temp folder -----------
    tmp = tempfile.mkdtemp(prefix="ismn_dash_")
    cols = ["site_id", "date", "sm_raw", "sm_qaqc", "sm_flag", "fill_method", "auto_flag", "st_raw"]
    FILL_M = {"DAR": 1, "linear": 2}   # 0 = method not in this export
    span = {}  # station_id -> [first, last] day index with data
    try:
        for d in STD_DEPTHS:
            files = sorted(glob.glob(os.path.join(P, f"depth_{d:03d}cm", f"depth_{d:03d}cm_*.csv")))
            if not files:
                continue
            x = read_many(files, usecols=lambda c: c in cols, dtype={"site_id": str, "date": str})
            if x is None:
                continue
            x = x[x.site_id.isin(site2id)]
            if x.empty:
                continue
            x["i"] = day_index(x.date, start)
            x = x[(x.i >= 0) & (x.i < n_days)]
            for c in ("sm_raw", "sm_qaqc", "st_raw"):
                x[c] = num(x[c])
            for c in ("sm_flag", "auto_flag"):
                x[c] = num(x[c]).fillna(-1).astype(int)
            x["m"] = x["fill_method"].map(FILL_M).fillna(0).astype(int) if "fill_method" in x else 0
            for sid, g in x.groupby("site_id"):
                st = site2id[sid]
                i = g.i.to_numpy()
                np.savez(os.path.join(tmp, f"{safe_name(st)}__{d}.npz"), i=i, raw=g.sm_raw.to_numpy(),
                         qc=g.sm_qaqc.to_numpy(), f=g.sm_flag.to_numpy(), a=g.auto_flag.to_numpy(), m=g.m.to_numpy(), st=g.st_raw.to_numpy())
                s = span.setdefault(st, [i.min(), i.max()])
                s[0], s[1] = min(s[0], i.min()), max(s[1], i.max())
            log(f"  depth {d:3d} cm: {len(x):>9} rows, {x.site_id.nunique()} stations")

        other = {}
        ofiles = sorted(glob.glob(os.path.join(P, "other_depths", "other_depths_*.csv")))
        o = read_many(ofiles, dtype={"site_id": str, "date": str})
        if o is not None:
            o = o[o.site_id.isin(site2id)]
            o["i"] = day_index(o.date, start)
            o = o[(o.i >= 0) & (o.i < n_days)]
            for c in ("sm_raw", "st_raw", "depth_from_cm", "depth_to_cm"):
                o[c] = num(o[c])
            for (sid, d0, d1), g in o.groupby(["site_id", "depth_from_cm", "depth_to_cm"]):
                st = site2id[sid]
                other.setdefault(st, []).append((d0, d1, g.reason.iloc[0], g.i.to_numpy(), g.sm_raw.to_numpy(), g.st_raw.to_numpy()))
                s = span.setdefault(st, [g.i.min(), g.i.max()])
                s[0], s[1] = min(s[0], g.i.min()), max(s[1], g.i.max())
            log(f"  other depths: {len(o)} rows, {o.site_id.nunique()} stations")

        # ---- write ---------------------------------------------------------------------
        out = os.path.abspath(a.out)
        for sub in ("lsm", "qc"):
            if os.path.isdir(os.path.join(out, sub)):
                shutil.rmtree(os.path.join(out, sub))
            os.makedirs(os.path.join(out, sub))
        dep_info = {}
        if mdep is not None:
            for r in mdep.itertuples():
                if r.depth_type == "standard":
                    dep_info[(r.station_id, r.std_depth_cm)] = r

        stations, n_lsm, n_qc, n_rz = [], 0, 0, 0
        for r in meta.itertuples():
            st = r.station_id
            fn = safe_name(st)
            sel = r.station_flag == "0"
            dsel = [int(float(v)) for v in r.depths_cm.split(";")] if r.depths_cm not in ("", "NA") else []
            dall = [int(float(v)) for v in r.depths_available.split(";")] if r.depths_available not in ("", "NA") else []
            rz = rz_layers(dsel) if sel else None
            c = cand_by.get(st)
            entry = {
                "id": st, "site": r.site_id, "net": r.network, "name": r.station,
                "lat": float(r.lat) if r.lat not in ("", "NA") else None,
                "lon": float(r.lon) if r.lon not in ("", "NA") else None,
                "elev": r.elevation, "flag": int(r.station_flag) if r.station_flag.lstrip("-").isdigit() else None,
                "status": r.record_status, "why": r.status_reason, "src": r.decision_source,
                "p0": r.period_start if r.period_start != "NA" else "", "p1": r.period_end if r.period_end != "NA" else "",
                "dsel": dsel, "dall": dall, "dense": r.dense_network.upper() == "TRUE",
                "review": r.expert_review if r.expert_review != "NA" else "", "rz": rz, "file": fn,
                "algo": ({"status": c.status, "why": c.reason, "y0": c.year_from, "y1": c.year_to, "depths": c.depths}
                         if c is not None else None),
                "lsm": False, "qc": False,
            }
            if st not in span:
                stations.append(entry)
                continue
            i0, i1 = int(span[st][0]), int(span[st][1])
            n = i1 - i0 + 1
            t0 = (start + timedelta(days=i0)).isoformat()

            series = {}
            for d in STD_DEPTHS:
                fz = os.path.join(tmp, f"{fn}__{d}.npz")
                if not os.path.exists(fz):
                    continue
                z = np.load(fz)
                j = z["i"] - i0
                arr = {k: np.full(n, np.nan) for k in ("raw", "qc", "st")}
                fl = {k: np.full(n, -1, dtype=int) for k in ("f", "a", "m")}
                for k in arr:
                    arr[k][j] = z[k]
                for k in fl:
                    fl[k][j] = z[k]
                series[d] = (arr, fl)

            # QAQC mode file: every depth
            qd = []
            for d, (arr, fl) in series.items():
                inf = dep_info.get((st, str(d)))
                fill = [[int(k), int(round(arr["qc"][k] * 1000)), int(max(fl["m"][k], 0))] for k in np.where(np.isin(fl["f"], list(FILL_CODES)))[0]
                        if not np.isnan(arr["qc"][k])]
                qd.append({
                    "d": d, "dc": getattr(inf, "depth_cm", "") if inf is not None else "",
                    "dflag": getattr(inf, "depth_flag", "") if inf is not None else "",
                    "dstatus": getattr(inf, "depth_status", "") if inf is not None else "",
                    "raw": ints(arr["raw"], 1000), "f": rle(fl["f"]), "a": rle(fl["a"]), "fill": fill,
                    "st": ints(arr["st"], 10),
                    "homog": homog_by.get((st, str(d))), "coup": coup_by.get((st, str(d))),
                    "breaks": sorted(set(breaks_by.get((st, str(d)), []))),
                })
            od = []
            for d0, d1, why, oi, osm, ost in other.get(st, []):
                rr = np.full(n, np.nan); tt = np.full(n, np.nan)
                rr[oi - i0] = osm; tt[oi - i0] = ost
                od.append({"from": d0, "to": d1, "why": why, "raw": ints(rr, 1000), "st": ints(tt, 10)})
            write_js(os.path.join(out, "qc", fn + ".js"), "qc", st, {"id": st, "t0": t0, "n": n, "depths": qd, "other": od})
            entry["nother"] = len(od)
            entry["qc"] = True
            n_qc += 1

            # LSM mode file: selected stations, 5 cm and root zone (sm_qaqc only)
            if sel and 5 in series:
                def qaqc(d):
                    arr, fl = series[d]
                    ok = (fl["f"] == 0) | np.isin(fl["f"], list(FILL_CODES))
                    v = np.where(ok, arr["qc"], np.nan)
                    cls = np.where(fl["f"] == 0, 0, np.where(np.isin(fl["f"], list(FILL_CODES)), 1, -1))
                    cls = np.where(np.isnan(v), -1, cls)
                    return v, cls
                s5, c5 = qaqc(5)
                obj = {"id": st, "t0": t0, "n": n, "s": ints(s5, 1000), "sc": rle(c5)}
                if rz and all(d in series for d in rz):
                    layers = [qaqc(d) for d in rz]
                    w = [RZ_LAYERS[k][1] for k in range(3)]
                    v = sum(w[k] * layers[k][0] for k in range(3))  # NaN unless all three layers have a value
                    cls = np.where(np.isnan(v), -1, np.where(np.all([layers[k][1] == 0 for k in range(3)], axis=0), 0, 1))
                    obj.update({"rz": ints(v, 1000), "rzc": rle(cls), "rzd": rz})
                    n_rz += 1
                else:
                    entry["rz"] = None
                write_js(os.path.join(out, "lsm", fn + ".js"), "lsm", st, obj)
                entry["lsm"] = True
                n_lsm += 1
            stations.append(entry)

        with open(os.path.join(out, "stations.js"), "w") as f:
            f.write("ISMN.stations=")
            json.dump(stations, f, separators=(",", ":"))
            f.write(";\nISMN.built=%s;\n" % json.dumps({"date": date.today().isoformat(), "version": a.version, "product": os.path.basename(os.path.normpath(P)),
                                                        "start": a.start, "end": a.end}))

        # decision tables, every column kept
        dec = {}
        for key, path in (("v1", a.decisions_v1), ("global", a.decisions_global)):
            t = read_csv_opt(path, dtype=str, keep_default_na=False)
            dec[key] = {"file": os.path.basename(path) if path else "", "header": list(t.columns) if t is not None else [],
                        "rows": t.to_dict("records") if t is not None else []}
            log(f"  decisions {key}: {len(dec[key]['rows'])} rows")
        with open(os.path.join(out, "decisions.js"), "w") as f:
            f.write("ISMN.decisions=")
            json.dump(dec, f, separators=(",", ":"))
            f.write(";\n")

        refs = build_refs(a.refs)
        with open(os.path.join(out, "refs.js"), "w") as f:
            f.write("ISMN.refs=")
            json.dump(refs, f, separators=(",", ":"), ensure_ascii=False)
            f.write(";\n")
        used = sorted({s["net"] for s in stations})
        miss = [n for n in used if not any(k.lower() == n.lower() for k in refs["net"])]
        log(f"  references: {len(refs['ismn'])} ISMN, {len(refs['net'])} networks; networks without a reference: {', '.join(miss) or 'none'}")

        size = sum(os.path.getsize(os.path.join(dp, fn)) for dp, _, fns in os.walk(out) for fn in fns)
        log(f"written to {out}: {len(stations)} stations, {n_qc} QAQC files, {n_lsm} LSM files "
            f"({n_rz} with root zone), {size / 1e6:.1f} MB")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
