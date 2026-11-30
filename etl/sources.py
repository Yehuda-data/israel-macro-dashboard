"""Source adapters. Each fetcher returns a sorted list of (iso_date, float) tuples."""
from __future__ import annotations

import csv
import io
import re
import time
from datetime import date, datetime, timezone

import requests

_session = requests.Session()
_session.headers.update({"User-Agent": "Mozilla/5.0 (macro-dashboard ETL)"})
_cache: dict[str, object] = {}


class FetchError(RuntimeError):
    pass


def http_get(url: str, *, timeout: int = 60, retries: int = 4, **kw) -> requests.Response:
    last: Exception | None = None
    for attempt in range(retries):
        try:
            r = _session.get(url, timeout=timeout, **kw)
            if r.status_code == 200:
                return r
            last = FetchError(f"HTTP {r.status_code} for {url}")
        except requests.RequestException as e:
            last = e
        time.sleep(5 * 2 ** attempt)
    raise FetchError(str(last))


def norm_period(p: str) -> str:
    """Normalize SDMX-style periods to ISO dates (first day of the period)."""
    p = p.strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", p):
        return p
    if m := re.fullmatch(r"(\d{4})-(\d{2})", p):
        return f"{m[1]}-{m[2]}-01"
    if m := re.fullmatch(r"(\d{4})-?Q([1-4])", p):
        return f"{m[1]}-{(int(m[2]) - 1) * 3 + 1:02d}-01"
    if m := re.fullmatch(r"(\d{4})-?S([12])", p):
        return f"{m[1]}-{'01' if m[2] == '1' else '07'}-01"
    if re.fullmatch(r"\d{4}", p):
        return f"{p}-01-01"
    if m := re.fullmatch(r"(\d{4})-W(\d{2})", p):
        return date.fromisocalendar(int(m[1]), int(m[2]), 1).isoformat()
    raise ValueError(f"Unrecognized period: {p}")


def _to_float(v) -> float | None:
    if v is None:
        return None
    try:
        f = float(str(v).replace(",", ""))
    except ValueError:
        return None
    return f if f == f else None  # drop NaN


def _sdmx_csv(text: str, filter_col: str | None = None, filter_val: str | None = None) -> list[tuple[str, float]]:
    text = text.lstrip("\ufeff")
    # Some SDMX servers (notably BOI) answer bad requests with an HTML page and HTTP 200.
    if "<html" in text[:500].lower() or "TIME_PERIOD" not in text[:2000]:
        raise FetchError("Response is not SDMX CSV (invalid flow/key?)")
    out = []
    for row in csv.DictReader(io.StringIO(text)):
        if filter_col and row.get(filter_col) != filter_val:
            continue
        v = _to_float(row.get("OBS_VALUE"))
        if v is not None and row.get("TIME_PERIOD"):
            out.append((norm_period(row["TIME_PERIOD"]), v))
    if not out:
        raise FetchError("No observations returned")
    return sorted(out)


BOI_BASE = "https://edge.boi.gov.il/FusionEdgeServer/sdmx/v2/data/dataflow/BOI.STATISTICS"


def fetch_boi(params: dict, start: str) -> list[tuple[str, float]]:
    url = f"{BOI_BASE}/{params['flow']}/1.0/{params['code']}?startperiod={start}&format=csv"
    return _sdmx_csv(http_get(url).content.decode("utf-8-sig"), "SERIES_CODE", params["code"])


def fetch_ecb(params: dict, start: str) -> list[tuple[str, float]]:
    url = f"https://data-api.ecb.europa.eu/service/data/{params['flow']}/{params['key']}?startPeriod={start[:7]}&format=csvdata"
    return _sdmx_csv(http_get(url).text)


def fetch_bis(params: dict, start: str) -> list[tuple[str, float]]:
    url = f"https://stats.bis.org/api/v1/data/{params['flow']}/{params['key']}/all?startPeriod={start[:4]}&format=csv"
    return _sdmx_csv(http_get(url).text)


def fetch_yahoo(params: dict, start: str) -> list[tuple[str, float]]:
    p1 = int(datetime.fromisoformat(start).replace(tzinfo=timezone.utc).timestamp())
    sym = requests.utils.quote(params["symbol"], safe="")
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?period1={p1}&period2={int(time.time())}&interval=1d"
    res = http_get(url).json()["chart"]["result"][0]
    offset = res["meta"].get("gmtoffset", 0)
    out = {}
    for ts, c in zip(res.get("timestamp", []), res["indicators"]["quote"][0]["close"]):
        if c is not None:
            out[datetime.fromtimestamp(ts + offset, timezone.utc).date().isoformat()] = float(c)
    if not out:
        raise FetchError("No observations returned")
    return sorted(out.items())


