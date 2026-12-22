"""Turns the saved line-up pages into ships.json: farm and fertiliser cargoes only.
Usage: python3 build_ships.py <cache folder> <ships.json> [--totals] [--show]
--totals writes no ship names: only how many ships and tonnes there are for each port, cargo, stage and direction."""
import datetime, glob, json, os, re, sys
from html.parser import HTMLParser

SRC, DEST = sys.argv[1], sys.argv[2]
SHOW = "--show" in sys.argv
PLACE = {  # line-up page -> the port's id on the map, name, longitude, latitude
    "kandla-port-deendayal-port-india": ("kandla", "Kandla", 70.22, 23.0), "mundra-port-india": ("mundra", "Mundra", 69.7, 22.74), "pipavav-port": ("pipavav", "Pipavav", 71.53, 20.92), "new-mangalore-port": ("mangalore", "New Mangalore", 74.81, 12.93),
    "cochin-port": ("kochi", "Kochi", 76.24, 9.97), "tuticorin-port": ("tuticorin", "Tuticorin", 78.2, 8.75), "chennai-port": ("chennai", "Chennai", 80.3, 13.1), "krishnapatnam-port": ("krishna", "Krishnapatnam", 80.12, 14.25),
    "kakinada-port": ("kakinada", "Kakinada", 82.27, 16.95), "visakhapatnam-port": ("vizag", "Visakhapatnam", 83.29, 17.69), "paradip-port": ("paradip", "Paradip", 86.68, 20.26), "haldia-port": ("haldia", "Haldia and Kolkata", 88.08, 22.03),
    "mumbai-port": ("mumbai", "Mumbai", 72.85, 18.94), "navlakhi-port": ("navlakhi", "Navlakhi", 70.45, 22.96), "bedi-rozi-port": ("bedi", "Bedi and Rozi", 70.03, 22.55), "okha-port": ("okha", "Okha", 69.08, 22.47), "porbandar-port": ("porbandar", "Porbandar", 69.59, 21.64),
    "magdalla-port": ("magdalla", "Magdalla", 72.7, 21.13), "hazira-port-essar-terminal": ("hazira", "Hazira", 72.63, 21.09), "hazira-port-adani-terminal": ("hazira", "Hazira", 72.63, 21.09), "dahej-port-adani-terminal": ("dahej", "Dahej", 72.53, 21.68),
    "dahej-port-dhil-terminal": ("dahej", "Dahej", 72.53, 21.68), "dhamra-port": ("dhamra", "Dhamra", 86.96, 20.82), "gopalpur-port": ("gopalpur", "Gopalpur", 84.96, 19.3), "gangavaram-port": ("gangavaram", "Gangavaram", 83.23, 17.62),
    "ennor-kamrajar-port": ("ennore", "Ennore", 80.34, 13.26), "karaikal-port": ("karaikal", "Karaikal", 79.85, 10.83), "bhavnagar-port": ("bhavnagar", "Bhavnagar", 72.23, 21.77), "jaigarh-port": ("jaigarh", "Jaigarh", 73.21, 17.3),
    "goa-port-mormugao": ("goa", "Mormugao, Goa", 73.8, 15.41), "redi-port": ("redi", "Redi", 73.66, 15.74), "karwar-port": ("karwar", "Karwar", 74.12, 14.81), "katuppali": ("kattupalli", "Kattupalli", 80.34, 13.31), "angre-port": ("angre", "Angre", 73.3, 17.28),
}
CARGO = [  # first match wins
    ("rice", r"\brice\b|paddy"), ("sugar", r"sugar"), ("oil", r"\bcpo\b|cppo|cdsbo|cdsfo|csbo|csfo|cpko|cpkfad|palm|olein|stearin|sunflower|soya? ?(bean)? ?oil|edible|veg(etable)? ?oil|\bsbo\b|\bsfo\b|rbd|castor oil|\bpko\b"),
    ("meal", r"meal|\bsbm\b|\bdoc\b|ddgs|cake|extraction|expelled"), ("grain", r"wheat|maize|\bcorn\b|barley|sorghum|millet|\boats?\b|grain"),
    ("pulses", r"pulses|\bpeas?\b|lentil|masoor|urad|\btur\b|\bgram\b|chick|chana|moong|dal\b"), ("soy", r"soy|oilseed|canola|groundnut|sesame"),
    ("fert", r"urea|\bdap\b|\bmop\b|npk|\bnps\b|\btsp\b|\bssp\b|\bmap\b|fert|amm|a\.?m\.? ?sul|potash|\bsop\b"), ("other", r"onion|cotton|molasses|cashew|coffee|\btea\b|banana|fruit|livestock|cattle|sheep|\bbran\b|guar|salted|spice"),
]
NOT = r"coal|coke|ammonia|petcoke|iron ?ore|phosphoric|benzene|nitrate ex|steel|soda|limestone|gypsum|clinker|cement"
HEAD = {"ship": r"vessel|ship|name", "cargo": r"cargo|commodity", "qty": r"qty|quantity|tonn|mts?\b", "io": r"^i ?/ ?e$|^imp|^ops$|operation|^l ?/ ?d$|^d ?/ ?l$|^ldg",
        "arr": r"arriv|eta|estimated", "berth": r"berthed|etb|made ?fast|berthing|poa"}


