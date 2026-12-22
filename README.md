# India agri trade desk

A one-screen map workbench for India's farm trade: ships at Indian ports, who buys which crop from whom, world prices, sea routes, trade deals and export rules.

## What updates by itself

| Data | How often it is checked | Source |
|---|---|---|
| Ships at Indian ports, as totals by port, cargo and stage | Daily | [V-Ocean port line-ups](https://www.voceanship.com/country/india/vessel-schedule-line-up) |
| Rupee rate | Daily | European Central Bank rates through [Frankfurter](https://frankfurter.dev) |
| World commodity prices | Daily; new figures come out monthly | [World Bank Pink Sheet](https://www.worldbank.org/en/research/commodity-markets), CC BY 4.0 |
| Buyers, sellers, tonnes and average prices | Monthly; moves to a new year once most countries have reported it | [UN Comtrade](https://comtradeplus.un.org/) |

News, export and import rules, trade deals, freight rates and the other quotes live in `site/data.json`. They change only when that file is edited, and the page shows their date.

If a source cannot be read, the site keeps its last good figures and the run is marked as failed.

## Run it

```bash
python3 -m http.server 8000 --directory site
```

```bash
python3 update/run.py prices
```

`update/run.py` also takes `ships --totals` (needs Google Chrome) and `trade`. No accounts or keys are needed.

To refresh the live site by hand: **Actions → Update data and publish → Run workflow**.

## Credits and limits

- Trade figures: Source: UN Comtrade. They are yearly averages at customs, not quotes.
- Ship positions are the port's own lists, not satellite positions.
- Map outlines: [amCharts](https://www.amcharts.com/).
- For information only. Check the official notice before you trade.
