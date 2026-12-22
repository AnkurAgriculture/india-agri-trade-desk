"""Who buys which crop from whom, from the UN Comtrade public preview (no key, 500 rows a call).
Usage: python3 fetch_trade.py <year> <cache folder>. Answers are cached, so a stopped run picks up where it left off."""
import json, os, sys, time, urllib.error, urllib.request

YEAR, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
HS = {"rice": "1006", "wheat": "1001", "maize": "1005", "soy": "1201", "meal": "2304", "palm": "1511", "soyoil": "1507", "sunoil": "1512",
      "sugar": "1701", "cotton": "5201", "coffee": "0901", "tea": "0902", "pulses": "0713", "shrimp": "0306", "beef": "0202", "nuts": "0801", "chilli": "0904", "nfert": "3102"}
BASE = "https://comtradeapi.un.org/public/v1/preview/C/A/HS?partner2Code=0&customsCode=C00&motCode=0"
KEEP = ("reporterCode", "partnerCode", "flowCode", "refYear", "netWgt", "qty", "qtyUnitCode", "primaryValue", "isNetWgtEstimated")


def get(name, query):
    path = os.path.join(OUT, f"{YEAR}_{name}.json")
    if os.path.exists(path):
        return json.load(open(path))
    for attempt in range(8):
        try:
            req = urllib.request.Request(f"{BASE}&period={YEAR}{query}", headers={"User-Agent": "Mozilla/5.0"})
            rows = [{k: r.get(k) for k in KEEP} for r in json.load(urllib.request.urlopen(req, timeout=30))["data"]]
            json.dump(rows, open(path, "w"))
            time.sleep(3)
            return rows
        except (urllib.error.URLError, TimeoutError, ValueError) as e:
            print("retry", name, repr(e)[:90], flush=True)
            time.sleep(15 * (attempt + 1))
    raise SystemExit(f"gave up on {name}")


for crop, hs in HS.items():
    q = f"&cmdCode={hs}"
    world_in = get(f"{crop}_Mworld", q + "&flowCode=M&partnerCode=0")
    world_out = get(f"{crop}_Xworld", q + "&flowCode=X&partnerCode=0")
    sellers = [r["reporterCode"] for r in sorted(world_out, key=lambda r: -(r["primaryValue"] or 0))[:9]]
    if 699 not in sellers:
        sellers[-1] = 699
    for i in range(0, 9, 3):
        codes = ",".join(map(str, sellers[i:i + 3]))
        a = get(f"{crop}_M_by{i}", q + f"&flowCode=M&partnerCode={codes}")
        b = get(f"{crop}_X_by{i}", q + f"&flowCode=X&reporterCode={codes}")
        if len(a) >= 500 or len(b) >= 500:
            print("full page", crop, i, len(a), len(b), flush=True)
    get(f"{crop}_M_india", q + "&flowCode=M&reporterCode=699")
    print(crop, "importers", len(world_in), "exporters", len(world_out), "sellers", sellers, flush=True)