class Tables(HTMLParser):
    def __init__(self):
        super().__init__(); self.rows, self.cell, self.row = [], None, None
    def handle_starttag(self, t, a):
        if t == "tr": self.row = []
        elif t in ("td", "th") and self.row is not None: self.cell = []
        elif t == "br" and self.cell is not None: self.cell.append(" ")
    def handle_endtag(self, t):
        if t in ("td", "th") and self.cell is not None: self.row.append(re.sub(r"\s+", " ", "".join(self.cell)).strip()); self.cell = None
        elif t == "tr" and self.row is not None: self.rows.append(self.row); self.row = None
    def handle_data(self, d):
        if self.cell is not None: self.cell.append(d)


def kind(text):
    s = text.lower()
    if re.search(NOT, s): return None
    return next((k for k, rx in CARGO if re.search(rx, s)), None)


PLAIN = [(r"\bc(rude|rd)?\.? ?palm oil|\bcpo\b", "crude palm oil"), (r"\bcppo\b", "crude palm product"), (r"\bcdsbo\b", "crude soybean oil"), (r"\bcsbo\b", "crude soybean oil"), (r"\bcsfo\b|\bcsfoil\b|\bcsfso\b", "crude sunflower oil"), (r"\bcsco\b", "crude cottonseed oil"),
         (r"\bamm\w* sul\w*", "ammonium sulphate"), (r"lentiles", "lentils"), (r"bags-rice|rice bags", "rice in bags"), (r"sugar bags", "sugar in bags"), (r"sugar bulk", "sugar in bulk"), (r"\bdap\b", "DAP"), (r"\bmop\b", "MOP potash"), (r"\bnpk\b", "NPK"), (r"\s*&\s*", " and "), (r"\s*/\s*", " and "), (r", expelled", " meal, expelled")]


def plain(s):
    s = s.lower()
    for rx, y in PLAIN: s = re.sub(rx, y, s)
    s = re.sub(r"\s+", " ", s).strip()
    return s[:1].upper() + s[1:]


def tonnes(s):
    parts = [float(x.replace(",", "")) for x in re.findall(r"\d[\d,]*(?:\.\d+)?", s)]
    return round(sum(p for p in parts if p >= 100))


def day(s):
    for rx, f in ((r"(\d{1,2})[-/. ]([A-Za-z]{3})[a-z]*[-/. ](\d{2,4})", "b"), (r"(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})", "n")):
        m = re.search(rx, s)
        if m:
            try:
                mon = datetime.datetime.strptime(m[2][:3].title(), "%b").month if f == "b" else int(m[2])
                return datetime.date(int(m[3]) + (2000 if len(m[3]) == 2 else 0), mon, int(m[1])).isoformat()
            except ValueError: return ""
    return ""


