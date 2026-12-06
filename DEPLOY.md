# Running meu-ipca on your own server

The same server that runs on your computer can run on a VPS, so the phone app and any browser can reach it. It's packaged as a Docker image (`Dockerfile`). These steps use [Coolify](https://coolify.io/); plain Docker is at the end.

**On a server it always requires a login.** You choose a secret token. The dashboard asks for it once per browser, the phone app sends it with every receipt, and the browser button carries it. The server refuses to start on a public address without one.

## 1. Make a token

Any long random string, at least 20 characters. For example, on any computer with Python:

```sh
python3 -c "import secrets; print(secrets.token_urlsafe(32))"
```

Save it in your password manager: you'll type or paste it in the dashboard login and in the phone app.

## 2. Create the app in Coolify

1. **Projects → (your project) → + New → Public Repository.**
2. Repository URL: `https://github.com/Wilson08/meu-ipca`, branch `main`.
3. **Build Pack: Dockerfile.** Continue.
4. **Ports Exposes:** `8765`.

## 3. Address (domain)

Coolify fills **Domains** with an automatic address like `http://abc123.203.0.113.10.sslip.io`.

- **Change `http://` to `https://`** in that field and save. Coolify then requests a free certificate. HTTPS matters: the token travels with every request.
- If the certificate fails (sslip.io addresses sometimes hit Let's Encrypt limits), get a free name at [duckdns.org](https://www.duckdns.org/) pointing to the VPS's IP, and use `https://yourname.duckdns.org` instead.

## 4. Settings

- **Environment Variables:** add `MEU_IPCA_TOKEN` = your token.
- **Persistent Storage → + Add → Volume:** name `meu-ipca-data`, destination path `/data`. **Without this, receipts are lost on every deploy.**

## 5. Deploy

Click **Deploy**. When it shows *Running (healthy)*:

1. Open your address. It asks for the token: paste it and log in.
2. Open `/install` (e.g. `https://…sslip.io/install`) to get a browser button that sends receipts to this server.

Updates: push to `main` and click **Redeploy** (or turn on automatic deploys in Coolify).

## Backups

Everything is in the `/data` volume: `meu-ipca.db` and `raw/` (every page received). Copy it off the server regularly, e.g. on the VPS:

```sh
docker run --rm -v meu-ipca-data:/data -v "$PWD":/out alpine tar czf /out/meu-ipca-$(date +%F).tgz -C /data .
```

(In Coolify the volume name gets a prefix; `docker volume ls | grep meu-ipca` shows it.)

## If the parser improves

Raw pages are kept, so all receipts can be re-read:

```sh
docker exec <container> python -m meu_ipca.cli reparse
```

It keeps the previous database as `meu-ipca.before-reparse.db` and refuses to replace it if any page fails (`--force` to override).

## Plain Docker

```sh
docker build -t meu-ipca .
docker run -d --name meu-ipca --restart unless-stopped \
  -e MEU_IPCA_TOKEN='your-token' -v meu-ipca-data:/data -p 8765:8765 meu-ipca
```

Put it behind an HTTPS reverse proxy (Caddy, Traefik, nginx) that sets `X-Forwarded-Proto`.

## API for the phone app

`POST /api/receipts` with `Authorization: Bearer <token>` and JSON `{"key": "<44 digits>", "url": "…", "captured_at": "…", "html": "<page>"}`.

| Status | Body |
|---|---|
| 200 | `{"status": "added" \| "duplicate", "summary": {"store", "city", "issued_at", "items", "total", "discount"}}` |
| 400 | bad JSON or key |
| 401 | missing or wrong token |
| 413 | page larger than 5 MB |
| 422 | `{"status": "rejected", "error": "…"}`: not a receipt, totals don't add up, or key mismatch. The page is kept in `/data/raw/failed/`. |
