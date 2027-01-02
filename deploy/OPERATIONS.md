# Running Aicser in production

## What runs

| Part | Holds state | Notes |
| --- | --- | --- |
| Server (API) | No | Scale out freely. |
| Worker | No | Alerts, schedules, Agent tasks, sensor readers, pipelines. Jobs that must run once take a Redis lease, so extra replicas are safe. |
| Client (web) | No | Scale out freely. |
| PostgreSQL | **Yes** | Everything people create: users, connections, models, dashboards, alerts, audit log. |
| Lake and uploads (`/app/lake`, `/app/uploads`, or object storage) | **Yes** | Lakehouse tables, uploaded files, exports. |
| Redis | No | Cache and job queue. Losing it drops queued jobs; scheduled ones run again at their next time. |

Two secrets must be kept with the backups: `SECRET_KEY` (sign-in tokens) and `ENCRYPTION_KEY` (connection passwords and API keys are encrypted with it). **A database backup without `ENCRYPTION_KEY` cannot open any saved connection.**

## Kubernetes (Helm)

```bash
kubectl create secret generic aicser-server-secrets --from-env-file=server.env
helm upgrade --install aicser deploy/helm/aicser \
  --set server.image=REGISTRY/aicser-server:VERSION \
  --set client.image=REGISTRY/aicser-client:VERSION \
  --set persistence.enabled=true --set persistence.existingClaim=aicser-shared
```

- Migrations run as a Job before new pods start (`migrations.enabled`).
- Use managed PostgreSQL (16+, `pgvector` extension) and managed Redis; set `DATABASE_URL` and `REDIS_URL` in the secret.
- Lake and uploads need a ReadWriteMany volume (EFS, Azure Files, Filestore), or configure object storage in Settings › Lakehouse and leave `persistence` off.
- Pod disruption budgets keep one server and one client up during node drains.

## Backups

| What | How | Suggested frequency |
| --- | --- | --- |
| PostgreSQL | Managed service point-in-time recovery, or `pg_dump -Fc` | Continuous (PITR), or nightly dump |
| Lake and uploads | Object storage versioning, or volume snapshots | Daily |
| `SECRET_KEY`, `ENCRYPTION_KEY` | Your secrets manager | On change |

Restore drill (do it once before go-live, then quarterly):

1. Restore PostgreSQL into a new database; restore lake/uploads to the same paths or bucket.
2. Deploy the **same version** that took the backup, with the same `SECRET_KEY` and `ENCRYPTION_KEY`.
3. Sign in, open a dashboard, test one connection, and check Settings › Audit log shows recent entries.
4. Upgrade to the current version if needed (migrations run on start).

## Recovery targets

With managed PostgreSQL point-in-time recovery and versioned object storage, a realistic target is **data loss of minutes (RPO ≤ 15 min)** and **back in service within an hour (RTO ≤ 1 h)**: restore the database, point a fresh deployment at it. Without PITR, RPO is the time since the last dump.

For a standby region, replicate PostgreSQL (read replica promoted on failover) and the lake bucket (cross-region replication); keep the images in a registry both regions can pull.

## Upgrades

1. Back up PostgreSQL.
2. Read the release notes for anything marked *action needed*.
3. `helm upgrade` (or `make ee-serial` on Docker Compose). Migrations run first; pods roll one at a time.
4. Roll back by deploying the previous version **and** restoring the database if a migration changed data. Migrations are forward-only.

## Rotating the encryption key

`ENCRYPTION_KEY` encrypts stored connection passwords and tokens. Keep it apart from database backups.

1. Set the new key as `ENCRYPTION_KEY` and the old one as `ENCRYPTION_KEYS_OLD`; restart server and worker.
2. `docker compose exec server python -m src.core.rotate_encryption_key` shows what would change; add `--apply` to change it.
3. When it reports 0, remove `ENCRYPTION_KEYS_OLD` and restart. Keep the old key as long as you keep older backups.

`SECRET_KEY` and `JWT_SECRET_KEY` can be replaced at any time: people sign in again, and embed links are made again. Audit seals use a key derived from `SECRET_KEY` unless `AUDIT_SEAL_KEY` is set: set it, and keep it, before replacing `SECRET_KEY`.

## Monitoring

- `GET /health` on the server and client for load balancers and uptime checks.
- `deploy/observability/` has an OpenTelemetry collector, Prometheus and Tempo configuration; set `OTEL_EXPORTER_OTLP_ENDPOINT` to send traces and metrics.
- Watch: worker running (the Alerts page warns when it is down), queue depth in Redis, PostgreSQL connections and disk, AI spend (Settings › Usage & billing).
- `/status` (public): each part of the service now, 90 days of uptime and incidents; the worker probes every minute and
  emails `AISER_OPERATOR_EMAILS` when a part fails two checks in a row and when it recovers.
- Server logs `Request … holds 2 database connections at once` for any route that keeps one pooled connection while
  opening another; such a route stalls under load. Set `POOL_WATCH_STACK=1` to log where the second one was opened.

## Data location

Set `DATA_REGION` to the country code where the database and files are hosted (for example `SG`). Settings › AI
residency compares it with each organization's country rule on data location (Vietnam and Indonesia's financial
sector, for example) and warns when they differ.

## TLS and post-quantum key exchange

