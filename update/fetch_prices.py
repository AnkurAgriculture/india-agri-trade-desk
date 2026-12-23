"""World Bank monthly commodity prices (CC BY 4.0), the daily dollar rate in rupees (European Central Bank rates through frankfurter.dev)
and ships a day through five sea passages (IMF PortWatch). No key needed.
Usage: python3 fetch_prices.py <prices.json>"""
import datetime, io, json, re, sys, urllib.parse, urllib.request, zipfile
import xml.etree.ElementTree as ET

PAGE = "https://www.worldbank.org/en/research/commodity-markets"
RATES = "https://api.frankfurter.dev/v1/{}..?base=USD&symbols=INR"
MONTHS = 13
COLS = {  # the site's price id: World Bank column, and what turns its unit into the site's
    "p_rth": ("Rice, Thai 5%", 1), "p_rvn": ("Rice, Viet Namese 5%", 1), "p_whe": ("Wheat, US HRW", 1), "p_mai": ("Maize", 1), "p_pal": ("Palm oil", 1), "p_soo": ("Soybean oil", 1), "p_som": ("Soybean meal", 1),
    "p_gnu": ("Groundnuts", 1), "p_cno": ("Coconut oil", 1), "p_sug": ("Sugar, world", 1000), "p_cot": ("Cotton, A Index", 1000), "p_ara": ("Coffee, Arabica", 1000), "p_rob": ("Coffee, Robusta", 1000),
    "p_tea": ("Tea, Kolkata", 1000), "p_rub": ("Rubber, RSS3", 1000), "p_ure": ("Urea", 1), "p_dap": ("DAP", 1), "p_fis": ("Fish meal", 1), "p_bre": ("Crude oil, Brent", 1)}
NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=60).read()


def monthly():
    book = re.search(r'https://thedocs\.worldbank\.org/[^"\s]*CMO-Historical-Data-Monthly\.xlsx', get(PAGE).decode("utf-8", "replace"))
    if not book:
        raise SystemExit("the World Bank page no longer links its monthly price workbook")
    z = zipfile.ZipFile(io.BytesIO(get(book[0])))
    words = ["".join(t.text or "" for t in s.iter("{%s}t" % NS["m"])) for s in ET.fromstring(z.read("xl/sharedStrings.xml"))]
    for name in sorted(n for n in z.namelist() if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n)):
        rows = []
        for row in ET.fromstring(z.read(name)).findall(".//m:row", NS):
            cells = {}
            for c in row:
                v = c.find("m:v", NS)
                if v is not None:
                    cells[re.match(r"[A-Z]+", c.get("r"))[0]] = words[int(v.text)] if c.get("t") == "s" else v.text
            rows.append(cells)
        head = next((r for r in rows[:12] if "Palm oil" in r.values() and "Maize" in r.values()), None)
        if head:
            break
    else:
        raise SystemExit("the price sheet was not found in the World Bank workbook")
    col = {re.sub(r"[\s*]+$", "", t): c for c, t in head.items()}
    months = [r for r in rows if re.fullmatch(r"\d{4}M\d\d", r.get("A", ""))][-MONTHS:]
    dates = [datetime.date(int(r["A"][:4]), int(r["A"][5:]), 15) for r in months]
    out = {}
    for i, (title, times) in COLS.items():
        out[i] = [round(float(r[col[title]]) * times, 1) for r in months]  # a missing month stops the update and the old file stays
    made = next(re.search(r"Updated on (\w+ \d+, \d{4})", t)[1] for r in rows[:6] for t in r.values() if "Updated on" in t)
    d = datetime.datetime.strptime(made, "%B %d, %Y")
    return {"t": f"World Bank Pink Sheet, {d.day} {d:%b %Y}", "u": PAGE}, {"base": 0, "labels": [f"{d:%b %Y}" for d in dates], "dates": [d.isoformat() for d in dates], "v": out}


def rupee():
    start = datetime.date.today() - datetime.timedelta(days=90)
    days = sorted((d, r["INR"]) for d, r in json.loads(get(RATES.format(start)))["rates"].items())
    (d0, v0), (d1, v1) = days[-2:]
    return {"v": v1, "d": d1, "prev": v0, "prevDate": d0, "days": days[-60:]}


def passages():
    """Average ships a day over the last seven days on record, beside the 2025 average."""
    base = "https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services/Daily_Chokepoints_Data/FeatureServer/0/query?"
    names = {"Strait of Hormuz": "hormuz", "Bab el-Mandeb Strait": "redsea", "Suez Canal": "suez", "Cape of Good Hope": "cape", "Malacca Strait": "malacca"}
    here = "portname IN (%s) AND date %s" % (",".join(f"'{n}'" for n in names), "{}")
    ask = lambda **q: [f["attributes"] for f in json.loads(get(base + urllib.parse.urlencode({**q, "f": "json"})))["features"]]
    since = datetime.date.today() - datetime.timedelta(days=45)
    rows = ask(where=here.format(f">= DATE '{since}'"), outFields="date,portname,n_total", orderByFields="date DESC", resultRecordCount=400)
    day = lambda v: str(v)[:10] if isinstance(v, str) else datetime.datetime.fromtimestamp(v / 1000, datetime.timezone.utc).date().isoformat()
    last = min(max(day(r["date"]) for r in rows if r["portname"] == n) for n in names)
    start = (datetime.date.fromisoformat(last) - datetime.timedelta(days=6)).isoformat()
    stats = json.dumps([{"statisticType": "avg", "onStatisticField": "n_total", "outStatisticFieldName": "a"}])
    usual = {r["portname"]: r["a"] for r in ask(where=here.format("BETWEEN DATE '2025-01-01' AND DATE '2025-12-31'"), groupByFieldsForStatistics="portname", outStatistics=stats)}
    out = {}
    for n, i in names.items():
        week = [r["n_total"] for r in rows if r["portname"] == n and start <= day(r["date"]) <= last]
        if len(week) != 7:
            raise ValueError(f"{n} has {len(week)} days in the week to {last}")
        out[i] = [round(sum(week) / 7, 1), round(usual[n], 1)]
    return {"d": last, "v": out}


pink, series = monthly()
data = {"inr": rupee(), "pink": pink, "series": series}
try:
    data["transits"] = passages()
    print("ships a day, week to", data["transits"]["d"], data["transits"]["v"])
except (OSError, ValueError, KeyError) as e:  # the page then shows its last known counts with their date
    print("PortWatch could not be read:", repr(e)[:150])
json.dump(data, open(sys.argv[1], "w"), separators=(",", ":"))
print(pink["t"], series["labels"][0], "to", series["labels"][-1])
