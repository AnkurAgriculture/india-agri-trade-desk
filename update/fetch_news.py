"""Reads the latest headlines from the trusted feeds, keeps those about farm trade, and writes headlines.json. No key needed.
Usage: python3 fetch_news.py <old headlines.json, may be missing> <new headlines.json> [--gap MINUTES]
With --gap it does nothing when the last scan is newer than that. Only title, link, time and source are kept, never the article."""
import datetime as dt, gzip, html, json, os, re, sys, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime

HERE = os.path.dirname(os.path.abspath(__file__))
UTC, IST = dt.timezone.utc, dt.timezone(dt.timedelta(hours=5, minutes=30))
NOW = dt.datetime.now(UTC).replace(microsecond=0)
KEEP_DAYS, MOST, PER_SITE = 7, 90, 30

CROP = r"rice|basmati|paddy|wheat|flour|maize|corn|millets?|grains?|foodgrains?|cereals?|sugar|sugarcane|jaggery|ethanol|cotton|jute|palm oil|edible oils?|vegetable oils?|cooking oil|soy\w*|sunflower|mustard|rapeseed|groundnuts?|sesame|castor|oilseeds?|oilmeals?|pulses|tur|urad|moong|chana|gram|lentils?|yellow peas?|spices?|pepper|cardamom|turmeric|chill?i(?:es)?|cumin|jeera|coriander|ginger|garlic|tea|coffee|rubber|cocoa|cashews?|arecanuts?|coconuts?|copra|almonds?|onions?|potato(?:es)?|tomato(?:es)?|vegetables?|fruits?|mango(?:es)?|grapes?|bananas?|apples?|pomegranates?|makhana|shrimps?|prawns?|seafood|marine products?|fish|fisher\w*|aquaculture|meat|beef|poultry|chicken|eggs?|dairy|milk|honey|tobacco|fertili[sz]ers?|urea|dap|potash|seeds?|crops?|kharif|rabi|sowing|monsoon|harvests?|farm(?:s|ers?|ing)?|agri\w*|horticultur\w*|food"
DEAL = r"exports?|exporters?|imports?|importers?|tariffs?|customs dut(?:y|ies)|import dut(?:y|ies)|export dut(?:y|ies)|anti-dumping|trade (?:deals?|pacts?|agreements?|talks|deficit|policy|war)|free trade|fta|ftas|cepa|ceta|dgft|rodtep|ecgc|wto"
SEA = r"hormuz|red sea|suez|bab[- ]el[- ]mandeb|houthis?|ocean freight|sea freight|freight rates?|container (?:rates?|shipping|lines?|freight)|shipping (?:lines?|rates?|costs?|routes?)|war[- ]risk|maersk|hapag-lloyd|cma cgm|jnpa|nhava sheva|mundra|kandla|vizhinjam|cargo ships?|major ports"
NOT = r"share price|stocks? to|sensex|nifty|ipo|box office|cricket|recipe|electronics?|smartphones?|semiconductors?|chips?|nvidia|defence|gold|silver|crude oil|petrol|diesel|\blng\b|\blpg\b|steel|tender|bids? for|quotation|recruitment|vacancy|corrigendum"
W = lambda p: re.compile(rf"\b(?:{p})\b", re.I)
CROP, TRADE, SHIP, NOT, INDIA = W(CROP), W(DEAL), W(SEA), W(NOT), W(r"india|indian|india's|indo-\w+")