ports, ships, left = {}, [], []
for path in sorted(glob.glob(os.path.join(SRC, "*.html"))):
    port, html = os.path.basename(path)[:-5], open(path).read()
    upd = re.search(r"Updated:\s*(\d{1,2})/([A-Za-z]+)\s*\(\d+\)/(\d{4})", html)
    date = day(f"{upd[1]}-{upd[2]}-{upd[3]}") if upd else ""
    t = Tables(); t.feed(html)
    state, col, seen = "berth", {}, {}
    if SHOW: print(f"\n== {port} {date} rows {len(t.rows)}")
    for r in t.rows:
        j, full = " | ".join(r), [c for c in r if c]
        if not full: continue
        heads = sum(bool(re.search(HEAD[k], j, re.I)) for k in ("ship", "cargo", "qty"))
        if not re.search(r"\d{3}", j) and (heads == 3 or heads == 2 and len(full) > 4 and re.search(HEAD["cargo"], j, re.I) and re.search(r"vessel|ship", j, re.I)):
            col = {}
            for k, rx in HEAD.items():
                i = next((i for i, c in enumerate(r) if re.search(rx, c, re.I) and i not in col.values()), None)
                if i is not None: col[k] = i
            if re.search(r"\beta\b|estimated", j, re.I) and not re.search(r"arrived|made fast", j, re.I): state = "expected"
            if SHOW: print("  HEAD", state, col, "::", j[:170])
            continue
        if len(full) <= 3 and not kind(j) and re.search(r"expect|wait|anchor|working|berth|arrived|sail|roads|schedule|\bdue\b", j, re.I):
            state = "expected" if re.search(r"expect|schedule|\bdue\b", j, re.I) else "sailed" if re.search(r"sailed|departed", j, re.I) else "waiting" if re.search(r"wait|anchor|roads|arrived|tentative", j, re.I) else "berth"
            if SHOW: print("  SECTION", state, "::", j[:120])
            continue
        if col and "cargo" in col and len(r) > col["cargo"] and not kind(r[col["cargo"]]):  # some rows are one cell wider than their heading
            i = next((i for i, c in enumerate(r) if i != col.get("ship") and kind(c)), None)
            if i is not None and i - col["cargo"] == 1: r = r[:col["cargo"]] + r[i:]
        if "ship" not in col or "cargo" not in col or len(r) <= max(col["ship"], col["cargo"], col.get("qty", 0)):
            if kind(j): left.append((port, j[:150]))
            continue
        k, name = kind(r[col["cargo"]]), re.sub(r"^\W*(?:M\.?\s?[VT]\.?|TUG|MT|MV)[\s.\-]+", "", r[col["ship"]].upper()); name = re.sub(r"\s*\(.*?\)|\s+B\.\d.*", "", name).strip(" .-*'")
        qty = tonnes(r[col["qty"]]) if "qty" in col else 0
        if not k:
            if kind(j) and SHOW: print("  ?", j[:150])
            continue
        if re.search(r"cbm|teu", j, re.I) and qty and k not in ("rice", "sugar"): continue
        io = r[col["io"]] if "io" in col and col["io"] < len(r) else ""
        d = "in" if re.search(r"imp|dis|^d\b|unload", io, re.I) else "out" if re.search(r"exp|load|^l\b", io, re.I) else "in" if re.search(r"\bimp\b|disch", j, re.I) else "out" if re.search(r"\bexp\b|loading", j, re.I) else ""
        cargo = r[col["cargo"]]
        m = re.search(r"\(([DL])\)\s*$", cargo)
        if m: d = "in" if m[1] == "D" else "out"
        m = re.fullmatch(r"(.+?) / (.+)", cargo)
        if m and "nil" in (m[1].lower(), m[2].lower()): d, cargo = ("in", m[2]) if m[1].lower() == "nil" else ("out", m[1])  # Pipavav writes "export / import"
        cargo = re.sub(r"\s*\(([DL]|JB)\)|\.$", "", cargo).strip()
        s = {"p": port, "n": name.title(), "c": k, "x": plain(cargo), "t": qty, "d": d, "s": state, "a": day(r[col["arr"]]) if "arr" in col and col["arr"] < len(r) else ""}
        if state == "berth" and "arr" not in col: s["b"] = 1  # the date is when it reached the berth
        if not s["a"]: s["a"] = next((day(c) for c in r if day(c)), "")
        if not s["a"] and date:
            m = next((m for m in (re.fullmatch(r"(\d{1,2})/(\d{1,2})", c) for c in r) if m and int(m[2]) in (1, 11, 12)), None)
            if m: s["a"] = day(f"{m[1]}/{m[2]}/{int(date[:4]) + (m[2] in ('1', '01') and date[5:7] == '12')}")
        if state == "sailed" or not s["n"] or "(DV)" in j: continue  # DV: the small ship taking cargo off a big one that is also listed
        if s["a"] and date and not -150 < (datetime.date.fromisoformat(s["a"]) - datetime.date.fromisoformat(date)).days < 45: s["a"] = ""
        if not s["d"]: s["d"], s["g"] = ("in" if k in ("oil", "pulses", "fert", "soy") else "out" if k == "rice" else ""), 1  # g: direction judged from the cargo
        if name in seen: continue  # a ship listed at berth and again as waiting counts once, at berth
        seen[name] = 1; ships.append(s)
        if SHOW: print("   ", s["s"], s["d"], s["c"], s["t"], s["n"], "|", s["x"], s["a"])
    ports[port] = date
