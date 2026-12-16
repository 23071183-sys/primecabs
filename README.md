# PrimeCabs

Scheduled intercity shared cabs for Tier-2/3 India. One backend and database serve three apps: Customer (Android + iPhone), Driver (Android) and the Admin Portal (web).

Requirements: [docs/client_answers.md](docs/client_answers.md). Defaults and open questions: [docs/decisions.md](docs/decisions.md). API reference: [docs/api.md](docs/api.md). Hosting: [docs/deploy.md](docs/deploy.md). Work tracking: [GitHub project board](https://github.com/users/23071183-sys/projects/4).

## Status

| Step | What | State |
|---|---|---|
| a | Backend, database, seed data, tests (`apps/api`) | Built |
| b | Admin Portal (`apps/admin`) | Built |
| b2 | Spoke partner site for fleet owners (`apps/partner`) | Built |
| c | Driver App: Flutter (`apps/driver_flutter`), earlier Expo version kept in `apps/driver` | Built |
| d | Customer App: Flutter (`apps/customer_flutter`) | Built |

## Run it on this Mac

Node 24 is installed in `~/.local/node`. Add it to your shell once:

```bash
echo 'export PATH="$HOME/.local/node/bin:$PATH"' >> ~/.zprofile && source ~/.zprofile
```

Then, from the `primecabs` folder:

```bash
npm install
```

Start the database in its own terminal tab and leave it running (data is kept in `apps/api/.pgdata`):

```bash
npm run db:start
```

In a second tab, create the tables and load the seed data (safe to run again):

```bash
npm run db:migrate && npm run db:seed
```

Start the API on http://localhost:4000:

```bash
npm run api:dev
```

In a third tab, start the Admin Portal on http://localhost:5173 (it reaches the API through a built-in proxy):

```bash
npm run admin:dev
```

The spoke partner site (fleet owners) runs on http://localhost:5174 the same way:

```bash
npm run partner:dev
```

Start the Driver App. Either preview it in a browser at http://localhost:8081:

```bash
npm run driver:web
```

or run it on a phone with Expo Go (same Wi-Fi as this Mac; scan the QR code):

```bash
npm run driver:start
```

The app finds the API on this Mac automatically. To use the hosted API instead, see [docs/deploy.md](docs/deploy.md).

Run all tests (the database must be running):

```bash
npm test
```

### Flutter apps (Android and iPhone)

The Flutter SDK is in `~/.local/flutter`. Add it to your shell once:

```bash
echo 'export PATH="$HOME/.local/flutter/bin:$PATH"' >> ~/.zprofile && source ~/.zprofile
```

With the API running, start an app on the iPhone Simulator (Xcode must be installed; `open -a Simulator` first):

```bash
cd apps/customer_flutter && flutter run -d "iPhone 18 Pro"
```

```bash
cd apps/driver_flutter && flutter run -d "iPhone 18 Pro"
```

Or in Chrome with `flutter run -d chrome`.

**Android APKs without a Mac:** GitHub builds both APKs (pointed at the hosted API) on every push to `main` that touches the Flutter apps, or on demand from **Actions → Android APKs → Run workflow**. Download them from that run's **Artifacts**. Each build is signed with a fresh debug key, so uninstall the previous version before installing a new one. Both apps share `packages/primecabs_core` (API client, models, formatting) and `packages/primecabs_ui` (theme and widgets). Tests: `flutter test` in each app, and `dart test` in `packages/primecabs_core`. See each app's README for using the hosted API.

## Development accounts

- **Super admin:** `admin@primecabs.local`, password in `apps/api/.env` (`ADMIN_PASSWORD`).
- **Demo admins** (password `DEMO_PASSWORD` in `apps/api/.env`, or `ADMIN_PASSWORD` when that is empty): `demo-admin@primecabs.local` (super admin), `location@primecabs.local` (Nagpur, Seoni and Chhindwara), `support@primecabs.local`, `accounts@primecabs.local`.
- **Demo driver, approved:** phone 90000 00001 (Ramesh, Ertiga MH31AB1234, yellow plate). He has an open ride Nagpur → Seoni tomorrow at 7:30 AM (₹550/seat) and a return ride waiting for fare approval.
- **Demo driver, pending approval:** 90000 00002 (Sunil, Dzire, white plate).
- **Demo customer:** 90000 00003 (Anita, profile complete).
- **Demo spoke partner:** Seoni Travels, approved, PrimeCabs keeps 15%. Partner site sign-in `partner@primecabs.local` (same password as the demo admins), or phone 90000 00020. Fleet drivers (driver app → **Spoke partner driver**): 90000 00021 (Mahesh, Ertiga, may publish rides; open ride Seoni → Nagpur tomorrow 8:00 AM at ₹520) and 90000 00022 (Sanjay, Dzire, owner publishes). Fleet fares Seoni ↔ Nagpur: Ertiga ₹520, Dzire ₹480.

Phone sign-in uses a fake SMS sender in development. The code is printed in the API log and returned as `devCode` in the `/auth/otp/request` response. Payments use a fake gateway that behaves like Razorpay test mode. No real SMS is sent and no money moves.

## Keys and secrets

All keys live in `apps/api/.env`, which git ignores. `apps/api/.env.example` lists every variable. To switch on real services later, set `SMS_PROVIDER=msg91` (after DLT registration) and `PAYMENT_PROVIDER=razorpay` with **test** keys first.
