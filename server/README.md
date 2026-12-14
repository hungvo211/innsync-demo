# Innsync server (Channex connector)

Backend that lets the CMS talk to Channex: it provisions a hotel in Channex, pushes rates, availability and restrictions (ARI), and receives bookings (webhook + feed polling), storing them safely before acknowledging.

Node >= 22.5, no third-party dependencies, SQLite (`node:sqlite`).

## Data flow
```
CMS (browser) --Bearer token--> Innsync server --user-api-key--> Channex --> Booking.com / Agoda / ...
CMS <-- GET /api/v1/inbound --- Innsync server <-- webhook / feed -- Channex
```
Booking receive order (important): fetch revision -> **store (encrypted)** -> acknowledge to Channex -> CMS applies -> CMS confirms `applied`.
Channex masks guest data on acknowledged revisions, so data must be stored before the ack.

## API
| Method / path | Auth | Purpose |
|---|---|---|
| `POST /admin/tenants` | `ADMIN_TOKEN` | Link a hotel: creates (or reuses via `channexPropertyId`) the Channex property, room types, rate plans, registers the webhook. Returns the tenant token once. |
| `POST /api/v1/ari` | tenant token | Push availability, rates, min stay, CTA, CTD, stop sell. |
| `POST /api/v1/sync/pull` | tenant token | Read the Channex feed now (fallback when no webhook). |
| `GET /api/v1/inbound` | tenant token | Bookings received and not yet applied by the CMS. |
| `POST /api/v1/inbound/:id/applied` | tenant token | CMS confirms it applied a revision. |
| `GET /api/v1/status` | tenant token | Link state and counters. |
| `POST /webhooks/channex` | `X-Channex-Webhook-Secret` | Channex booking events. |
| `GET /healthz` | none | Health check. |

## Run
```bash
cp .env.example .env   # fill in, never commit
set -a; . ./.env; set +a
npm start
# tests (no secrets, mock Channex)
npm test
```
Docker: `docker build -t innsync-server . && docker run -p 8080:8080 --env-file .env -v innsync-data:/data innsync-server`

Provision a hotel:
```bash
curl -X POST $PUBLIC_URL/admin/tenants -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' -d '{
 "id":"sunrise","name":"Sunrise Beach Resort","currency":"VND",
 "rooms":[{"id":"r1","title":"Deluxe","count":6,"adults":2,"base":1200000}],
 "plans":[{"id":"bar","title":"BAR"},{"id":"nr","title":"Non-refundable","adj":-10},{"id":"bb","title":"Breakfast","add":150000}]}'
```
Then enter the server address and the returned token in the CMS, tab Kenh OTA.

## Security and data protection (implemented)
- Tokens are stored as SHA-256 hashes; the admin and webhook secrets come from environment variables and are compared in constant time.
- Guest personal data is encrypted at rest (AES-256-GCM, `DATA_KEY`) and purged 30 days after the CMS applied it.
- Webhook is untrusted until the secret matches; duplicates are ignored; unknown properties get 200 (no endless retries).
- Rate limit 120 requests/minute per token+IP, 2 MB body limit, strict input validation (dates, prices 1,000 to 100,000,000 VND).
- Tenant isolation: a token only sees its own revisions (tested).

## Not done yet (before production)
- Real user login (the CMS still uses the demo login; the tenant token is configured by hand).
- Booking data lives in the browser; the server only relays. Moving the CMS data into the server DB is the next step.
- PostgreSQL instead of SQLite when running more than one instance; backups.
- Production Channex account and key; HTTPS termination; hosting in Vietnam.
