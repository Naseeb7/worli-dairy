# Backend setup and operations

## Start locally

From the repository root:

1. Run `npm install`.
2. Copy `apps/backend/.env.example` to `apps/backend/.env`. Replace all placeholder secrets and payment credentials before using protected or payment features.
3. Run MongoDB as a replica set. A local single-node replica set named `rs0` can use `mongodb://127.0.0.1:27017/worli-dairy?replicaSet=rs0`.
4. Seed the fictional demo records with `npm run seed --workspace @worli-dairy/backend`. Seeding is idempotent and does not overwrite existing user/product profile values or wallet balances.
5. Start the API with `npm run dev --workspace @worli-dairy/backend`; production uses `npm run build --workspace @worli-dairy/backend` followed by `npm start --workspace @worli-dairy/backend`.

The API listens on `PORT` (default 5000), exposes `/health`, and serves versioned REST routes under `/api/v1`.

## Demo logins and roles

Use the fixed assignment OTP `123456` with these seeded fictional phone numbers:

- Admin: `9220000001`
- Riders: `9110000001`, `9110000002`
- Active subscribed consumers: `9000000001`–`9000000020`
- New consumer without a subscription: `9000000021`

Backend authorization enforces the `consumer`, `rider` and `admin` roles. The OTP is for demonstration only and is not delivered by SMS.

## Environment configuration

Copy `.env.example` and configure values through the backend environment. `src/config/env.ts` is the centralized parser.

- `NODE_ENV`, `PORT`, `MONGODB_URI`
- `JWT_SECRET`, `JWT_EXPIRES_IN`
- `ORDER_GENERATION_SECRET` for protected internal job-trigger routes (not used by in-process cron)
- Razorpay Test Mode only: `RAZORPAY_KEY_ID` (`rzp_test_...`), `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET`
- `RECHARGE_MIN_AMOUNT_PAISE`, `RECHARGE_MAX_AMOUNT_PAISE`

Never place backend credentials in the mobile app or commit real secrets. The MongoDB URI must point to a replica set because financial and order workflows use transactions. Persisted application settings default to cutoff `20:00`, rider lockout `07:00`, and timezone `Asia/Kolkata`.

## Scheduled operations

`src/server.ts` registers the cron jobs after MongoDB connects. No separate scheduler service or external scheduler is required for normal assignment operation.

The `node-cron` tasks poll every minute with `timezone: Asia/Kolkata` and overlap prevention enabled:

- **Order generation:** Calls the existing generation service. That service applies the persisted business cutoff/settings revision and generates the next eligible delivery date. The default cutoff is 20:00 IST.
- **Delivery lockout:** Calls the existing pending-stop sweep. Due open orders become Not Delivered with `missed delivery window` and no wallet debit. The default lockout is 07:00 IST. Rider requests are independently rejected or routed to review based on server receipt time.

The minute cadence lets persisted cutoff/lockout settings remain authoritative and avoids duplicating cutoff calculations in the scheduler. At default settings the corresponding service is triggered on the 20:00 and 07:00 IST ticks. The cron callback contains no business logic.

Order generation is protected by a database lease and idempotent order/ledger writes. A single invocation has bounded transient retries; if the process stops, a later tick can recover an eligible run after its lease expires. Runs requiring Admin attention use the existing Admin retry endpoint and are not silently reset by cron. The lockout sweep can run repeatedly without creating duplicate outcomes or charges. Logs include job start, completion status/counts and failures.

Hosted execution requires the backend process to remain running. In-process jobs stop when the process stops; this is acceptable for the assignment. Use one continuously running backend instance for predictable assignment scheduling. A managed scheduler can replace this process-local trigger in production. No hosted URL or deployment credentials are currently recorded for this project.

The protected internal endpoints `POST /api/v1/internal/order-generation` and `POST /api/v1/internal/delivery-lockout` remain available for controlled operations and require `x-order-generation-secret` matching the backend-only `ORDER_GENERATION_SECRET`. They are not needed for normal cron operation. Admin generation inspection/retry/backfill uses authenticated Admin endpoints; backfill is restricted to the latest eligible missed date before its rider lockout.

## Demo workflows

- Consumer: authenticate, browse active products, manage subscriptions, view wallet/recharge history, check offers, view delivery calendar and manage saved delivery instructions.
- Rider: authenticate, open today's assigned route/load, inspect customer address/instructions and submit a delivery result with required proof.
- Admin: authenticate to manage products/settings/routes/offers/customers and inspect generation, delivery-review and reconciliation operations.

Seeded demo data includes the product catalogue, 20 subscribed consumers, one consumer without a subscription, riders, Admin, subscriptions, rider mappings/routes, wallets, and coherent generated-order/delivery records. It is safe to rerun. The no-subscription consumer is excluded from seeded route stops and operational order/history generation. On upgrade from the earlier seed, only that account's deterministic seed-created subscription is removed; generated orders, delivery history, wallet and ledger records remain intact. Actual historical delivery records are preserved; the seed does not fabricate records that would conflict with their related order, wallet or delivery state.

## Checks

Run from repository root:

- `npm test --workspace @worli-dairy/backend -- --runInBand <focused-test-file>`
- `npm run typecheck --workspace @worli-dairy/backend`
- `npm run build --workspace @worli-dairy/backend`

The opt-in transaction integration suites require a reachable MongoDB replica set and their corresponding `RUN_*_INTEGRATION_TESTS=true` environment flag.
