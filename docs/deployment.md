# Deployment

A production setup on Ubuntu with systemd and a reverse proxy. Adjust paths and names to taste.

## 1. Install Node.js

Node **22.13+** is required. Check with `node -v`. systemd needs a system-wide Node (for example `/usr/bin/node` from
NodeSource or your distribution), not one installed under a user's home directory. `command -v node` tells you the path.

## 2. Install the app

```bash
sudo useradd --system --home-dir /opt/fluxer-wordle --shell /usr/sbin/nologin wordle
sudo git clone https://github.com/goalieguy16/fluxer-wordle.git /opt/fluxer-wordle
sudo chown -R wordle:wordle /opt/fluxer-wordle
cd /opt/fluxer-wordle
sudo -u wordle cp .env.example .env && sudo chmod 600 .env && sudoedit .env   # fill in the values
# Build as the service user, not root: npm runs package install scripts, and those shouldn't get root.
sudo -u wordle -H npm ci && sudo -u wordle -H npm run build
sudo cp deploy/fluxer-wordle.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now fluxer-wordle
journalctl -u fluxer-wordle -f
```

Check it is alive: `curl http://localhost:3000/healthz` should return `{"ok":true}`.

The service unit assumes `/opt/fluxer-wordle` and `/usr/bin/node`; edit `deploy/fluxer-wordle.service` if yours differ.

## 3. Reverse proxy and hostname

Give the web app **its own hostname** (for example `wordle.example.com`). Do not share the Fluxer hostname: Fluxer
already owns paths like `/`, `/api` and `/auth`.

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name wordle.example.com;
    # ssl_certificate / ssl_certificate_key ...

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

With Nginx Proxy Manager, add a proxy host for the hostname, scheme `http`, the app's address and port, and an SSL
certificate. WebSockets are not needed.

Then set `PUBLIC_URL=https://wordle.example.com` in `.env` and register `https://wordle.example.com/auth/callback` as a
redirect URI on the Fluxer application. They must match exactly.

### Where the proxy runs matters

- **Proxy on the same machine:** set `HOST=127.0.0.1` so only the proxy can reach the app, and use `127.0.0.1` as the upstream.
- **Proxy on another machine or container:** leave `HOST` unset (all interfaces), use the app host's LAN address as
  the upstream (not `127.0.0.1`, which would point at the proxy itself), and firewall the port so only the proxy can reach it.

## Backups

All state is in the SQLite file (`data/wordle.db`, plus `-wal`/`-shm` while running). Back up the `data/` directory,
or use `sqlite3 data/wordle.db ".backup backup.db"` for a consistent copy.

## Updating

The app tells you when a new release exists: look for `[update]` in `journalctl -u fluxer-wordle`, or run `!wordle status`.
Read the [changelog](../CHANGELOG.md) first, then:

```bash
cd /opt/fluxer-wordle
# Run git and npm as the owner. A plain `sudo git pull` fails with "detected dubious ownership" on git 2.35.2+.
sudo -u wordle -H git pull
sudo -u wordle -H npm ci && sudo -u wordle -H npm run build
sudo systemctl daemon-reload   # picks up changes to the service unit, if you copied a new one
sudo systemctl restart fluxer-wordle
```

Database migrations run automatically on start. If the app refuses to start after an update, the log names the
setting to fix (`journalctl -u fluxer-wordle -n 20`).

## Rotating secrets

Regenerate the bot token or client secret in the Fluxer application settings, update `.env`, and restart the service.
Never commit `.env`.
