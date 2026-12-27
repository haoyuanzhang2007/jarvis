# Docker

Build Jarvis from this checkout. The local image is named `latent-local:latest`.
This fork has no published container image.

## Build and run

The fastest path is the compose file in the repository root: it starts
Postgres, wires the in-network `DATABASE_URL`, and mounts the app's writable
state as a named volume.

```bash
cp .env.example .env     # configure POSTGRES_PASSWORD, DATABASE_URL and AUTH_SECRET
docker compose --profile app up -d --build
# http://localhost:3202
```

### Without compose

```bash
docker build -t latent-local:latest .
docker network create latent

docker run -d --name latent-db --network latent \
  -e POSTGRES_USER=latent -e POSTGRES_PASSWORD=latent -e POSTGRES_DB=latent \
  -v latent-db:/var/lib/postgresql/data \
  postgres:16-alpine

docker run -d --name latent --network latent \
  --init -p 3000:3000 \
  -e DATABASE_URL='postgresql://latent:latent@latent-db:5432/latent?schema=public' \
  -e AUTH_SECRET=$(openssl rand -hex 32) \
  -e APP_ORIGINS='http://localhost:3000' \
  -v latent-data:/data \
  latent-local:latest
```

Open <http://localhost:3000>. The first boot creates the schema; the workspace
is empty until you sign up.

## Configuration

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `DATABASE_URL` | yes | — | PostgreSQL connection string. |
| `AUTH_SECRET` | recommended | generated into `/data` | Session-cookie signing key. Set it explicitly on a server so a container rebuild does not sign everyone out. |
| `APP_ORIGINS` | behind a proxy | — | Comma-separated `host:port` values the browser uses. The boot wrapper folds these into the Server Action origin allowlist at **run** time. |
| `TRUSTED_PROXY_HOPS` | behind a proxy | `0` | Number of trusted reverse-proxy hops. `0` ignores `X-Forwarded-For`/`X-Real-IP`. The Edge middleware reads it at **build** time, so pass it as a build arg as well. |
| `HSTS_MAX_AGE` | no | `31536000` | The `Strict-Transport-Security` max-age in **seconds** (`31536000` = one year). `0` = no HSTS header. The header list is written into the build, so pass it as a build arg as well. |
| `PORT` | no | `3000` | Listen port. |
| `HOSTNAME` | no | `0.0.0.0` | Listen address. |
| `LATENT_SKIP_MIGRATE` | no | — | Set to `1` to skip `prisma migrate deploy` (use with an external migration job). |
| `LATENT_NO_EMBEDDED_DB` | no | — | Set to `1` to disable the embedded-Postgres fallback; with `DATABASE_URL` set it is never used. |
| `STORAGE_DIR` | no | `/data/uploads` | Uploaded files (local driver). |
| `S3_BUCKET` | no | — | Store uploads in an S3-compatible bucket instead of `STORAGE_DIR`; pair with `S3_ENDPOINT` / `S3_REGION` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` / `S3_PREFIX`. |
| `SESSION_STORE_PATH` | no | `/data/sessions.json` | Session store. |
| `BACKUP_DIR` | no | `/data/backups` | Backup output directory. |
| `BACKUP_S3_BUCKET` | no | — | Offsite sealed-backup destination; pair with `BACKUP_S3_ENDPOINT` / `BACKUP_S3_REGION` / `BACKUP_S3_ACCESS_KEY_ID` / `BACKUP_S3_SECRET_ACCESS_KEY` / `BACKUP_S3_PREFIX`. |

AI, SSO, SMTP and the other optional integrations read the same variables as a
source checkout — see [`.env.example`](../.env.example) and
[`OPERATIONS.md`](./OPERATIONS.md).

### State

Mount a volume at `/data`. It holds uploads, the session store, backups, and —
when `AUTH_SECRET` is not set — the generated signing secret. Losing it loses
the files and signs everyone out.

The compose service runs with a read-only root filesystem, `no-new-privileges`
and all capabilities dropped. `/tmp` and `/app/.next/cache` are `tmpfs`;
Next's image optimizer needs the latter to be writable.

### Reverse proxy

Terminate TLS at the proxy and forward `Host` unchanged, then set:

```bash
APP_ORIGINS="https://latent.example.com"
```

Without it, a Server Action sent from the public hostname can be rejected as a
cross-origin request and the UI silently stops saving. `localhost:3000`,
`localhost:3200`, `127.0.0.1` and `[::1]` are always allowed.

If the app sits behind a reverse proxy, also set `TRUSTED_PROXY_HOPS` to the
number of proxies between the internet and the container (`1` for a single
nginx/Caddy). The rate limits and the admin IP allowlist use it to pick the
real client address; with `0` the forwarding headers are ignored and every
client shares one `scope:local` bucket. Because the Edge middleware reads the
value at **build** time, pass it both as a build arg and as a runtime variable:

```bash
docker build --build-arg TRUSTED_PROXY_HOPS=1 -t latent-local:latest .
docker run --rm -p 3000:3000 -e TRUSTED_PROXY_HOPS=1 ... latent-local:latest
```

With compose, put `TRUSTED_PROXY_HOPS=1` in `.env`; the compose file passes it
to the build and to the running container.

### HTTPS and HSTS

The container speaks plain HTTP — TLS is terminated at the proxy in front of
it. The browser sees HTTPS, and the app tells it to pin HTTPS: every response
carries `Strict-Transport-Security: max-age=31536000` (one year). A browser
ignores that header when it arrives over plain HTTP, so an installation
without TLS is not affected by it.

`HSTS_MAX_AGE=0` is the way out for an installation that is deliberately
served over plain HTTP: no `Strict-Transport-Security` header at all.
`HSTS_MAX_AGE=<seconds>` sets the max-age (the two-year cap a browser honours
is `63072000`). The header list is written into the build, so the value is a
build arg:

```bash
docker build --build-arg HSTS_MAX_AGE=0 -t latent-local:latest .
```

With compose, put `HSTS_MAX_AGE=0` in `.env`; the compose file passes it to
the build. `HSTS_INCLUDE_SUBDOMAINS=1` additionally binds every subdomain of
the host to HTTPS — off by default, because it breaks a sibling that is still
HTTP-only.

### Migrations

`start.cjs` runs `prisma migrate deploy` before the server starts. That is
idempotent and is the right default for a single instance. For a rolling
deployment, run migrations once and set `LATENT_SKIP_MIGRATE=1` on the replicas:

```bash
docker run --rm --network latent \
  -e DATABASE_URL='postgresql://latent:latent@latent-db:5432/latent?schema=public' \
  latent-local:latest \
  node node_modules/prisma/build/index.js migrate deploy --schema prisma/schema.prisma
```

If the database already has tables but no migration history, the boot wrapper
falls back to `prisma db push --skip-generate` (additive only; it refuses
destructive changes).

## Build locally

```bash
docker build -t latent-local:latest .
docker run --rm -p 3000:3000 \
  -e DATABASE_URL='postgresql://latent:latent@host.docker.internal:5432/latent?schema=public' \
  -e AUTH_SECRET=$(openssl rand -hex 32) \
  latent-local:latest
```

The build is multi-stage and pins the Node base image by digest — as does the
Postgres service of the compose file, and the gate `npm run check:image-pins`
fails when an image the repository pulls is named by tag alone. The `.env`
file is excluded from the build context by `.dockerignore` and is never copied
into a layer; only the fake build-time values inside the Dockerfile are
present.
