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

Product normalization, the index calculation and the visualization are next.

## Usage

```
pip install -e ".[dev]"
meu-ipca import path/to/receipts/  # XML or saved SEFAZ-SP pages, files or folders, safe to re-run
meu-ipca list
meu-ipca serve                     # local server for the "Send to meu-ipca" browser button
pytest
```

### Browser button

1. Run `meu-ipca serve` and open http://localhost:8765.
2. Drag the **Send to meu-ipca** button to your bookmarks bar.
3. Open a receipt from its QR code and click the button. The receipt is parsed and saved, and a new tab shows what was imported.

The server only listens on your own machine and only accepts pages sent from SEFAZ-SP. Received pages are kept in `data/raw/` so they can be re-parsed later.

The database lives in `data/meu-ipca.db` (git-ignored).

## Structure

```
src/meu_ipca/   parser, models, SQLite storage, CLI
tests/          pytest suite
data/samples/   synthetic invoices for development
docs/           design notes and data model
```

## License

Source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). You can read, use, modify and share it for noncommercial purposes (personal use, research, education, hobby projects). Commercial use is not permitted without a separate agreement with the author.

Required Notice: Copyright (c) 2026 Wilson Ortega

## Privacy

Invoices contain personal data (CPF, addresses, purchase habits). Real invoices must never be committed: `data/raw/` and `data/*.db` are git-ignored.
