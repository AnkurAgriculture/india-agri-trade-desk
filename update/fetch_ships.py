"""Saves each Indian port's vessel line-up page from V-Ocean (public pages, allowed by its robots.txt), rendered by background Chrome.
Usage: python3 fetch_ships.py <cache folder> [port ...]   Five pages at a time."""
import os, queue, shutil, subprocess, sys, threading, time

OUT = os.path.abspath(sys.argv[1])
CHROME = os.environ.get("CHROME") or shutil.which("google-chrome") or "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
BASE = "https://www.voceanship.com/country/india/vessel-schedule-line-up/"
PORTS = sys.argv[2:] or """kandla-port-deendayal-port-india mundra-port-india kakinada-port haldia-port visakhapatnam-port krishnapatnam-port chennai-port tuticorin-port
new-mangalore-port paradip-port mumbai-port cochin-port pipavav-port navlakhi-port bedi-rozi-port okha-port porbandar-port magdalla-port hazira-port-essar-terminal
hazira-port-adani-terminal dahej-port-adani-terminal dahej-port-dhil-terminal dhamra-port gopalpur-port gangavaram-port ennor-kamrajar-port karaikal-port bhavnagar-port
jaigarh-port goa-port-mormugao redi-port karwar-port katuppali angre-port""".split()
os.makedirs(OUT, exist_ok=True)
todo = queue.Queue()
for p in PORTS:
    todo.put((p, 1))


def work(n):
    profile = os.path.join(OUT, f"profile{n}")
    while True:
        try:
            port, attempt = todo.get_nowait()
        except queue.Empty:
            return
        t = time.time()
        try:
            html = subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--no-first-run", "--disable-extensions", "--blink-settings=imagesEnabled=false", f"--user-data-dir={profile}",
                                   "--virtual-time-budget=12000", "--timeout=25000", "--dump-dom", BASE + port], capture_output=True, text=True, timeout=45).stdout
        except subprocess.TimeoutExpired:
            html = ""
        ok = "Updated:" in html
        if ok:
            open(os.path.join(OUT, port + ".html"), "w").write(html)
        elif attempt < 2:
            todo.put((port, attempt + 1))
        print(f"{port}: {'saved' if ok else 'no list'}, {time.time() - t:.0f}s", flush=True)


threads = [threading.Thread(target=work, args=(n,)) for n in range(5)]
for t in threads:
    t.start()
for t in threads:
    t.join()
