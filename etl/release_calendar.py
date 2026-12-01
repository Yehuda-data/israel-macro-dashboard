"""Economic release calendar.

Collects upcoming release dates from official schedules, merges them with manual/calendar.yaml
and writes web/public/data/calendar.json:

  {"generated_at": ..., "events": [{date, time?, country, category, title, source, url?,
   importance, tentative?}, ...], "sources": [{name, status, count, error?}, ...]}

Times are Israel local time (Asia/Jerusalem). A failing source never breaks the run: its events
from the previous calendar.json are kept and the source is marked "error". Always exits 0.

Usage:  python etl/release_calendar.py
"""
from __future__ import annotations

import html
import json
import os
import re
import sys
import time
import traceback
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urljoin
from zoneinfo import ZoneInfo

_HERE = os.path.dirname(os.path.abspath(__file__))

ROOT = Path(_HERE).parent
MANUAL = ROOT / "manual" / "calendar.yaml"
OUT = ROOT / "web" / "public" / "data" / "calendar.json"

IL = ZoneInfo("Asia/Jerusalem")
NY = ZoneInfo("America/New_York")
CET = ZoneInfo("Europe/Berlin")
UTC = timezone.utc

DAYS_BACK, DAYS_AHEAD = 45, 400
COUNTRIES = {"IL", "US", "EA"}
CATEGORIES = {"rate_decision", "inflation", "employment", "gdp", "pce", "other"}

BROWSER = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
                  "Chrome/131.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}
# BLS rejects browser-like and anonymous agents; it wants a tool name plus a contact e-mail.
BLS_HEADERS = {"User-Agent": "israel-macro-dashboard/1.0 " + os.environ.get("BLS_CONTACT", "contact@example.org")}
# The BOI site serves a captcha to browser user agents but not to plain tool agents.
BOI_HEADERS = {"User-Agent": "israel-macro-dashboard/1.0", "Accept": "text/html"}

HE_MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר",
             "אוקטובר", "נובמבר", "דצמבר"]
EN_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september",
             "october", "november", "december"]
HE_ORD = {1: "ראשון", 2: "שני", 3: "שלישי", 4: "רביעי"}


# ---------------------------------------------------------------- helpers

def get(url: str, headers: dict | None = None, **kw):
    from sources import http_get

    return http_get(url, timeout=45, retries=3, headers=headers or BROWSER, **kw)


def month_num(name: str) -> int:
    return EN_MONTHS.index(next(m for m in EN_MONTHS if m.startswith(name.strip().lower().rstrip(".")[:3]))) + 1


def he_period(text: str) -> str:
    """'October and November 2025' -> 'אוקטובר ונובמבר 2025'."""
    out = re.sub(r"\band\s+", "ו", text.strip())
    for i, m in enumerate(EN_MONTHS):
        out = re.sub(rf"\b{m}\b", HE_MONTHS[i], out, flags=re.I)
    return out


def event(when: datetime | date, country: str, category: str, title: str, source: str, url: str | None,
          importance: int, tentative: bool = False) -> dict:
    """Build an event; aware datetimes are converted to Israel time, dates stay time-less."""
    e: dict = {}
    if isinstance(when, datetime):
        il = when.astimezone(IL)
        e["date"], e["time"] = il.date().isoformat(), il.strftime("%H:%M")
    else:
        e["date"] = when.isoformat()
    e.update(country=country, category=category, title=title, source=source)
    if url:
        e["url"] = url
    e["importance"] = importance
    if tentative:
        e["tentative"] = True
    return e


def local(d: date, hhmm: str, tz: ZoneInfo) -> datetime:
    h, m = map(int, hhmm.split(":"))
    return datetime(d.year, d.month, d.day, h, m, tzinfo=tz)


def strip_tags(s: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s))).strip()


