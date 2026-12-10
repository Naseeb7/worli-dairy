# Backend setup and operations

Express API for Worli Dairy. The backend owns authentication, role authorization, business rules, MongoDB persistence, payment verification and scheduled operations.

## Requirements

- Node.js 22.13 or newer.
- npm.
- MongoDB running as a replica set. Financial and multi-record workflows use transactions.

## Local setup

Run commands from the repository root:

```bash
npm install
cp apps/backend/.env.example apps/backend/.env
npm run seed --workspace @worli-dairy/backend
npm run dev --workspace @worli-dairy/backend
```

The API listens on `PORT` (default `5000`), exposes `/health`, and serves versioned endpoints under `/api/v1`.

For a local single-node replica set named `rs0`, a MongoDB URI can look like:

```text
mongodb://127.0.0.1:27017/worli-dairy?replicaSet=rs0
```

Production build and start:

```bash
npm run build --workspace @worli-dairy/backend
npm start --workspace @worli-dairy/backend
```

## Environment

Use `apps/backend/.env.example` as the template. The validated variables are parsed in `src/config/env.ts`.

- `NODE_ENV`, `PORT`, `MONGODB_URI`
- `JWT_SECRET` (minimum 32 characters), `JWT_EXPIRES_IN`
- `ORDER_GENERATION_SECRET` for protected internal job-trigger endpoints
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` — Razorpay Test Mode only
- `RECHARGE_MIN_AMOUNT_PAISE`, `RECHARGE_MAX_AMOUNT_PAISE` — optional recharge limits in paise

Never commit real credentials or expose backend secrets in the mobile app. Configure Razorpay credentials on the server only. The MongoDB URI must target a replica set or compatible managed MongoDB deployment.

Persisted application settings default to a subscription cutoff of `20:00`, rider lockout of `07:00`, and timezone `Asia/Kolkata`. The rider delivery window opens at 04:00 IST.

## Hosted API

- Base URL: https://worli-dairy-api-xm1j.onrender.com
- Health endpoint: https://worli-dairy-api-xm1j.onrender.com/health
- API base path: `https://worli-dairy-api-xm1j.onrender.com/api/v1`

The hosted service uses Render Free. It may sleep after inactivity; the first request can incur a cold start. In-process cron jobs run only while the service process is awake and do not run during sleep. This is an assignment deployment trade-off, not a durable production scheduling design.

## Demo accounts and OTP

All seeded data is fictional. Use the fixed assignment OTP `123456`.

| Role | Phone | Details |
|---|---|---|
| Admin | `9220000001` | Admin operations |
| Rider | `9110000001` | Assigned route |
| Rider | `9110000002` | Assigned route |
| Consumer | `9000000002` | Active subscription, funded wallet, streak and delivery history |
| Consumer | `9000000021` | No active subscription |

The submission seed also creates the catalogue, consumer accounts, rider routes, subscriptions, wallets, offers and delivery history required for the walkthrough.

## Submission seed

Use the dedicated submission seed only against a fresh, explicitly named demo database. It requires `SEED_TARGET_DATABASE` and verifies that the database name in `MONGODB_URI` matches that target before writing.

Example for a local disposable database:

```bash
SEED_TARGET_DATABASE=worli-dairy-submission-test npm run seed:submission --workspace @worli-dairy/backend
```

PowerShell:

```powershell
$env:SEED_TARGET_DATABASE = "worli-dairy-submission-test"
npm run seed:submission --workspace @worli-dairy/backend
```

The script reuses the existing seed logic and verifies the minimum submission data. It does not clear the database. Do not run it against a database containing unrelated or production data.

## Scheduled operations

Cron jobs are registered after MongoDB connects. They poll once per minute in `Asia/Kolkata` and call the existing domain services; the scheduler does not duplicate business logic.

- **Order generation:** Generates eligible next-day orders using the persisted cutoff/settings snapshot. Default cutoff: 20:00 IST.
- **Delivery lockout:** Marks remaining open stops Not Delivered with reason `missed delivery window` at the 07:00 IST lockout. It does not debit wallets.

Rider delivery actions are independently enforced by backend server time. Requests received after lockout are not accepted as on-time deliveries based on device timestamps; late actions follow the Admin review path. Repeated lockout processing is safe against duplicate outcomes and charges.

Order generation uses database leasing and idempotent writes. Transient failures have bounded retries; a later tick can recover eligible work after a lease expires. Runs requiring Admin attention use the existing Admin retry workflow.

The internal endpoints `POST /api/v1/internal/order-generation` and `POST /api/v1/internal/delivery-lockout` require the backend-only `ORDER_GENERATION_SECRET`. They are not needed for normal cron operation.

## Payment safety

- The server creates Razorpay orders.
- The server verifies payment signatures and webhook signatures.
- Wallet credit is idempotent so duplicate callbacks or webhook deliveries do not credit twice.
- Use Test Mode only for this assignment. Never expose the Razorpay secret or webhook secret to the app.

## Checks

Run from the repository root:

```bash
npm run typecheck --workspace @worli-dairy/backend
npm run build --workspace @worli-dairy/backend
npm test --workspace @worli-dairy/backend
```

Transaction integration tests require a reachable MongoDB replica set and their corresponding opt-in environment flags.

See the [root README](../../README.md) for the complete assignment overview and business answers. See the [mobile README](../mobile/README.md) for app configuration and Android build instructions.