Aicser serves plain HTTP inside its network; HTTPS ends at the load balancer or proxy in front. Use TLS 1.3 (1.2 only
for old clients) with the hybrid post-quantum key exchange `X25519MLKEM768`, so traffic recorded today can't be
decrypted later by a quantum computer. Current Chrome, Edge, Firefox and Safari offer it.

- AWS ALB (Helm chart): the listener gets `ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09` by default
  (`ingress.tls.albSslPolicy`; the FIPS variant is `ELBSecurityPolicy-TLS13-1-2-FIPS-PQ-2025-09`).
- Caddy 2.10 or later: on by default.
- nginx built with OpenSSL 3.5 or later: `ssl_protocols TLSv1.2 TLSv1.3;` and
  `ssl_ecdh_curve X25519MLKEM768:X25519:prime256v1;`.
- Cloudflare: on by default towards browsers; turn it on towards your origin too.

Outgoing connections (AI providers, databases, warehouses, mail) use the image's OpenSSL 3.5, which offers the same
hybrid first and falls back to classic TLS 1.3 or 1.2 when the other side doesn't support it. Check a host with
`openssl s_client -groups X25519MLKEM768 -connect app.example.com:443` (it fails if the host can't negotiate it).

## Organizations' addresses

An organization's shop, page or form can have its own address: a free `name.<AISER_SITES_DOMAIN>`, or a host under a
domain it proved it owns (Settings › Domains: a TXT record at `_aicser.<domain>`). Set `AISER_APP_HOSTS` on the web
app to its own hosts; any other host is then served as the organization's page (only that page, its own paths, paying
and the customer page; the app itself is never reachable there).

- DNS: a wildcard `*.<AISER_SITES_DOMAIN>` and `sites.<AISER_SITES_DOMAIN>` to the web app. Organizations point their
  host's CNAME at `sites.<AISER_SITES_DOMAIN>` (or `AISER_SITES_TARGET`); an apex name uses the same A/AAAA records.
- Certificates: issue them on demand, and only for hosts Aicser serves, by asking the server first:

```caddyfile
{
    on_demand_tls {
        ask http://server:8000/api/sites/tls-ask
    }
}
https:// {
    tls {
        on_demand
    }
    reverse_proxy web:3000
}
```

  On the hosted cloud, Cloudflare for SaaS (custom hostnames) does the same in front of the web app.
- Mail as an organization's domain goes through Resend (`RESEND_API_KEY`): turning it on for a proven domain adds the
  domain there and shows the records to set (DKIM, SPF, bounces; MX when it receives mail too).

## Mailboxes

Organizations connect mailboxes in Settings › Integrations › Email. They become conversations in the customers inbox:

- **Google or Microsoft** (first choice): a sign-in with the Google or Microsoft app already set up for Drives and mail
  (same callback, `/api/drives/callback/gmail` or `/outlook`). The app must also allow `gmail.send`
  (Google) or `Mail.Send` (Microsoft); Settings › Integrations lists every permission to enable. Google treats
  `gmail.readonly` as restricted, so a production Google app needs its verification. No password is kept.
- **Another mail server**: SMTP (587 STARTTLS or 465) and optionally IMAP (993) with an app password.
- **Aicser mail**: an address on a domain proven and set up for mail in Settings › Domains. It needs `RESEND_API_KEY`,
  and `RESEND_WEBHOOK_SECRET` for received mail and bounces.

The worker reads signed-in and IMAP mailboxes once a minute, only mail that arrives after connecting. Out-of-office
notes, bounces and mailing lists are kept but never answered. Mail other than replies carries a one-click unsubscribe
link. A mailbox sends at most its daily limit (default 400, or 1,000 for Aicser mail; each organization can change it).
It pauses itself when more than 5% of a week's mail bounces or more than 0.3% is marked as spam (from 50 mails), and its
owner is told.

Aicser mail on the hosted service is priced in `pricing/plans.py`: each plan includes `HOSTED_MAIL_INCLUDED` mails a
calendar month (Free 100, Pro and Shop 1,000, Team 5,000, Enterprise 20,000); past that each mail sent spends
`HOSTED_MAIL_CREDITS_PER_MAIL` credits (1, about $0.013 at the lowest credit price against about $0.001 at Resend, so
over 90% margin). Only mail that went out counts. Without credits a mail is not sent and says why, and a campaign waits;
admins are told once a month per campaign. Own mailboxes and self-hosted servers are never charged.

## Capacity

One API process serves roughly 250–300 simple requests a second (a page opening makes about 25). For more people at
once, run more processes:

- `SERVER_WORKERS` (default 1): API processes. Live features (channels, co-editing, presence) are shared between
  processes through Redis, so `REDIS_URL` must be set; browsers need WebSockets (long-polling can't follow a person
  between processes).
- HTTPS with HTTP/2 in front (a load balancer such as the AWS ALB the Helm chart uses, or Caddy or nginx for Docker
  Compose installs): a page opens with about 25 requests, and over plain HTTP/1.1 browsers send only six at a time, so
  the rest wait (measured: up to 0.7 s each).
- Memory: each process holds the app and its local embedding model (about 1.7 GB).
- Database connections: each process opens up to `DB_POOL_SIZE + DB_POOL_MAX_OVERFLOW` (15 + 20). Keep
  `SERVER_WORKERS × (pool + overflow)` plus the worker's own well under PostgreSQL's `max_connections` (100 by
  default): for 3 processes, `DB_POOL_SIZE=10` and `DB_POOL_MAX_OVERFLOW=10`, or raise `max_connections`.