def parse_ics(text: str) -> list[dict]:
    """Minimal RFC 5545 reader: unfolds lines, returns [{'SUMMARY': str, 'DTSTART': datetime}, ...]."""
    text = re.sub(r"\r?\n[ \t]", "", text)
    events = []
    for block in re.findall(r"BEGIN:VEVENT(.*?)END:VEVENT", text, re.S):
        ev: dict = {}
        for line in block.splitlines():
            if ":" not in line:
                continue
            head, value = line.split(":", 1)
            name, *params = head.split(";")
            if name == "SUMMARY":
                ev["SUMMARY"] = re.sub(r"\\([,;\\])", r"\1", value).replace("\\n", " ").strip()
            elif name == "DTSTART":
                p = dict(x.split("=", 1) for x in params if "=" in x)
                v = value.strip()
                if re.fullmatch(r"\d{8}", v):
                    ev["DTSTART"] = datetime.strptime(v, "%Y%m%d").date()
                    continue
                dt = datetime.strptime(v.rstrip("Z"), "%Y%m%dT%H%M%S")
                if v.endswith("Z"):
                    tz = UTC
                else:
                    tzid = p.get("TZID", "")
                    tz = NY if ("Eastern" in tzid or tzid == "America/New_York") else ZoneInfo(tzid)
                ev["DTSTART"] = dt.replace(tzinfo=tz)
        if "SUMMARY" in ev and "DTSTART" in ev:
            events.append(ev)
    return events


# ---------------------------------------------------------------- sources

BOI_PAGES = [
    "https://www.boi.org.il/en/economic-roles/monetary-policy/",
    "https://www.boi.org.il/en/bank-of-israel/interest-rate-announcement-dates-2027-2028/",
]


def fetch_boi(start: date, end: date) -> list[dict]:
    """Bank of Israel 'Interest rate announcement dates' tables (16:00 Israel time).

    The page URL changes every year, so crawl from the monetary-policy page following links
    whose path contains 'interest-rate-announcement-dates'."""
    queue, seen, events, errors = list(BOI_PAGES), set(), {}, []
    while queue and len(seen) < 8:
        url = queue.pop(0)
        if url in seen:
            continue
        seen.add(url)
        try:
            page = get(url, BOI_HEADERS).text
        except Exception as e:  # one broken link must not hide the others
            errors.append(str(e))
            continue
        if "captcha" in page[:3000].lower():
            raise RuntimeError("BOI site returned a captcha page")
        for href in re.findall(r'href="([^"#]*interest-rate-announcement-dates[^"#]*)', page):
            queue.append(urljoin(url, href))
        for table in re.findall(r"<table.*?</table>", page, re.S):
            if "Publication Date" not in table and "מועד" not in table:
                continue
            for row in re.findall(r"<tr>(.*?)</tr>", table, re.S):
                m = re.search(r"<td[^>]*>\s*(\d{2})/(\d{2})/(\d{4})\s*</td>", row)
                if m:
                    d = date(int(m[3]), int(m[2]), int(m[1]))
                    events[d] = event(local(d, "16:00", IL), "IL", "rate_decision", "החלטת ריבית בנק ישראל",
                                      "BOI", url, 3)
    if not events:
        raise RuntimeError("No BOI decision dates found" + (f" ({errors[0]})" if errors else ""))
    return list(events.values())


CBS_LIST = ("https://www.cbs.gov.il/he/_api/web/lists(guid'42a5add2-c632-4ed9-84a5-36dc42c1be73')/items")
CBS_URL = "https://www.cbs.gov.il/he/mediarelease/Pages/default.aspx"
CBS_HEADERS = {**BROWSER, "Accept": "application/json;odata=nometadata"}

