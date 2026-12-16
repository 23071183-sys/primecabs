# Deploying PrimeCabs

The backend and admin portal run on **Render** (Singapore). The database is a free **Neon** Postgres (Singapore). The mobile apps (Flutter) talk to the hosted API.
The Render side is described in [`render.yaml`](../render.yaml), so Render creates it from the GitHub repo in one go.

## What runs where (free plans)

| Name | What | Where | Cost |
|---|---|---|---|
| `primecabs-api` | Fastify API. Runs migrations and the seed each time it starts | Render, free, Singapore | $0 |
| `primecabs` (Neon project) | PostgreSQL. Also holds uploaded driver documents | Neon, free, AWS Singapore | $0 |
| `primecabs-admin` | Admin portal (static site) | Render, free | $0 |
| `primecabs-partner` | Spoke partner site for fleet owners (static site) | Render, free | $0 |

Every push to `main` deploys automatically.

> **Why Neon:** the first deploy used Render's free database, which Render expires 30 days after creation. When it expired (Dec 2026) the API could no longer start (`P1001: Can't reach database server`). Neon's free databases don't expire.

**Free-plan limits to know:**
- **The API sleeps after 15 minutes without requests.** The next request wakes it, which takes about a minute (longer right after a deploy, because migrations and the seed run first). Seat holds still expire correctly: they are checked on every request.
- **Neon's free database sleeps when idle** and wakes on the first query (a second or so). It has 1 GB of storage.
- **No disk**, so driver documents are stored in the database (`STORAGE_PROVIDER=database`). 1 GB is enough for a few hundred drivers' documents.

### Database connection (`DATABASE_URL`)

In Neon: project **primecabs** → **Connect** → turn **Connection pooling off** (Prisma migrations need the direct connection) → copy the connection string. It ends in `?sslmode=require`.
In Render: **primecabs-api → Environment** → set `DATABASE_URL` to that string → **Save, rebuild and deploy**. It's a secret, so it lives only in Render, never in git.

> **This is a test (staging) server.** `NODE_ENV=staging` uses the fake SMS sender (sign-in codes are shown in the app) and the fake payment gateway. Anyone with the URL can sign in as any phone number, so **use only demo data**. Switch to `production` once MSG91 and Razorpay are set up (below).

## First deploy (once)

1. Sign in at https://dashboard.render.com with GitHub (account **23071183-sys**). No payment method is needed for the free plan.
2. Click **New → Blueprint**, pick the **primecabs** repository, branch `main`. Render reads `render.yaml`.
3. Render asks for the values marked `sync: false`:
   - **DATABASE_URL**: Neon's direct connection string (see "Database connection" above).
   - **ADMIN_EMAIL**: the first super admin's email.
   - **ADMIN_PASSWORD**: a strong password (12+ characters). Keep it in a password manager.
   - **DEMO_PASSWORD**: the password for the demo sign-ins you share with testers (demo admins and the demo partner). Use a different one from ADMIN_PASSWORD. Changing it and redeploying changes it on every demo account.
   - Leave the Razorpay and MSG91 fields **empty** for now.
4. Click **Apply**. The first build and start take about 5 to 10 minutes. When `primecabs-api` shows **Live**, open `https://primecabs-api.onrender.com/health`. It should show `{"ok":true}`.
5. Open the admin portal at `https://primecabs-admin.onrender.com` and sign in with ADMIN_EMAIL / ADMIN_PASSWORD.

If Render gives a service a different address (e.g. `primecabs-api-x1y2.onrender.com` when the name is taken), put the real addresses in `render.yaml` (`CORS_ORIGINS` on the API, `VITE_API_URL` on the admin and partner sites), push, and use them in the steps below. They are written out because Render's `fromService` host is the internal name, which browsers can't reach.

## Point the mobile apps at the hosted API

**Flutter driver app** (`apps/driver_flutter`): pass the API address when running or building:

```bash
cd apps/driver_flutter && flutter run --dart-define=API_URL=https://primecabs-api.onrender.com
```

The same `--dart-define` goes on `flutter build apk` or `flutter build ipa` for test builds.

**Expo driver app** (`apps/driver`, kept for reference): set `EXPO_PUBLIC_API_URL` in `apps/driver/.env` (not committed):

```
EXPO_PUBLIC_API_URL=https://primecabs-api.onrender.com
```

Then `npm run driver:start` and scan the QR code with Expo Go. Testers' phones no longer need to be on your Wi-Fi to reach the API.
(The app's JavaScript still comes from your Mac's Expo server. Publishing it with EAS Update so testers can open it without your Mac running is the next step.)

## Demo data on the hosted server

`SEED_DEMO=true` creates the same demo drivers, ride, customer and staff accounts as locally (see the README). The demo staff accounts (including a demo super admin, `demo-admin@primecabs.local`) and the demo spoke partner (`partner@primecabs.local` on https://primecabs-partner.onrender.com) use DEMO_PASSWORD (ADMIN_PASSWORD if it is not set). Set `SEED_DEMO=false` in Render before any real use.

## Going live later

1. **Razorpay**: create the account, copy the **test** keys into Render (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`), add a webhook to `https://primecabs-api.onrender.com/api/v1/webhooks/razorpay` for `payment.captured` and `payment.failed` and copy its secret into `RAZORPAY_WEBHOOK_SECRET`, then set `PAYMENT_PROVIDER=razorpay`.
2. **SMS**: after DLT registration, add `MSG91_AUTH_KEY` and `MSG91_TEMPLATE_ID` and set `SMS_PROVIDER=msg91`.
3. Set `SEED_DEMO=false` and `NODE_ENV=production`. The API refuses to start in production while any fake provider is still switched on.
4. Add your own domains in Render (for example `api.primecabs.in`, `admin.primecabs.in`), update `CORS_ORIGINS` and the apps' `EXPO_PUBLIC_API_URL`.

## Operations

- **Logs**: Render dashboard → service → Logs.
- **Database backups**: Neon keeps a short restore window on the free plan (Neon console → primecabs → Backup & Restore).
- **Rollback**: Dashboard → primecabs-api → Events → pick an earlier deploy → Rollback.
- **Secrets**: change them in Render → Environment. Changing `DATA_ENCRYPTION_KEY` makes stored bank account numbers unreadable, so don't rotate it without a migration.

## Moving off the free plan

When PrimeCabs needs to stay awake and keep its data: in `render.yaml` set the API to `plan: starter` (about $7/month), and move the Neon project to a paid plan if it outgrows 1 GB or needs longer backups. Documents can stay in the database, or switch to a disk (`STORAGE_PROVIDER=local`, `STORAGE_DIR=/var/data/storage` and a `disk:` block) once the API is on a paid plan.