farm = lambda t: bool(CROP.search(t) or TRADE.search(t) or SHIP.search(t)) and not (NOT.search(t) and not CROP.search(t))
strict = lambda t: bool(SHIP.search(t) or (CROP.search(t) and (TRADE.search(t) or INDIA.search(t) or re.search(r"\bprices?|shortage|output|production", t, re.I))) or (TRADE.search(t) and INDIA.search(t))) and not (NOT.search(t) and not CROP.search(t))
crops = lambda t: bool(CROP.search(t) or SHIP.search(t)) and not W(r"tender|bids? for|quotation|recruitment|vacancy|corrigendum").search(t)
europe = lambda t: bool(INDIA.search(t) or re.search(r"deforestation|(?:food|agri\w*|rice|sugar|spices?|coffee|tea).*imports?|imports? of", t, re.I))
line = lambda t: bool(W(r"india|indian sub ?continent|worldwide|middle east|gulf|red sea|suez|hormuz").search(t))
FEEDS = [  # source, address, how to read it, which titles count
    ("Press Information Bureau", "https://www.pib.gov.in/allRel.aspx?reg=48&lang=1", "pib", strict),
    ("DGFT", "https://www.dgft.gov.in/CP/?opt=notification", "dgft", crops),
    ("DGFT", "https://www.dgft.gov.in/CP/index.jsp?opt=public-notice", "dgft", crops),
    ("APEDA", "https://apeda.gov.in/announcements", "apeda", lambda t: not W(r"tenders?|bids?|quotations?|layout plan|recruitment|vacancy|corrigendum|empanelment|walk-in|interview|posts? of|filling up").search(t)),
    ("Reserve Bank of India", "https://www.rbi.org.in/pressreleases_rss.xml", "rss", lambda t: bool(re.search(r"monetary policy|export|foreign trade", t, re.I))),
    ("FAO", "https://www.fao.org/feeds/fao-newsroom-rss", "rss", farm),
    ("World Trade Organization", "https://www.wto.org/library/rss/latest_news_e.xml", "rss", lambda t: bool(CROP.search(t) or re.search(r"india|export|import|tariff|goods trade|trade (?:forecast|barometer)", t, re.I))),
    ("US Trade Representative", "https://ustr.gov/rss.xml", "rss", lambda t: bool(INDIA.search(t) or re.search(r"section 301|reciprocal", t, re.I))),
    ("US Federal Register", "https://www.federalregister.gov/api/v1/documents.json?per_page=20&order=newest&conditions%5Bterm%5D=India&conditions%5Bagencies%5D%5B%5D=trade-representative-office-of-united-states&conditions%5Bagencies%5D%5B%5D=international-trade-administration&fields%5B%5D=title&fields%5B%5D=html_url&fields%5B%5D=publication_date", "fr", lambda t: bool(CROP.search(t) or re.search(r"India.*(tariff|section 301|trade)|(tariff|section 301).*India", t, re.I))),
    ("European Commission", "https://policy.trade.ec.europa.eu/node/2/rss_en", "rss", europe),
    ("European Commission", "https://agriculture.ec.europa.eu/node/2/rss_en", "rss", europe),
    ("European Commission", "https://food.ec.europa.eu/node/2/rss_en", "rss", lambda t: strict(t) or bool(re.search(r"residue|pesticide|import control|contaminant|aflatoxin", t, re.I))),
    ("UN News", "https://news.un.org/feed/subscribe/en/news/topic/economic-development/feed/rss.xml", "rss", strict),
    ("Maersk", "https://www.maersk.com/news/category/rate-announcements", "maersk", line),
    ("The Hindu BusinessLine", "https://www.thehindubusinessline.com/economy/agri-business/feeder/default.rss", "rss", farm),
    ("The Hindu BusinessLine", "https://www.thehindubusinessline.com/economy/logistics/feeder/default.rss", "rss", strict),
    ("The Hindu", "https://www.thehindu.com/sci-tech/agriculture/feeder/default.rss", "rss", farm),
    ("Business Standard", "https://www.business-standard.com/rss/markets/commodities-10608.rss", "rss", crops),
    ("Business Standard", "https://www.business-standard.com/rss/economy-102.rss", "rss", strict),
    ("Mint", "https://www.livemint.com/rss/economy", "rss", strict),
    ("Al Jazeera", "https://www.aljazeera.com/xml/rss/all.xml", "rss", strict),
    ("BBC News", "https://feeds.bbci.co.uk/news/business/rss.xml", "rss", strict)]