newest = max(ports.values()); old = [p for p, d in ports.items() if not d or (datetime.date.fromisoformat(newest) - datetime.date.fromisoformat(d)).days > 10]
ships = [s for s in ships if s["p"] not in old]
for p in old: del ports[p]
last = {}
for s in ships:  # a ship on two ports' lists is kept where the list is newer
    if s["n"] not in last or ports[s["p"]] > ports[last[s["n"]]["p"]]: last[s["n"]] = s
ships = [s for s in ships if last[s["n"]] is s]
if SHOW and left: print("\nNOT READ", *left, sep="\n  ")
at = {}
for s in ships:
    slug = s["p"]; i, n, x, y = PLACE[slug]; s["p"] = i
    at[i] = {"n": n, "xy": [x, y], "d": max(ports[slug], at.get(i, {}).get("d", "")), "u": slug}
named = len(ships)
if "--totals" in sys.argv:
    groups = {}
    for s in ships:
        g = groups.setdefault((s["p"], s["c"], s["s"], s["d"]), {"p": s["p"], "c": s["c"], "s": s["s"], "d": s["d"], "t": 0, "k": 0, "m": 0, "x": {}})
        g["t"] += s["t"]; g["k"] += 1; g["m"] += not s["t"]; g["x"][s["x"]] = g["x"].get(s["x"], 0) + 1
    for g in groups.values():
        x = sorted(g["x"], key=lambda k: -g["x"][k])
        g["x"] = ", ".join([x[0]] + [k if k[:2].isupper() else k[0].lower() + k[1:] for k in x[1:4]]) + (" and others" if len(x) > 4 else "")
    ships = list(groups.values())
ships.sort(key=lambda s: -s["t"])
checked = {PLACE[p][0] for p in ports}
json.dump({"read": newest, "from": min(ports.values()), "checked": len(checked), "count": named, "ports": at, "ships": ships}, open(DEST, "w"), ensure_ascii=False, separators=(",", ":"))
print(len(ports), "ports,", named, "ships, too old:", old, sum(s["t"] for s in ships), "tonnes; no direction:", sum(not s["d"] for s in ships))