# (title regex, category, importance, Israel time or None, Hebrew title builder)
CBS_RULES = [
    (r"^מדדי המחירים לצרכן\s*[–-]\s*(.+)$", "inflation", 3, "18:30", lambda m: f"מדד המחירים לצרכן – {m[1]}"),
    (r"^שינוי במחירי שוק הדירות\s*[–-]\s*(.+)$", "other", 2, "18:30", lambda m: f"מדד מחירי הדירות – {m[1]}"),
    (r"^חשבונות לאומיים:\s*(.+)$", "gdp", 2, None, lambda m: f"אומדן תוצר: {m[1]}"),
    (r"^נתונים מסקר כוח אדם לחודש (.+?)\s*\(נתונים עיקריים\)", "employment", 2, None,
     lambda m: f"סקר כוח אדם – {m[1]}"),
    (r"^השכר הממוצע ברוטו למשרת שכיר בחודש (.+)$", "employment", 2, None,
     lambda m: f"שכר ממוצע ותעסוקה (שכירים) – {m[1]}"),
    (r"^מספר המשרות הפנויות,?\s*(.+)$", "employment", 1, None, lambda m: f"משרות פנויות – {m[1]}"),
    (r"^סחר החוץ של ישראל,\s*([^:]+)", "other", 1, None, lambda m: f"סחר החוץ של ישראל – {m[1]}"),
    (r"^סיכום מאזן התשלומים (.+)$", "other", 1, None, lambda m: f"מאזן התשלומים {m[1]}"),
]


def fetch_cbs(start: date, end: date) -> list[dict]:
    """CBS 'publication forecasts' SharePoint list (the data behind the CBS release calendar)."""
    lo = (start - timedelta(days=1)).isoformat()
    hi = (end + timedelta(days=1)).isoformat()
    params = {"$select": "Title,CbsDateField", "$top": "5000", "$orderby": "CbsDateField",
              "$filter": f"CbsDateField ge datetime'{lo}T00:00:00Z' and CbsDateField le datetime'{hi}T00:00:00Z'"}
    url, items = CBS_LIST, []
    while url:
        r = get(url, CBS_HEADERS, params=params)
        if "json" not in r.headers.get("content-type", ""):
            raise RuntimeError("CBS API returned a non-JSON (blocked?) response")
        data = r.json()
        items += data.get("value", [])
        url, params = data.get("odata.nextLink"), None
    out = []
    for it in items:
        title = re.sub(r"\s+", " ", it.get("Title") or "").strip()
        if not it.get("CbsDateField"):
            continue
        # CbsDateField is midnight Israel time expressed in UTC (e.g. 2026-12-14T22:00:00Z = Dec 15).
        d = datetime.fromisoformat(it["CbsDateField"].replace("Z", "+00:00")).astimezone(IL).date()
        for rx, cat, imp, hhmm, mk in CBS_RULES:
            m = re.search(rx, title)
            if m:
                if hhmm and d.weekday() == 4:  # Friday releases come out before Shabbat
                    hhmm = "14:00"
                out.append(event(local(d, hhmm, IL) if hhmm else d, "IL", cat, mk(m).strip(), "CBS", CBS_URL, imp))
                break
    if not any(e["category"] == "inflation" for e in out):
        raise RuntimeError(f"CBS list returned {len(items)} items but no CPI release")
    return out


def cbs_cpi_rule(start: date, end: date) -> list[dict]:
    """Fallback: CPI on the 15th at 18:30 (14:00 on Fridays, Sunday if Saturday), tentative."""
    out = []
    y, mth = start.year, start.month
    while date(y, mth, 1) <= end:
        d = date(y, mth, 15)
        if d.weekday() == 5:
            d += timedelta(days=1)
        ref = date(y, mth, 1) - timedelta(days=1)
        out.append(event(local(d, "14:00" if d.weekday() == 4 else "18:30", IL), "IL", "inflation",
                         f"מדד המחירים לצרכן – {HE_MONTHS[ref.month - 1]} {ref.year}", "CBS", CBS_URL, 3, True))
        y, mth = (y + 1, 1) if mth == 12 else (y, mth + 1)
    return out


FED_URL = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"


def fetch_fed(start: date, end: date) -> list[dict]:
    """FOMC meetings; the statement is released on the last meeting day at 14:00 ET."""
    page = get(FED_URL).text
    out, year = [], None
    pat = (r"(\d{4}) FOMC Meetings|fomc-meeting__month[^>]*>\s*<strong>([^<]+)</strong>"
           r".*?fomc-meeting__date[^>]*>([^<]+)<")
    for m in re.finditer(pat, page, re.S):
        if m[1]:
            year = int(m[1])
            continue
        if year is None:
            continue
        months, days = m[2].strip(), m[3].strip()
        if "(" in days:  # notation votes, unscheduled meetings
            continue
        dm = re.fullmatch(r"(?:\d{1,2}-)?(\d{1,2})\*?", days)
        if not dm:
            continue
        d = date(year, month_num(months.split("/")[-1]), int(dm[1]))
        out.append(event(local(d, "14:00", NY), "US", "rate_decision", "החלטת ריבית הפד (FOMC)", "Fed", FED_URL, 3))
    if not out:
        raise RuntimeError("No FOMC meetings parsed")
    return out