TOPICS = [(n, W(p)) for n, p in [("Deals", r"trade (?:deals?|pacts?|agreements?|talks)|free trade|ftas?|cepa|ceta"), ("Freight", SEA + r"|freight|shipping|containers?|ports?|surcharge|logistics|vessels?|cargo"), ("Rules", r"dut(?:y|ies)|tariffs?|ban(?:s|ned)?|curbs?|quotas?|notif\w+|amendments?|policy|rules?|regulations?|inspections?|residues?|anti-dumping|stock limits?|draft|procedure|trade notice|advisory"),
          ("Prices", r"prices?|per (?:tonne|quintal|kg)|cheaper|costl\w+|inflation|msp"), ("Trade", DEAL + r"|shipments?"), ("Crops", r"sowing|crops?|kharif|rabi|monsoon|acreage|area|output|production|harvests?|yields?|sown"), ("Money", r"rupee|rbi|credit|monetary")]]


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; AgriTradeDesk/1.0)", "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=25) as r:
        body = r.read(3_000_000)
    return (gzip.decompress(body) if body[:2] == b"\x1f\x8b" else body).decode("utf-8", "replace")


def clean(t):
    t = re.sub(r"<!\[CDATA\[(.*?)\]\]>", r"\1", t or "", flags=re.S)
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", html.unescape(t)))).strip()


def when(text):
    text = clean(text)
    try:
        d = parsedate_to_datetime(re.sub(r"\bZ$", "+0000", text))
    except (ValueError, TypeError):
        try:
            d = dt.datetime.fromisoformat(text.replace("Z", "+00:00"))
        except ValueError:
            return None
    return d


def rss(body, _):
    for x in re.findall(r"<item\b.*?</item>", body, re.S):
        part = lambda tag: (re.search(rf"<{tag}\b[^>]*>(.*?)</{tag}>", x, re.S) or [None, ""])[1]
        d = when(part("pubDate") or part("dc:date"))
        if d:  # midnight stamps are dates without a time
            yield clean(part("title")), clean(part("link")), d, (d.hour, d.minute, d.second) in ((0, 0, 0), (12, 0, 0))


def pib(body, base):  # today's releases, without times: the first scan that sees one sets its time
    for u, t in re.findall(r"<a[^>]+href=['\"]?([^'\" >]*PRID=\d+[^'\" >]*)[^>]*>(.*?)</a>", body, re.S):
        yield clean(t), "https://www.pib.gov.in/PressReleasePage.aspx?PRID=" + re.search(r"PRID=(\d+)", u)[1] + "&reg=48&lang=1", None, False


