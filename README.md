# דשבורד מאקרו – ישראל ועולם

דשבורד סטטי שמתעדכן אוטומטית: GitHub Actions מושך נתונים פעמיים ביום, בונה את האתר ומפרסם ל-GitHub Pages.

```
etl/series.yaml      מרשם הסדרות והגרפים (מקור האמת)
etl/sources.py       מתאמי מקורות: boi, cbs_price, ecb, eurostat, bis, treasury, fred, worldbank, yahoo
etl/run.py           ETL: משיכה → טרנספורמציות → web/public/data
manual/<id>.csv      סדרות בהזנה ידנית (date,value)
web/                 אפליקציית React + ECharts
.github/workflows/   עדכון ופריסה אוטומטיים
```

## הרצה מקומית

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r etl\requirements.txt
.\.venv\Scripts\python etl\run.py            # כל הסדרות
.\.venv\Scripts\python etl\run.py --only il_cpi_yoy,spx
cd web; npm install; npm run dev
```

## הוספת סדרה

מוסיפים רשומה ל-`series:` ב-[etl/series.yaml](etl/series.yaml) (פירוט השדות בראש הקובץ), ומפנים אליה מגרף ב-`charts:`.

| מקור | `source` | `params` |
|---|---|---|
| בנק ישראל (SDMX) | `boi` | `{flow: PRI, code: CP_PCHYTY}` |
| הלמ"ס – מדדי מחירים | `cbs_price` | `{id: 120010}` |
| ECB | `ecb` | `{flow: FM, key: D.U2.EUR.4F.KR.DFR.LEV}` |
| Eurostat | `eurostat` | `{dataset: prc_hicp_minr, filters: {geo: EA, unit: RCH_A, coicop18: TOTAL, freq: M}}` |
| BIS (ריביות בנקים מרכזיים) | `bis` | `{flow: WS_CBPOL, key: D.US}` |
| US Treasury | `treasury` | `{tenor: "10 Yr"}` |
| OECD | `oecd` | `{flow: "OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0", key: USA.M.N.CPI.PA._T.N.GY}` |
| BLS (ארה"ב) | `bls` + `incremental: true` | `{id: CUUR0000SA0}` (בלי מפתח המכסה היומית נגמרת מהר) |
| FRED | `fred` | `{id: CPIAUCSL}` (לא יציב מ-GitHub Actions) |
| World Bank | `worldbank` | `{indicator: NY.GDP.MKTP.KD.ZG, country: ISR}` |
| Yahoo Finance | `yahoo` | `{symbol: "^GSPC"}` |
| ידני | `manual` | קובץ `manual/<id>.csv` |
| מחושב | `derived` | `{op: sub\|add\|ratio, a: <id>, b: <id>, align: M}` או `{op: copy, a: <id>}` + `transform` |

שמות קודים של בנק ישראל: `https://edge.boi.gov.il/FusionEdgeServer/sdmx/v2/structure/dataflow/BOI.STATISTICS/<FLOW>/1.0?references=all&format=sdmx-json` (רשימת `CL_SERIES_CODE_*`).

אם מקור נכשל, הנתון האחרון נשמר והסדרה מסומנת `stale` בלשונית "סטטוס נתונים".

## לוח פרסומים כלכליים

`etl/release_calendar.py` (רץ ב-Actions אחרי `run.py`) בונה את `web/public/data/calendar.json`: אירועים מ-45 יום אחורה עד 400 יום קדימה, בשעון ישראל.

| מקור | מה | איך |
|---|---|---|
| בנק ישראל | החלטות ריבית (16:00) | טבלת "Interest rate announcement dates" ב-boi.org.il (סריקה מדף המדיניות המוניטרית) |
| הלמ"ס | מדד המחירים לצרכן, מחירי דירות, אומדני תוצר, סקר כוח אדם, שכר, משרות פנויות, סחר חוץ, מאזן תשלומים | רשימת SharePoint "תחזיות פרסום" (`/he/_api/web/lists(guid'42a5add2-…')`) |
| Fed | החלטות FOMC (14:00 ET) | `fomccalendars.htm` |
| BLS | CPI, דוח התעסוקה (8:30 ET) | דפי `schedule/news_release/{cpi,empsit}.htm` (דורש User-Agent עם מייל; ניתן לקבוע `BLS_CONTACT`) |
| BEA | תוצר, הכנסה והוצאה אישית / PCE | קובץ ICS של לוח הפרסומים |
| ECB | החלטות ריבית (14:15 CET) | לוח ישיבות מועצת הנגידים |
| Eurostat | HICP מוקדם וסופי, תוצר מוקדם, אבטלה (11:00 CET) | `ec.europa.eu/eurostat/o/calendars/eventsJson` |

כשל במקור לא מפיל את הריצה: נשמרים האירועים שלו מהקובץ הקודם והמקור מסומן `error` ב-`sources`. אם אין נתוני הלמ"ס כלל, נוצרים מועדי מדד משוערים (ה-15 בחודש, `tentative`).

**אירועים ידניים:** מוסיפים ל-`events:` ב-[manual/calendar.yaml](manual/calendar.yaml) (פירוט השדות בראש הקובץ), למשל:

```yaml
  - date: 2027-03-01
    time: "16:00"          # שעון ישראל, במירכאות
    country: IL            # IL | US | EA
    category: other        # rate_decision | inflation | employment | gdp | pce | other
    title: פרסום דוח בנק ישראל
    source: BOI
    importance: 2          # 1-3
    tentative: true        # אם המועד טרם אושר
```

אירוע אוטומטי זהה (תאריך, מדינה, קטגוריה וכותרת) גובר על הידני. בדיקה מקומית: `.\.venv\Scripts\python etl\release_calendar.py`.
