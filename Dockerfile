# meu-ipca server: dashboard + browser button + phone app API.
# Deploy (Coolify or plain Docker): set MEU_IPCA_TOKEN and mount a volume at /data.

# --- dashboard (React) ---
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# --- server (Python) ---
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/src \
    MEU_IPCA_DATA=/data \
    MEU_IPCA_HOST=0.0.0.0 \
    PORT=8765
WORKDIR /app
RUN pip install --no-cache-dir "lxml>=5.0" \
 && useradd --uid 1000 --create-home meu \
 && mkdir -p /data && chown meu:meu /data
COPY src/ src/
COPY --from=web /web/dist web/dist
USER meu
VOLUME /data
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD python -c "import urllib.request,os; urllib.request.urlopen(f'http://127.0.0.1:{os.environ[\"PORT\"]}/healthz', timeout=4)"
CMD ["python", "-m", "meu_ipca.cli", "serve"]