def _treasury_year(year: int) -> list[dict]:
    key = f"treasury:{year}"
    if key not in _cache:
        url = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/"
               f"{year}/all?type=daily_treasury_yield_curve&field_tdr_date_value={year}&page&_format=csv")
        _cache[key] = list(csv.DictReader(io.StringIO(http_get(url).text.lstrip("\ufeff"))))
    return _cache[key]  # type: ignore[return-value]


def fetch_treasury(params: dict, start: str) -> list[tuple[str, float]]:
    out = []
    for year in range(int(start[:4]), date.today().year + 1):
        for row in _treasury_year(year):
            v = _to_float(row.get(params["tenor"]))
            if v is not None:
                out.append((datetime.strptime(row["Date"], "%m/%d/%Y").date().isoformat(), v))
    if not out:
        raise FetchError("No observations returned")
    return sorted(out)


def fetch_worldbank(params: dict, start: str) -> list[tuple[str, float]]:
    url = (f"https://api.worldbank.org/v2/country/{params.get('country', 'ISR')}/indicator/{params['indicator']}"
           f"?format=json&per_page=200&date={start[:4]}:{date.today().year}")
    data = http_get(url).json()
    rows = data[1] if len(data) > 1 and data[1] else []
    out = [(f"{r['date']}-01-01", float(r["value"])) for r in rows if r.get("value") is not None]
    if not out:
        raise FetchError("No observations returned")
    return sorted(out)


def fetch_fred(params: dict, start: str) -> list[tuple[str, float]]:
    url = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={params['id']}&cosd={start}"
    rows = list(csv.reader(io.StringIO(http_get(url, timeout=90).text)))
    out = [(r[0], v) for r in rows[1:] if len(r) > 1 and (v := _to_float(r[1])) is not None]
    if not out:
        raise FetchError("No observations returned")
    return sorted(out)


def fetch_cbs_price(params: dict, start: str) -> list[tuple[str, float]]:
    url = (f"https://api.cbs.gov.il/index/data/price?id={params['id']}&format=json&download=false"
           f"&startPeriod={start[5:7]}-{start[:4]}&PageSize=1000")
    js = http_get(url).json()
    out = []
    for month in js["month"]:
        for d in month.get("date", []):
            v = d.get(params.get("field", "currBase"), {})
            v = v.get("value") if isinstance(v, dict) else v
            if (f := _to_float(v)) is not None:
                out.append((f"{d['year']}-{int(d['month']):02d}-01", f))
    if not out:
        raise FetchError("No observations returned")
    return sorted(out)


def fetch_eurostat(params: dict, start: str) -> list[tuple[str, float]]:
    """Eurostat JSON-stat API. `filters` must pin every dimension except time to a single value."""
    q = "&".join(f"{k}={v}" for k, v in params["filters"].items())
    url = (f"https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/{params['dataset']}"
           f"?{q}&sinceTimePeriod={start[:7]}")
    js = http_get(url, timeout=90).json()
    sizes = dict(zip(js["id"], js["size"]))
    if any(n != 1 for d, n in sizes.items() if d != "time"):
        raise FetchError(f"Eurostat filters not specific enough: {sizes}")
    values = js.get("value", {})
    out = [(norm_period(p), float(values[str(i)])) for p, i in js["dimension"]["time"]["category"]["index"].items()
           if str(i) in values and values[str(i)] is not None]
    if not out:
        raise FetchError("No observations returned")
    return sorted(out)


def fetch_bls(params: dict, start: str) -> list[tuple[str, float]]:
    """BLS public API v2 without a key: 10 years per request, small daily quota - use with incremental: true."""
    out = []
    y0, y_end = int(start[:4]), date.today().year
    while y0 <= y_end:
        y1 = min(y0 + 9, y_end)
        body = {"seriesid": [params["id"]], "startyear": str(y0), "endyear": str(y1)}
        js = None
        for attempt in range(3):
            try:
                r = _session.post("https://api.bls.gov/publicAPI/v2/timeseries/data/", json=body, timeout=60)
                if r.status_code == 200:
                    js = r.json()
                    break
            except requests.RequestException:
                pass
            time.sleep(2 * (attempt + 1))
        if js is None or js.get("status") != "REQUEST_SUCCEEDED":
            raise FetchError(f"BLS: {js.get('message') if js else 'request failed'}")
        for d in js["Results"]["series"][0]["data"]:
            if d["period"].startswith("M") and d["period"] != "M13" and (v := _to_float(d["value"])) is not None:
                out.append((f"{d['year']}-{d['period'][1:]}-01", v))
        y0 = y1 + 1
    if not out:
        raise FetchError("No observations returned")
    return sorted(set(out))


def fetch_oecd(params: dict, start: str) -> list[tuple[str, float]]:
    url = f"https://sdmx.oecd.org/public/rest/data/{params['flow']}/{params['key']}?startPeriod={start[:7]}&format=csv"
    return _sdmx_csv(http_get(url, timeout=90).content.decode("utf-8-sig"))


