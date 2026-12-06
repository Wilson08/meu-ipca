# meu-ipca

Your own personal inflation index, built from your own receipts.

Official indices like the IPCA measure an average basket for an average family. **meu-ipca** reads your Brazilian electronic receipts (NFC-e / NF-e), records what you bought, how much you paid and where, and shows how the prices of *your* basket change over time, side by side with the official IPCA.

**Status: v0.2.0.** Runs on your own computer (below) or on your own server with a login ([DEPLOY.md](DEPLOY.md)), where it also receives receipts from the meu-ipca phone app.

## Quick start

**You need:** Linux or macOS, [Python 3.10+](https://www.python.org/), [Node.js 20+](https://nodejs.org/), git, and Chrome (or another browser with a bookmarks bar).

**1. Get the code and start it**

```sh
git clone https://github.com/Wilson08/meu-ipca.git
cd meu-ipca
./start.sh
```

The first run sets everything up, which takes a minute or two. When you see `meu-ipca listening on http://localhost:8765`, it's ready. **Leave this terminal open**: meu-ipca only works while it's running. Press `Ctrl+C` to stop it.

**2. Install the "Send to meu-ipca" button (once)**

Open <http://localhost:8765/install> and drag the blue **Send to meu-ipca** button to your bookmarks bar (`Ctrl+Shift+B` shows the bar).

**3. Send a receipt**

1. Scan the QR code on a receipt, or open its link. You'll see the SEFAZ-SP page with the products.
2. Click **Send to meu-ipca** in the bookmarks bar.
3. A new tab shows "Saved: N items". If Chrome asks to allow access to devices on your local network, click **Allow**.

**4. See your inflation**

Open <http://localhost:8765>.

**Next time:** run `./start.sh` from the `meu-ipca` folder, then use the button and the dashboard as before.

## What the dashboard shows

| Section | Shows | Appears when |
|---|---|---|
| Sua inflação | your personal inflation since your first month, and the official IPCA over the same months | you've bought the same product in two different months |
| Totals | total spent, receipts, items, average per receipt | always |
| Gastos ao longo do tempo | spending per day, week or month, depending on how long your data spans | receipts on at least two different days |
| Gastos por loja | spending per store | always |
| Você × IPCA oficial | your index and the official IPCA, both starting at 100 in your first month | receipts in at least two months |
| Produtos | each product's first and last price and % change; click one for its price history | always |
| Notas | every receipt imported | always |

The period and store filters at the top apply to everything. Every chart can also be shown as a table. The page follows your system's light or dark mode and works on phones.

### How your inflation is calculated

Each month is compared with the previous month that has data, using only products you bought in both months. Each product counts in proportion to what you spent on it in the earlier month (a chained Laspeyres index, the same method family as the IPCA). The months are then chained from your first month.

The official IPCA comes from IBGE through the Banco Central public API (series 433). It's cached in your database and refreshed at most every 12 hours. Only a date range is sent; nothing about your purchases leaves your computer. IPCA is published about 10 days after each month ends, so the comparison always stops at the last published month and says so.

The two numbers measure different baskets. The IPCA covers an average household (rent, transport, health and so on), while your index covers what's on your receipts, mostly groceries. A gap between them is real information, not an error.

## Other ways to add receipts

From the `meu-ipca` folder:

```sh
.venv/bin/meu-ipca import ~/nfe/     # NF-e/NFC-e XML files or saved SEFAZ-SP pages (Ctrl+S), files or folders
.venv/bin/meu-ipca list              # every item imported
```

Importing the same receipt twice does nothing, so re-running is safe.

## Troubleshooting

| Problem | Fix |
|---|---|
| Clicking the button does nothing, or the tab can't connect | meu-ipca isn't running: run `./start.sh` and click again. |
| "Could not import: …" | The page wasn't recognized. A copy is kept in `data/raw/failed/`; open an issue with the error message. |
| "Address already in use" | meu-ipca is already running in another terminal, or another program uses port 8765. Close it, or run `./start.sh --port 9000` and reinstall the button from <http://localhost:9000/install> (the button remembers its port). |
| The IPCA note says it couldn't update | You're offline or the Banco Central API is down. The dashboard keeps using the last saved values. |
| `python3 -m venv` fails on Ubuntu/Debian | `start.sh` falls back to `virtualenv` automatically, so no `sudo` is needed. |

## Running it on a server

See [DEPLOY.md](DEPLOY.md): Coolify or Docker, a token-protected login, HTTPS, backups and the phone app's API.

Other commands: `meu-ipca reparse` rebuilds the database from the kept pages after a parser fix.

## Your data

- Everything is in the `data/` folder: `data/meu-ipca.db` (the database) and `data/raw/` (a copy of each page received, so receipts can be re-read if the parser improves).
- **Back up** by copying `data/meu-ipca.db`.
- Both are git-ignored and never leave your computer. Receipts contain personal data (purchase habits, sometimes your CPF), so never commit them.
- Always run meu-ipca from its folder (`start.sh` does this for you); `data/` is relative to where it runs.

## MVP limitations

- **São Paulo only** for the QR-code pages (SEFAZ-SP). NF-e/NFC-e XML files from any state work through `import`.
- **No cross-store matching without a barcode.** SEFAZ-SP pages only show each store's own product code, so "LEITE 1L" at two different stores counts as two products. Products with a barcode (in XML files) are matched across stores.
- **Discounts** on SEFAZ-SP pages are only shown for the whole receipt, so item prices are shelf prices.
- **One person.** One token gives access to everything; there are no separate accounts.
- The button works on desktop browsers. On phones, bookmarklets are awkward to install and use.

## Development

```sh
.venv/bin/pytest                 # Python tests (parsers, storage, server, IPCA cache)
cd web && npm test               # dashboard analysis tests
cd web && npm run dev            # live-reloading dashboard; run ./start.sh alongside, Vite proxies /api to it
```

```
start.sh        set up and run everything
src/meu_ipca/   parsers (XML, SEFAZ-SP pages), SQLite storage, IPCA client, local server, CLI
web/            dashboard (React + TypeScript, Vite); built into web/dist and served by the server
tests/          pytest suite
data/samples/   test receipts: synthetic, or real pages anonymized (fake store, key and products)
Dockerfile      server image; see DEPLOY.md
```

## License

Source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). You can read, use, modify and share it for noncommercial purposes (personal use, research, education, hobby projects). Commercial use is not permitted without a separate agreement with the author.

Required Notice: Copyright (c) 2026 Wilson Ortega
