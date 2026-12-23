"""Refreshes the site's own data files. No Claude, no account and no key needed: Python 3 and Google Chrome.
  python3 update/run.py ships [--totals]   port line-ups, about 2 minutes, worth doing daily; --totals leaves out ship names
  python3 update/run.py prices             World Bank monthly prices, the daily rupee rate and ships a day through the straits, a few seconds
  python3 update/run.py trade [year]       who buys from whom, about 20 minutes, worth doing monthly
Headlines have their own script, fetch_news.py. New files replace the old ones only when they look complete."""
import datetime, json, os, shutil, subprocess, sys, tempfile, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(HERE, "..", "site")
CODES = "https://comtradeapi.un.org/files/v1/app/reference/"
REPORTED = "https://comtradeapi.un.org/public/v1/preview/C/A/HS?partner2Code=0&customsCode=C00&motCode=0&cmdCode=TOTAL&flowCode=X&partnerCode=0&period="


def run(script, *args):
    subprocess.run([sys.executable, "-I", os.path.join(HERE, script), *args], check=True)


def swap(new, name, good):
    data = json.load(open(new))
    if not good(data):
        raise SystemExit(f"{name} looks incomplete, so the old file was kept")
    shutil.copy(new, os.path.join(SITE, name))
    print(name, "updated")


def countries(year):
    for wait in (5, 30, 60, 120, 0):
        try:
            req = urllib.request.Request(REPORTED + str(year), headers={"User-Agent": "Mozilla/5.0"})
            return {r["reporterCode"] for r in json.load(urllib.request.urlopen(req, timeout=60))["data"]}
        except (OSError, ValueError) as e:  # busy, or an answer cut short
            print("retry", year, repr(e)[:90], flush=True)
            time.sleep(wait)
    raise SystemExit("UN Comtrade did not answer, so the old trade file was kept")


def best_year():
    """Countries file a year's trade over the following months: move on only once India and nearly as many others as the year before have."""
    now = json.load(open(os.path.join(SITE, "trade.json")))["year"]
    if now + 1 >= datetime.date.today().year:
        return now
    old, new = countries(now), countries(now + 1)
    print(f"countries with figures: {len(old)} for {now}, {len(new)} for {now + 1}")
    return now + 1 if 699 in new and len(new) >= .8 * len(old) else now


if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else "ships"
    if what == "ships":
        work = tempfile.mkdtemp(prefix="ships-")
        run("fetch_ships.py", work)
        out = os.path.join(work, "ships.json")
        run("build_ships.py", work, out, *(a for a in sys.argv[2:] if a == "--totals"))
        swap(out, "ships.json", lambda d: d["count"] >= 25 and d["checked"] >= 12 and "kandla" in d["ports"])
    elif what == "prices":
        out = os.path.join(tempfile.mkdtemp(prefix="prices-"), "prices.json")
        run("fetch_prices.py", out)
        swap(out, "prices.json", lambda d: len(d["series"]["v"]) == 19 and all(len(v) == 13 and min(v) > 0 for v in d["series"]["v"].values()) and 40 < d["inr"]["v"] < 250)
    elif what == "trade":
        year = sys.argv[2] if len(sys.argv) > 2 else str(best_year())
        work = os.path.join(tempfile.gettempdir(), f"trade-{year}-{datetime.date.today():%Y%m}")  # same folder all month, so a stopped run resumes
        os.makedirs(work, exist_ok=True)
        for f, name in (("partnerAreas.json", "ref_partners.json"), ("Reporters.json", "ref_reporters.json")):
            open(os.path.join(work, name), "wb").write(urllib.request.urlopen(CODES + f, timeout=30).read())
        run("fetch_trade.py", year, work)
        out = os.path.join(work, "trade.json")
        run("build_trade.py", year, work, work, out)
        swap(out, "trade.json", lambda d: len(d["crops"]) == 18 and all(len(c["p"]) >= 40 for c in d["crops"]))
    else:
        raise SystemExit(__doc__)
