"""Macro dashboard ETL.

Reads etl/series.yaml, fetches every series, applies transforms and writes the data
contract consumed by the web app:

  web/public/data/catalog.json        categories, charts and per-series metadata/status
  web/public/data/series/<id>.json    {"id": ..., "observations": [["YYYY-MM-DD", value], ...]}

If a fetch fails the previously published file is kept and the series is marked "stale".

Usage:  python etl/run.py [--only id1,id2]
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
import traceback
from datetime import date, datetime, timezone
from pathlib import Path

import pandas as pd
import yaml

from sources import FETCHERS, SOURCE_LABELS

ROOT = Path(__file__).resolve().parent.parent
REGISTRY = ROOT / "etl" / "series.yaml"
MANUAL_DIR = ROOT / "manual"
OUT = ROOT / "web" / "public" / "data"
SERIES_OUT = OUT / "series"

DEFAULT_START = "2000-01-01"
# Days after the end of the latest period before the series is flagged outdated (override: max_age_days).
MAX_AGE = {"D": 10, "W": 21, "M": 100, "Q": 200, "A": 550}


def to_series(obs: list[tuple[str, float]]) -> pd.Series:
    s = pd.Series({pd.Timestamp(d): v for d, v in obs}, dtype="float64").sort_index()
    return s[~s.index.duplicated(keep="last")]


def from_series(s: pd.Series) -> list[list]:
    s = s.dropna()
    return [[d.strftime("%Y-%m-%d"), float(f"{v:.6g}")] for d, v in s.items()]


def yoy(s: pd.Series) -> pd.Series:
    """Percent change vs. the closest observation one year earlier (works for any frequency)."""
    cur = s.dropna().rename("v").reset_index().rename(columns={"index": "d"})
    past = cur.copy()
    past["d"] = past["d"] + pd.DateOffset(years=1)
    m = pd.merge_asof(cur, past.rename(columns={"v": "p"}), on="d", direction="backward",
                      tolerance=pd.Timedelta(days=7))
    return pd.Series(((m["v"] / m["p"] - 1) * 100).values, index=m["d"]).dropna()


def resample(s: pd.Series, rule: str, how: str = "last") -> pd.Series:
    r = s.resample({"M": "MS", "Q": "QS", "A": "YS", "W": "W-MON"}[rule])
    return (r.mean() if how == "mean" else r.last()).dropna()


def apply_transforms(s: pd.Series, spec: dict) -> pd.Series:
    if rs := spec.get("resample"):
        s = resample(s, rs, spec.get("resample_how", "last"))
    match spec.get("transform"):
        case None | "none":
            pass
        case "yoy":
            s = yoy(s)
        case "yoy_3m":
            # Last 3 observations vs. the same 3 months a year earlier.
            s = yoy(s.rolling(3).mean().dropna())
        case "annual_growth":
            # Calendar-year growth from sub-annual levels; only complete years are used.
            per_year = {"M": 12, "Q": 4}[spec.get("input_freq", "Q")]
            g = s.groupby(s.index.year)
            yearly = g.sum()[g.count() == per_year]
            s = (yearly.pct_change() * 100).dropna()
            s.index = pd.to_datetime([f"{y}-01-01" for y in s.index])
        case "mom":
            s = s.pct_change() * 100
        case "diff":
            s = s.diff()
        case "annualized_qoq":
            s = ((s / s.shift(1)) ** 4 - 1) * 100
        case "rolling_sum":
            s = s.rolling(spec.get("window", 12)).sum()
        case other:
            raise ValueError(f"Unknown transform {other}")
    if scale := spec.get("scale"):
        s = s * scale
    return s.dropna()


def load_manual(sid: str) -> list[tuple[str, float]]:
    path = MANUAL_DIR / f"{sid}.csv"
    with path.open(encoding="utf-8-sig") as f:
        return sorted((r["date"], float(r["value"])) for r in csv.DictReader(f) if r.get("value"))


def derive(spec: dict, computed: dict[str, pd.Series]) -> pd.Series:
    p = spec["params"]
    if p["op"] == "copy":
        return computed[p["a"]]
    a, b = computed[p["a"]], computed[p["b"]]
    if f := p.get("align"):
        a, b = resample(a, f), resample(b, f)
    if p.get("ffill_b"):
        # Carry the latest b (e.g. quarterly GDP) forward onto a's (monthly) dates.
        b = b.reindex(b.index.union(a.index)).ffill().reindex(a.index)
    a, b = a.align(b, join="inner")
    if p["op"] == "fwd":
        # Implied forward rate (%) between tenors ta < tb from zero-coupon yields a (ta) and b (tb).
        ta, tb = p["ta"], p["tb"]
        return (((1 + b / 100) ** tb / (1 + a / 100) ** ta) ** (1 / (tb - ta)) - 1) * 100
    return {"sub": a - b, "add": a + b, "ratio": a / b}[p["op"]]


def read_existing(sid: str) -> pd.Series | None:
    path = SERIES_OUT / f"{sid}.json"
    if not path.exists():
        return None
    return to_series([tuple(o) for o in json.loads(path.read_text(encoding="utf-8"))["observations"]])


def meta_for(spec: dict, s: pd.Series | None, status: str, error: str | None, now: str) -> dict:
    m = {k: spec.get(k) for k in ("id", "title", "short", "category", "region", "unit", "freq",
                                  "decimals", "kpi", "notes", "source_url", "color", "line_style", "primary_source")}
    m = {k: v for k, v in m.items() if v is not None}
    m["source"] = spec["source"]
    m["source_label"] = spec.get("source_label") or SOURCE_LABELS.get(spec["source"], spec["source"])
    m["status"] = status
    if error:
        m["error"] = error[:300]
    if s is not None and len(s):
        s = s.dropna()
        m["count"] = int(len(s))
        m["first_date"] = s.index[0].strftime("%Y-%m-%d")
        m["last_date"] = s.index[-1].strftime("%Y-%m-%d")
        m["last_value"] = float(f"{s.iloc[-1]:.6g}")
        if len(s) > 1:
            m["prev_value"] = float(f"{s.iloc[-2]:.6g}")
            m["prev_date"] = s.index[-2].strftime("%Y-%m-%d")
        # Measure age from the end of the observation period (dates mark period start).
        period_end = s.index[-1] + {"D": pd.Timedelta(0), "W": pd.Timedelta(days=6), "M": pd.offsets.MonthEnd(0),
                                    "Q": pd.offsets.QuarterEnd(0), "A": pd.offsets.YearEnd(0)}.get(spec.get("freq", "M"), pd.Timedelta(0))
        age = (date.today() - period_end.date()).days
        m["outdated"] = age > spec.get("max_age_days", MAX_AGE.get(spec.get("freq", "M"), 100))
    if status == "ok":
        m["updated_at"] = now
    return m


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", help="comma separated series ids")
    args = ap.parse_args()

    reg = yaml.safe_load(REGISTRY.read_text(encoding="utf-8"))
    SERIES_OUT.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    only = set(args.only.split(",")) if args.only else None

    prev_catalog = {}
    if (OUT / "catalog.json").exists():
        prev_catalog = json.loads((OUT / "catalog.json").read_text(encoding="utf-8")).get("series", {})

    computed: dict[str, pd.Series] = {}
    metas: dict[str, dict] = {}
    # Derived series are processed after their inputs regardless of file order.
    specs = sorted(reg["series"], key=lambda x: x["source"] == "derived")
    ids = [x["id"] for x in specs]
    if len(ids) != len(set(ids)):
        raise SystemExit("Duplicate series ids in registry")

    ok = failed = 0
    for spec in specs:
        sid = spec["id"]
        if spec.get("disabled"):
            continue
        if only and sid not in only and spec["source"] != "derived":
            existing = read_existing(sid)
            if existing is not None:
                computed[sid] = existing
            if sid in prev_catalog:
                metas[sid] = prev_catalog[sid]
            continue
        try:
            if spec["source"] == "derived":
                s = derive(spec, computed)
            elif spec["source"] == "manual":
                s = to_series(load_manual(sid))
            else:
                start = str(spec.get("start", DEFAULT_START))
                existing = read_existing(sid) if spec.get("incremental") else None
                if spec.get("incremental") and (spec.get("transform") or spec.get("resample")):
                    raise ValueError("incremental series must be raw; derive transforms with op: copy")
                if existing is not None and len(existing):
                    # Only refetch the recent past and merge it into the stored history.
                    start = max(start, (existing.index[-1] - pd.DateOffset(years=1)).strftime("%Y-%m-%d"))
                s = to_series(FETCHERS[spec["source"]](spec.get("params", {}), start))
                if existing is not None:
                    s = pd.concat([existing[existing.index < s.index[0]], s])
            s = apply_transforms(s, spec)
            if s.empty:
                raise ValueError("Series empty after transforms")
            computed[sid] = s
            (SERIES_OUT / f"{sid}.json").write_text(
                json.dumps({"id": sid, "observations": from_series(s)}, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8")
            metas[sid] = meta_for(spec, s, "ok", None, now)
            ok += 1
            print(f"OK    {sid:32s} {len(s):6d} obs  last {metas[sid]['last_date']} = {metas[sid]['last_value']}")
        except Exception as e:  # noqa: BLE001 - one bad source must not break the run
            failed += 1
            existing = read_existing(sid)
            if existing is not None:
                computed[sid] = existing
            m = meta_for(spec, existing, "stale" if existing is not None else "error", f"{type(e).__name__}: {e}", now)
            if sid in prev_catalog and "updated_at" in prev_catalog[sid]:
                m["updated_at"] = prev_catalog[sid]["updated_at"]
            metas[sid] = m
            print(f"FAIL  {sid:32s} {type(e).__name__}: {e}", file=sys.stderr)
            if "-v" in sys.argv:
                traceback.print_exc()

    known = set(computed) | set(metas)
    for chart in reg.get("charts", []):
        missing = [x for x in chart["series"] if x not in {s["id"] for s in reg["series"]}]
        if missing:
            raise SystemExit(f"Chart {chart['id']} references unknown series {missing}")

    if not only:
        for f in SERIES_OUT.glob("*.json"):
            if f.stem not in ids:
                f.unlink()

    catalog = {
        "generated_at": now,
        "categories": reg["categories"],
        "charts": reg.get("charts", []),
        "series": {k: metas[k] for k in ids if k in metas and k in known},
    }
    (OUT / "catalog.json").write_text(json.dumps(catalog, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\nDone: {ok} ok, {failed} failed")
    return 1 if ok == 0 and failed > 0 else 0


if __name__ == "__main__":
    sys.exit(main())
