# India agri trade desk

A one-screen map workbench for India's farm trade: ships at Indian ports, who buys which crop from whom, world prices, sea routes, trade deals and export rules.

## What updates by itself

| Data | How often it is checked | Source |
|---|---|---|
| Latest farm-trade headlines (title, link, time, source) | About every 15 minutes | 20 feeds and pages from the trusted list, read by `update/fetch_news.py`. DGFT refuses the scanner, so its notices are not in it |
| Ships a day through Hormuz, the Red Sea, Suez, the Cape and Malacca | Daily | [IMF PortWatch](https://portwatch.imf.org/) |
| Ships at Indian ports, as totals by port, cargo and stage | Daily | [V-Ocean port line-ups](https://www.voceanship.com/country/india/vessel-schedule-line-up) |
| Rupee rate | Daily | European Central Bank rates through [Frankfurter](https://frankfurter.dev) |
| World commodity prices | Daily; new figures come out monthly | [World Bank Pink Sheet](https://www.worldbank.org/en/research/commodity-markets), CC BY 4.0 |
| Buyers, sellers, tonnes and average prices | Monthly; moves to a new year once most countries have reported it | [UN Comtrade](https://comtradeplus.un.org/) |

Key news, upcoming events, export and import rules, trade deals, freight rates and the other quotes live in `site/data.json`. They change only when that file is edited, and the page shows their date.

If a source cannot be read, the site keeps its last good figures and the run is marked as failed. GitHub starts timed runs late at busy hours and can skip one, so the page always shows when headlines were last scanned.

Headlines are kept on the separate branch `live`, which holds one file and one commit.

## Trusted sources

Every figure links to its source. The full list is on the page under **News → Sources** and in `site/data.json` under `trust`. A headline is dropped if its link does not point to a site on that list.

## Document checker

**Tools → Check a document** reads a PDF or .docx in the browser and does not upload it. It checks arithmetic, totals, percentages, amounts in words, dates, GSTIN and container check digits, and compares prices, duties, freight and trade figures with the data on this site. PDFs are read with [PDF.js](https://mozilla.github.io/pdf.js/). Scans without text and old .doc files are not supported.

## Run it

```bash
python3 -m http.server 8000 --directory site
```

```bash
python3 update/run.py prices
```

`python3 update/fetch_news.py old.json headlines.json` scans the headlines once. `update/run.py` also takes `ships --totals` (needs Google Chrome) and `trade`. No accounts or keys are needed.

To refresh the live site by hand: **Actions → Update data and publish → Run workflow**.

## Credits and limits

- Trade figures: Source: UN Comtrade. They are yearly averages at customs, not quotes.
- Ship positions are the port's own lists, not satellite positions.
- Map outlines: [amCharts](https://www.amcharts.com/).
- For information only. Check the official notice before you trade.