BLS_RELEASES = [
    ("cpi", "inflation", 3, 'מדד המחירים לצרכן בארה"ב – {}'),
    ("empsit", "employment", 2, 'דוח התעסוקה בארה"ב (NFP ושיעור אבטלה) – {}'),
]


def fetch_bls(start: date, end: date) -> list[dict]:
    """BLS per-release schedule pages (reference month, release date, release time ET)."""
    out = []
    for code, cat, imp, title in BLS_RELEASES:
        url = f"https://www.bls.gov/schedule/news_release/{code}.htm"
        page = get(url, BLS_HEADERS).text
        rows = re.findall(r"<td>\s*([A-Za-z]+ \d{4})\s*</td>\s*<td>\s*([A-Za-z]+)\.? (\d{1,2}), (\d{4})\s*</td>"
                          r"\s*<td>\s*(\d{1,2}):(\d{2}) ([AP]M)\s*</td>", page)
        if not rows:
            raise RuntimeError(f"No rows parsed from {url}")
        for ref, mon, day, yr, hh, mm, ap in rows:
            h = int(hh) % 12 + (12 if ap == "PM" else 0)
            dt = datetime(int(yr), month_num(mon), int(day), h, int(mm), tzinfo=NY)
            out.append(event(dt, "US", cat, title.format(he_period(ref)), "BLS", url, imp))
    return out


BEA_ICS = "https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics"
BEA_URL = "https://www.bea.gov/news/schedule"
BEA_EST = {"advance": "אומדן ראשון", "second": "אומדן שני", "third": "אומדן שלישי", "updated": "אומדן מעודכן"}


def fetch_bea(start: date, end: date) -> list[dict]:
    """BEA release calendar (ICS, UTC times): GDP and Personal Income & Outlays (PCE)."""
    out = []
    for ev in parse_ics(get(BEA_ICS).text):
        s, when = ev["SUMMARY"], ev["DTSTART"]
        if s.startswith("Personal Income and Outlays"):
            per = he_period(s.split(",", 1)[1]) if "," in s else ""
            out.append(event(when, "US", "pce", f'הכנסה והוצאה אישית ומדד PCE בארה"ב – {per}'.rstrip(" –"),
                             "BEA", BEA_URL, 2))
        elif re.match(r"(GDP|Gross Domestic Product)\b", s) and not re.search(r"\bby (State|County)", s):
            q = re.search(r"(\d)(?:st|nd|rd|th) Quarter(?: and Year)? (\d{4})", s)
            est = re.search(r"\((Advance|Second|Third|Updated) Estimate\)", s)
            title = 'תוצר ארה"ב'
            if q:
                title += f" – רבעון {q[1]} {q[2]}"
            if est:
                title += f" ({BEA_EST[est[1].lower()]})"
            out.append(event(when, "US", "gdp", title, "BEA", BEA_URL, 2))
    if not out:
        raise RuntimeError("No GDP/PCE releases in BEA calendar")
    return out


ECB_URL = "https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html"


def fetch_ecb(start: date, end: date) -> list[dict]:
    """ECB Governing Council schedule; the decision is published on the last meeting day, 14:15 CET."""
    page = get(ECB_URL).text
    days = set()
    for d, text in re.findall(r"<dt>\s*(\d{2}/\d{2}/\d{4})\s*</dt>\s*<dd>(.*?)</dd>", page, re.S):
        text = strip_tags(text).lower()
        if "monetary policy meeting" in text and "non-monetary" not in text:
            days.add(datetime.strptime(d, "%d/%m/%Y").date())
    # Two-day meetings: keep only the last day.
    decisions = sorted(d for d in days if d + timedelta(days=1) not in days)
    if not decisions:
        raise RuntimeError("No ECB monetary policy meetings parsed")
    return [event(local(d, "14:15", CET), "EA", "rate_decision", "החלטת ריבית ה-ECB", "ECB", ECB_URL, 3)
            for d in decisions]