def dgft(body, base):
    for row in re.findall(r"<tr>\s*<td>\d+</td>.*?</tr>", body, re.S)[:40]:
        cells = [clean(c) for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
        link, stamp = re.search(r'href="(https://content\.dgft\.gov\.in/[^"]+)"', row), next((c for c in cells if re.fullmatch(r"\d\d/\d\d/\d{4} \d\d:\d\d:\d\d", c)), None)
        if link and stamp and len(cells) > 3:
            yield cells[3], clean(link[1]), dt.datetime.strptime(stamp, "%d/%m/%Y %H:%M:%S").replace(tzinfo=IST), False


def apeda(body, base):
    for t, day, u in re.findall(r"<li>(.*?)<br>\s*<span>(\d{1,2} \w+, \d{4})[^<]*</span>.*?href=\"([^\"]+)\"", body, re.S):
        yield clean(t), urllib.parse.quote(urllib.parse.urljoin(base, html.unescape(u)), safe=":/?&=%#"), dt.datetime.strptime(day, "%d %B, %Y").replace(tzinfo=IST), True


def maersk(body, base):
    for u, t, day in re.findall(r'<a href="(/news/articles/[^"]+)"[^>]*teaser__title.*?>(.*?)</a>.*?timestamp[^>]*>\s*(\d{1,2} \w{3} \d{4})', body, re.S):
        yield clean(t), urllib.parse.urljoin(base, u), dt.datetime.strptime(day, "%d %b %Y").replace(tzinfo=UTC), True


def fr(body, base):
    for r in json.loads(body)["results"]:
        yield clean(r["title"]), r["html_url"], dt.datetime.fromisoformat(r["publication_date"]).replace(tzinfo=UTC), True


TRUST = {x["n"]: x["d"] for g in json.load(open(os.path.join(HERE, "..", "site", "data.json")))["trust"] for x in g["v"]}


def read(feed):
    name, url, how, keep = feed
    out, seen = [], 0
    for title, link, d, day in globals()[how](get(url), url):
        seen += 1
        p = urllib.parse.urlsplit(link)
        if p.scheme not in ("http", "https") or not any(p.hostname == s or (p.hostname or "").endswith("." + s) for s in TRUST[name]):
            continue
        query = "" if how == "rss" and "at_medium" in p.query else p.query
        if len(title) > 14 and re.search("[A-Za-z]{3}", title) and keep(title):
            out.append((title, urllib.parse.urlunsplit(("https", p.netloc, p.path, query, "")), d, day))
    if not seen:
        raise ValueError("the page was read but held no entries")
    return out


def main(old, new, gap):
    try:
        last = json.load(open(old))
        age = NOW - dt.datetime.fromisoformat(last["at"])
    except (OSError, ValueError, KeyError):
        last, age = {"items": []}, dt.timedelta.max
    if gap and age < dt.timedelta(minutes=gap):
        print(f"last scan was {age.seconds // 60} minutes ago, nothing to do")
        return
    before, found, failed = {i["u"]: i for i in last["items"]}, [], []

    def safe(feed):
        try:
            return feed, read(feed), None
        except Exception as e:  # one dead feed must not stop the scan
            return feed, [], repr(e)[:120]
    with ThreadPoolExecutor(12) as ex:
        for feed, items, err in ex.map(safe, FEEDS):
            print(f"{'FAIL' if err else 'ok  '} {len(items):3} {feed[0]} {urllib.parse.urlsplit(feed[1]).netloc} {err or ''}")
            if err:
                failed.append(feed[0])
            for title, link, d, day in items:
                was = before.get(link)
                if d is None:
                    d = dt.datetime.fromisoformat(was["d"]) if was else NOW
                if d.tzinfo is None:
                    d = d.replace(tzinfo=IST)
                item = {"t": title if len(title) <= 170 else title[:167].rsplit(" ", 1)[0] + "…", "u": link, "n": feed[0], "k": next((k for k, r in TOPICS if r.search(title)), "Farm")}
                if day:  # only the day is known, so it sorts by when a scan first saw it, but never outside that day
                    item["day"] = f"{d:%Y-%m-%d}"
                    first = dt.datetime.fromisoformat(was["d"]) if was else NOW
                    d = min(first, d.replace(hour=18, minute=0, second=0))
                item["d"] = min(d.astimezone(UTC), NOW).replace(microsecond=0).isoformat()
                found.append(item)
    if len(failed) > len(FEEDS) / 2:
        raise SystemExit("most feeds could not be read, so the old list was kept")
    urls, words, per, items = {i["u"] for i in found}, set(), {}, []
    for i in sorted(found + [i for i in last["items"] if i["u"] not in urls and i["n"] in TRUST], key=lambda i: i["d"], reverse=True):
        key = re.sub(r"\W+", "", i["t"].lower())[:60]
        if key in words or per.get(i["n"], 0) >= PER_SITE or NOW - dt.datetime.fromisoformat(i["d"]) > dt.timedelta(days=KEEP_DAYS):
            continue
        words.add(key); per[i["n"]] = per.get(i["n"], 0) + 1; items.append(i)
    json.dump({"at": NOW.isoformat(), "ok": len(FEEDS) - len(failed), "of": len(FEEDS), "failed": sorted(set(failed)), "items": items[:MOST]}, open(new, "w"), ensure_ascii=False, separators=(",", ":"))
    print(f"{len(items[:MOST])} headlines, {len(FEEDS) - len(failed)} of {len(FEEDS)} feeds answered")


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    g = next((int(sys.argv[i + 1]) for i, a in enumerate(sys.argv) if a == "--gap"), 0)
    main(args[0], args[1], g)
