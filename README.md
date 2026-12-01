# meu-ipca

Your own personal inflation index, built from your own receipts.

Official indices like the IPCA measure an average basket for an average family. **meu-ipca** reads your NF-e / NFC-e (Brazilian electronic invoices), extracts what you bought, how much you paid and where, and tracks how prices of *your* basket change over time.

## Goals

- Read NF-e / NFC-e (XML, QR code URL or 44-digit access key)
- List products, unit prices, quantities and the store (CNPJ, name, address)
- Normalize products so the same item can be compared across stores and dates
- Compute a personal inflation index over time
- Show it in a modern, interactive visualization

## Status

Early stage. Working today:

- NF-e / NFC-e XML import
- SEFAZ-SP NFC-e query pages (the page the receipt QR code opens), saved as HTML
- SQLite storage and a small CLI
- A local dashboard with your personal inflation index, compared with the official IPCA (IBGE, via the Banco Central API)

Next: matching the same product across stores when there is no barcode.

## Usage

```
pip install -e ".[dev]"
(cd web && npm install && npm run build)   # the dashboard
meu-ipca import path/to/receipts/  # XML or saved SEFAZ-SP pages, files or folders, safe to re-run
meu-ipca list
meu-ipca serve                     # local server for the "Send to meu-ipca" browser button
pytest
```

### Dashboard

Run `meu-ipca serve` and open http://localhost:8765. It shows your personal inflation (a chained index over the products you bought in consecutive months), spending over time and by store, price history per product, and all receipts. It's in Portuguese, follows your system's light/dark mode and works on phones.

For frontend development, run `npm run dev` in `web/` next to `meu-ipca serve`; Vite proxies `/api` to the Python server. `npm test` runs the analysis tests.

### Browser button

1. Run `meu-ipca serve` and open http://localhost:8765/install.
2. Drag the **Send to meu-ipca** button to your bookmarks bar.
3. Open a receipt from its QR code and click the button. The receipt is parsed and saved, and a new tab shows what was imported.

The server only listens on your own machine and only accepts pages sent from SEFAZ-SP. Received pages are kept in `data/raw/` so they can be re-parsed later.

The database lives in `data/meu-ipca.db` (git-ignored).

## Structure

```
src/meu_ipca/   parsers, SQLite storage, local server, CLI
web/            dashboard (React + TypeScript, Vite)
tests/          pytest suite
data/samples/   synthetic invoices for development
docs/           design notes and data model
```

## License

Source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). You can read, use, modify and share it for noncommercial purposes (personal use, research, education, hobby projects). Commercial use is not permitted without a separate agreement with the author.

Required Notice: Copyright (c) 2026 Wilson Ortega

## Privacy

Invoices contain personal data (CPF, addresses, purchase habits). Real invoices must never be committed: `data/raw/` and `data/*.db` are git-ignored.