EUROSTAT_API = "https://ec.europa.eu/eurostat/o/calendars/eventsJson"
EUROSTAT_URL = "https://ec.europa.eu/eurostat/news/release-calendar"
EUROSTAT_RULES = {
    "Flash estimate inflation euro area": ("inflation", 3, "אינפלציה בגוש האירו (HICP) – אומדן מוקדם, {}"),
    "Inflation (HICP)": ("inflation", 2, "אינפלציה בגוש האירו (HICP) – נתון סופי, {}"),
    "Preliminary flash estimate GDP - EU and euro area": ("gdp", 2, "תוצר גוש האירו – אומדן מוקדם ראשוני, {}"),
    "Flash estimate GDP and employment - EU and euro area": ("gdp", 2, "תוצר ותעסוקה בגוש האירו – אומדן מוקדם, {}"),
    "Unemployment": ("employment", 2, "שיעור האבטלה בגוש האירו – {}"),
}


def eurostat_period(p: str) -> str:
    if m := re.fullmatch(r"Q([1-4])/(\d{4})", p.strip()):
        return f"רבעון {m[1]} {m[2]}"
    return he_period(p)


def fetch_eurostat(start: date, end: date) -> list[dict]:
    """Eurostat release calendar JSON (euro indicators). Releases are at 11:00 CET.

    The endpoint rate-limits large ranges, so query in ~3-month chunks."""
    items: dict[str, dict] = {}
    lo = start
    while lo < end:
        hi = min(lo + timedelta(days=92), end)
        params = {"start": f"{lo.isoformat()}T00:00:00+01:00", "end": f"{hi.isoformat()}T00:00:00+01:00",
                  "theme": "0", "category": "0", "keywords": "", "isEuroindicator": "true",
                  "authorInclude": "", "authorExclude": ""}
        r = get(EUROSTAT_API, params=params)
        for it in r.json():
            items[str(it.get("recordid"))] = it
        lo = hi
        time.sleep(2)
    out = []
    for it in items.values():
        rule = EUROSTAT_RULES.get((it.get("title") or "").strip())
        if not rule or not it.get("start"):
            continue
        cat, imp, title = rule
        # 'start' looks like "2026-12-01T11:00Z" but is Luxembourg local time.
        m = re.match(r"(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?", it["start"])
        d = date.fromisoformat(m[1])
        out.append(event(local(d, m[2] or "11:00", CET), "EA", cat, title.format(eurostat_period(it.get("period", ""))),
                         "Eurostat", EUROSTAT_URL, imp))
    if not out:
        raise RuntimeError("No euro indicator releases matched")
    return out


SOURCES = [
    ("BOI", fetch_boi),
    ("CBS", fetch_cbs),
    ("Fed", fetch_fed),
    ("BLS", fetch_bls),
    ("BEA", fetch_bea),
    ("ECB", fetch_ecb),
    ("Eurostat", fetch_eurostat),
]


# ---------------------------------------------------------------- manual + merge

def load_manual() -> list[dict]:
    import yaml

    if not MANUAL.exists():
        return []
    doc = yaml.safe_load(MANUAL.read_text(encoding="utf-8")) or {}
    out = []
    for i, raw in enumerate(doc.get("events") or []):
        e = dict(raw)
        d = e["date"] if isinstance(e["date"], date) else date.fromisoformat(str(e["date"]))
        if e.get("country") not in COUNTRIES or e.get("category") not in CATEGORIES:
            raise ValueError(f"manual event #{i + 1}: bad country/category")
        if not e.get("title"):
            raise ValueError(f"manual event #{i + 1}: missing title")
        t = e.get("time")
        if t is not None and not isinstance(t, str):  # YAML may read 16:00 as sexagesimal int
            t = f"{int(t) // 60:02d}:{int(t) % 60:02d}"
        when = local(d, t, IL) if t else d
        out.append(event(when, e["country"], e["category"], str(e["title"]), str(e.get("source") or "Manual"),
                         e.get("url"), int(e.get("importance", 2)), bool(e.get("tentative", False))))
    return out


