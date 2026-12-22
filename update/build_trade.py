"""Turns saved UN Comtrade answers into trade.json: who buys each crop from whom, tonnes and average price.
Usage: python3 build_trade.py <year> <cache folder> <country codes folder> <trade.json> [--show]
A pair uses the buyer's own customs record; where the buyer has not reported the year, the seller's record (flag 1)."""
import json, os, statistics, sys

YEAR, SRC, REF, DEST = sys.argv[1:5]
SHOW = "--show" in sys.argv
NAMES = {"rice": "Rice", "wheat": "Wheat", "maize": "Maize", "soy": "Soybean", "meal": "Soybean meal", "palm": "Palm oil", "soyoil": "Soybean oil", "sunoil": "Sunflower oil", "sugar": "Sugar", "cotton": "Cotton",
         "coffee": "Coffee", "tea": "Tea", "pulses": "Pulses", "shrimp": "Shrimp and shellfish", "beef": "Frozen beef and buffalo", "nuts": "Cashew, coconut, Brazil nut", "chilli": "Pepper and chilli", "nfert": "Nitrogen fertiliser"}
iso = {}
for f, k in (("ref_partners.json", "PartnerCode"), ("ref_reporters.json", "reporterCode")):
    for x in json.load(open(os.path.join(REF, f), encoding="utf-8-sig"))["results"]:
        a = x.get("PartnerCodeIsoAlpha2") or x.get("reporterCodeIsoAlpha2")
        if a and not x.get("isGroup") and len(a) == 2: iso[x[k]] = a
iso[490] = "TW"  # the UN files Taiwan under "Other Asia"


def load(name):
    p = os.path.join(SRC, f"{YEAR}_{name}.json")
    return json.load(open(p)) if os.path.exists(p) else None


out = []
for crop, label in NAMES.items():
    parts = {k: load(f"{crop}_{k}") for k in ["Mworld", "Xworld", "M_india"] + [f"{d}_by{i}" for d in "MX" for i in (0, 3, 6)]}
    if any(v is None for v in parts.values()):
        print("missing", crop); continue
    buy, sell = {}, {}
    for r in parts["M_by0"] + parts["M_by3"] + parts["M_by6"] + parts["M_india"]:
        a, b = iso.get(r["reporterCode"]), iso.get(r["partnerCode"])
        if a and b and a != b and r["netWgt"] and r["primaryValue"]: buy[a, b] = (r["netWgt"], r["primaryValue"], 0)
    reported = {iso.get(r["reporterCode"]) for r in parts["Mworld"]}
    for r in parts["X_by0"] + parts["X_by3"] + parts["X_by6"]:
        a, b = iso.get(r["partnerCode"]), iso.get(r["reporterCode"])
        if a and b and a != b and r["netWgt"] and r["primaryValue"]: sell[a, b] = (r["netWgt"], r["primaryValue"], 1)
    pairs = dict(buy)
    for k, v in sell.items():
        if k not in pairs and k[0] not in reported or k not in pairs and k[1] == "IN": pairs[k] = v
    big = sorted((p for p in pairs.values()), key=lambda p: -p[0])[:80]
    mid = statistics.median(p[1] / p[0] for p in big) * 1000
    odd = {k for k, p in pairs.items() if not mid / 4 < p[1] / p[0] * 1000 < mid * 4}
    for k in odd:
        if k in sell and k in buy and mid / 4 < sell[k][1] / sell[k][0] * 1000 < mid * 4: pairs[k] = sell[k]
        else: pairs.pop(k)
    ranked = sorted(pairs.items(), key=lambda kv: -kv[1][0])
    keep = {k for k, _ in ranked[:120]} | {k for k, p in ranked if "IN" in k and p[0] >= 2e4}
    rows = [[a, b, round(p[0] / 1e6, 3) if p[0] < 1e7 else round(p[0] / 1e6, 1), round(p[1] / p[0] * 1000)] + ([1] if p[2] else []) for (a, b), p in ranked if (a, b) in keep]
    by_seller = {}  # some countries give a total value but no total weight: add up their weights by buyer
    for r in parts["X_by0"] + parts["X_by3"] + parts["X_by6"]:
        if r["partnerCode"] and r["netWgt"] and r["primaryValue"]:
            s = by_seller.setdefault(r["reporterCode"], [0, 0]); s[0] += r["netWgt"]; s[1] += r["primaryValue"]
    sold, gaps = [], 0
    for r in parts["Xworld"]:
        w, v = r["netWgt"], r["primaryValue"]
        if v and not w: w, v = by_seller.get(r["reporterCode"], (0, 0)); gaps += 1
        if v and w: sold.append((w, v))
    kg, usd = sum(w for w, _ in sold), sum(v for _, v in sold)
    need = {iso[r["reporterCode"]]: round(r["netWgt"] / 1e6, 1) for r in parts["Mworld"] if r["reporterCode"] in iso and (r["netWgt"] or 0) > 5e6 and r["primaryValue"] and mid / 4 < r["primaryValue"] / r["netWgt"] * 1000 < mid * 4}
    out.append({"id": crop, "n": label, "p": rows, "in": need, "kt": round(kg / 1e6), "usd": round(usd / kg * 1000)})
    if SHOW:
        print(f"\n{label}: {len(rows)} pairs kept of {len(pairs)}, {len(odd)} odd prices, middle ${mid:.0f}/t, sold {out[-1]['kt']} kt at ${out[-1]['usd']}, {gaps} sellers without a total weight")
        for r in rows[:5]: print("   ", *r)
        print("    India sells", *[r for r in rows if r[1] == "IN"][:4]); print("    India buys", *[r for r in rows if r[0] == "IN"][:4])
json.dump({"year": int(YEAR), "crops": out}, open(DEST, "w"), separators=(",", ":"))
print(len(out), "crops,", os.path.getsize(DEST) // 1024, "KB")