OECD_MEMBERS = ("AUS AUT BEL CAN CHL COL CRI CZE DNK EST FIN FRA DEU GRC HUN ISL IRL ISR ITA JPN KOR LVA LTU "
                "LUX MEX NLD NZL NOR POL PRT SVK SVN ESP SWE CHE TUR GBR USA").split()
_OECD_CPI_FLOWS = ("OECD.SDD.TPS,DSD_PRICES_COICOP2018@DF_PRICES_C2018_ALL,1.0", "OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0")


def _oecd_cpi_panel(start: str) -> dict[str, dict[str, float]]:
    """{country: {date: CPI y/y}} merged from the COICOP-2018 and legacy OECD flows.

    Preference per country-month: national CPI (new flow, then legacy), then HICP (new, then legacy).
    """
    key = f"oecd_cpi_panel:{start}"
    if key in _cache:
        return _cache[key]  # type: ignore[return-value]
    ranked: dict[tuple[str, str], tuple[int, float]] = {}
    for fi, flow in enumerate(_OECD_CPI_FLOWS):
        url = f"https://sdmx.oecd.org/public/rest/data/{flow}/.M..CPI.PA._T.N.GY?startPeriod={start[:7]}&format=csv"
        text = http_get(url, timeout=180).content.decode("utf-8-sig")
        for row in csv.DictReader(io.StringIO(text)):
            v = _to_float(row.get("OBS_VALUE"))
            if v is None:
                continue
            area = "EA" if row["REF_AREA"] == "EA20" else row["REF_AREA"]
            rank = (0 if row.get("METHODOLOGY") == "N" else 2) + fi
            k = (area, norm_period(row["TIME_PERIOD"]))
            if k not in ranked or rank < ranked[k][0]:
                ranked[k] = (rank, v)
    panel: dict[str, dict[str, float]] = {}
    for (area, d), (_, v) in ranked.items():
        panel.setdefault(area, {})[d] = v
    if not panel:
        raise FetchError("No OECD CPI data")
    _cache[key] = panel
    return panel


def fetch_oecd_cpi(params: dict, start: str) -> list[tuple[str, float]]:
    """CPI y/y for one area (params.area) or a cross-country aggregate (params.agg: median) of OECD members."""
    panel = _oecd_cpi_panel(start)
    if area := params.get("area"):
        out = sorted(panel.get(area, {}).items())
    else:
        import statistics
        min_n = params.get("min_countries", 25)
        by_date: dict[str, list[float]] = {}
        for c in OECD_MEMBERS:
            for d, v in panel.get(c, {}).items():
                by_date.setdefault(d, []).append(v)
        out = sorted((d, statistics.median(vs)) for d, vs in by_date.items() if len(vs) >= min_n)
    if not out:
        raise FetchError("No observations returned")
    return out


def fetch_cbs_series(params: dict, start: str) -> list[tuple[str, float]]:
    """CBS time-series API by series id. Quarterly periods (labelled by the quarter's last month) map to quarter start."""
    url = (f"https://apis.cbs.gov.il/series/data/list?id={params['id']}&format=json&download=false"
           f"&startPeriod={start[5:7]}-{start[:4]}&PageSize=1000")
    out = []
    while url:
        js = http_get(url, timeout=90).json()
        for s in js["DataSet"]["Series"]:
            quarterly = s.get("time", {}).get("value") == 2
            for o in s.get("obs", []):
                if (v := _to_float(o.get("Value"))) is None:
                    continue
                y, m = int(o["TimePeriod"][:4]), int(o["TimePeriod"][5:7])
                if quarterly:
                    m = (m - 1) // 3 * 3 + 1
                out.append((f"{y}-{m:02d}-01", v))
        url = js["DataSet"].get("paging", {}).get("next_url")
    if not out:
        raise FetchError("No observations returned")
    return sorted(set(out))


FETCHERS = {
    "cbs_series": fetch_cbs_series,
    "oecd_cpi": fetch_oecd_cpi,
    "oecd": fetch_oecd,
    "bls": fetch_bls,
    "eurostat": fetch_eurostat,
    "boi": fetch_boi,
    "ecb": fetch_ecb,
    "bis": fetch_bis,
    "yahoo": fetch_yahoo,
    "treasury": fetch_treasury,
    "worldbank": fetch_worldbank,
    "fred": fetch_fred,
    "cbs_price": fetch_cbs_price,
}

SOURCE_LABELS = {
    "boi": "בנק ישראל",
    "ecb": "ECB",
    "bis": "BIS",
    "yahoo": "Yahoo Finance",
    "treasury": "US Treasury",
    "worldbank": "World Bank",
    "fred": "FRED",
    "cbs_price": 'הלמ"ס',
    "cbs_series": 'הלמ"ס',
    "eurostat": "Eurostat",
    "oecd": "OECD",
    "oecd_cpi": "OECD",
    "bls": "BLS",
    "derived": "חישוב",
    "manual": "הזנה ידנית",
}