def key(e: dict) -> tuple:
    return e["date"], e["country"], e["category"], e["title"]


def merge(groups: list[list[dict]]) -> list[dict]:
    """De-duplicate; earlier groups (automated) win, and confirmed entries beat tentative ones."""
    best: dict[tuple, dict] = {}
    for g in groups:
        for e in g:
            k = key(e)
            if k not in best or (best[k].get("tentative") and not e.get("tentative")):
                best[k] = e
    return list(best.values())


def load_previous() -> list[dict]:
    try:
        return json.loads(OUT.read_text(encoding="utf-8")).get("events", [])
    except Exception:
        return []


def main() -> int:
    today = datetime.now(IL).date()
    start, end = today - timedelta(days=DAYS_BACK), today + timedelta(days=DAYS_AHEAD)
    previous = load_previous()
    automated, statuses = [], []

    for name, fn in SOURCES:
        prev = [e for e in previous if e.get("source") == name]
        try:
            evs = fn(start, end)
            # Schedules often list only future dates; keep past events from before the fetched range.
            first = min((e["date"] for e in evs), default="")
            fresh = {key(e) for e in evs}
            evs += [e for e in prev if e["date"] < min(first, today.isoformat()) and key(e) not in fresh]
            status = {"name": name, "status": "ok"}
        except Exception as e:
            print(f"[calendar] {name} failed: {e}", file=sys.stderr)
            evs = prev
            status = {"name": name, "status": "error", "error": f"{type(e).__name__}: {e}"[:300]}
        if name == "CBS" and not any(x["category"] == "inflation" and x["date"] >= today.isoformat() for x in evs):
            evs += cbs_cpi_rule(today, end)
        automated.append(evs)
        statuses.append((status, evs))

    try:
        manual = load_manual()
        man_status = {"name": "Manual", "status": "manual"}
    except Exception as e:
        print(f"[calendar] manual/calendar.yaml failed: {e}", file=sys.stderr)
        manual = [e for e in previous if e.get("source") not in {n for n, _ in SOURCES}]
        man_status = {"name": "Manual", "status": "error", "error": f"{type(e).__name__}: {e}"[:300]}
    statuses.append((man_status, manual))

    lo, hi = start.isoformat(), end.isoformat()
    events = [e for e in merge(automated + [manual]) if lo <= e["date"] <= hi]
    events.sort(key=lambda e: (e["date"], e.get("time", ""), -e["importance"], e["country"], e["title"]))

    sources = []
    for st, evs in statuses:
        st["count"] = sum(1 for e in evs if lo <= e["date"] <= hi)
        sources.append({k: st[k] for k in ("name", "status", "count", "error") if k in st})

    OUT.parent.mkdir(parents=True, exist_ok=True)
    doc = {"generated_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"), "events": events, "sources": sources}
    # One event per line: compact but diff-friendly.
    lines = ",\n".join(json.dumps(e, ensure_ascii=False) for e in events)
    OUT.write_text(f'{{"generated_at": "{doc["generated_at"]}",\n"events": [\n{lines}\n],\n'
                   f'"sources": {json.dumps(sources, ensure_ascii=False)}}}\n', encoding="utf-8")

    for s in sources:
        print(f"  {s['name']:<9} {s['status']:<7} {s['count']:>4}  {s.get('error', '')}")
    upcoming = [e for e in events if today.isoformat() <= e["date"] <= (today + timedelta(days=60)).isoformat()]
    print(f"[calendar] {len(events)} events written to {OUT.relative_to(ROOT)}; next 60 days:")
    for e in upcoming:
        print(f"  {e['date']} {e.get('time', '     ')} {e['country']} {e['importance']} {e['title']}"
              f"{' (tentative)' if e.get('tentative') else ''}")
    return 0


if __name__ == "__main__":
    try:
        main()
    except Exception:  # never fail the pipeline
        traceback.print_exc()
    sys.exit(0)
