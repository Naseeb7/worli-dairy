# Worli Dairy

Worli Dairy is a milk subscription and delivery management application. It is a TypeScript monorepo with an Expo mobile app, an Express API, MongoDB persistence, and a small shared contracts package.

## Architecture

- `apps/mobile` — React Native + Expo Router consumer, rider and admin clients.
- `apps/backend` — Express 5 modular monolith. Domain modules own their routes, services, models and validation.
- `packages/shared` — Cross-platform API contracts, role identifiers and constants. Business rules, database models, authorization and secrets remain backend-owned.
- npm workspaces and Turborepo coordinate builds and typechecks.
- MongoDB transactions protect financial and multi-record operations. Use a replica set for local and hosted MongoDB.

The backend exposes REST endpoints under `/api/v1`. Success and error envelopes are centralized in the backend. Authentication uses a documented fixed assignment OTP and backend-signed JWT bearer tokens.

## Local setup

Requirements: Node.js 20 or newer, npm, and MongoDB running as a replica set (transactions are required).

1. Install workspace dependencies: `npm install`.
2. Copy `apps/backend/.env.example` to `apps/backend/.env` and replace placeholder secrets/credentials.
3. Initialize a local single-node replica set named `rs0`, then use a URI such as `mongodb://127.0.0.1:27017/worli-dairy?replicaSet=rs0`.
4. Seed demo data: `npm run seed --workspace @worli-dairy/backend`.
5. Start the backend and mobile app with `npm run dev`, or start only the backend with `npm run dev --workspace @worli-dairy/backend`.

For backend production mode, build with `npm run build --workspace @worli-dairy/backend`, then run `npm start --workspace @worli-dairy/backend`.

## Backend environment

The validated environment variables are defined in `apps/backend/src/config/env.ts`; use `.env.example` as the exact template.

- `NODE_ENV`, `PORT`, `MONGODB_URI` — runtime and database connection.
- `JWT_SECRET` (at least 32 characters), `JWT_EXPIRES_IN` — backend session signing.
- `ORDER_GENERATION_SECRET` — backend-only credential for the retained protected internal job-trigger APIs. The in-process cron jobs do not require an external scheduler.
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` — test-mode payment credentials; the key ID must begin with `rzp_test_`. API key and API secret must be configured together. Never put these values in mobile configuration.
- `RECHARGE_MIN_AMOUNT_PAISE`, `RECHARGE_MAX_AMOUNT_PAISE` — optional integer-paise recharge limits (defaults: 100 and 1,000,000).

Persisted application settings are separate from environment configuration. Defaults are a 20:00 subscription cutoff, 07:00 rider lockout, and `Asia/Kolkata` timezone.

## Roles and demo login

The backend enforces role access on protected endpoints. Consumers manage their own subscriptions, wallet, offers and delivery history; riders read assigned stops and record delivery outcomes; Admins manage products, settings, customers, routes, offers and operational reviews.

The idempotent development seed supplies 20 active subscribed consumers and one active consumer without a subscription. All demo accounts use the assignment OTP `123456`:

- Admin: `9220000001`
- Riders: `9110000001`, `9110000002`
- Active Consumer: `9000000001` (subscribed)
- New Consumer: `9000000021` (no subscription)

Do not use these demo credentials as production accounts. See [backend demo and operations notes](apps/backend/README.md).

## In-process scheduled jobs

After MongoDB connects, the backend starts two in-process cron jobs. They poll once per minute in the explicit `Asia/Kolkata` timezone and call the existing services, which determine whether work is due using persisted settings and order snapshots:

- Order generation creates the next eligible delivery date after the active cutoff (default 20:00 IST).
- Delivery lockout marks remaining due open stops Not Delivered with reason `missed delivery window` (default 07:00 IST); it does not debit wallets.

The order generator has its own bounded retry, lease and idempotency protections. A process restart lets the next cron tick resume eligible work; a generation run that reaches Admin attention remains subject to the existing Admin retry workflow. Lockout can be safely invoked repeatedly. Rider APIs independently enforce the server-side lockout, so cron is not the deadline enforcement mechanism. Logs include job start, completion results and failures. See [backend operations notes](apps/backend/README.md).

In-process scheduling runs only while the backend process is running. Keep the backend process alive in hosted environments; for this assignment, one continuously running backend instance is sufficient. A managed scheduler can replace the in-process trigger in production. The protected internal trigger endpoints remain available but are not required for normal scheduling.

## Eight business questions and adopted answers

These questions summarize decisions supplied for this project; they are not additional business rules.

1. **When do subscription changes take effect?** Before 20:00 IST, tomorrow; at or after cutoff, the day after tomorrow.
2. **When are daily deliveries expected?** The operating delivery cycle is 04:00–07:00 in the configured business timezone (default `Asia/Kolkata`).
3. **What happens to an open stop at rider lockout?** It becomes Not Delivered with `missed delivery window`; the customer is not charged.
4. **How are late offline delivery actions handled?** They enter Admin review and do not debit until approved; server receipt time is authoritative.
5. **How is a customer assigned to a rider?** Admin-managed customer-to-rider/route mappings are snapshotted onto generated orders; there is no geographic optimization.
6. **When is wallet eligibility checked?** At the scheduled generation cutoff. A positive balance qualifies one delivery, including the agreed grace delivery; zero or negative balance does not qualify.
7. **When is an order charged?** Only after successful delivery, for the full net payable. Not Delivered and zero-pay orders create no debit.
8. **How are offers applied?** The backend decides eligibility and applies at most one qualifying offer; clients do not submit authoritative discounts.

## Key assumptions

- The seeded people, routes and balances are fictional demonstration records.
- Business dates and cutoffs come from persisted backend settings; the defaults are `Asia/Kolkata`, 20:00 and 07:00.
- MongoDB runs as a replica set so transactional operations are available.

## Hosted access, AI disclosure and limitations

- **Deployment status:** Not deployed. Hosted API URL: **Pending**. Android APK link: **Pending**. No deployment URL or hosted account details were supplied, so none are published here.
- **AI-use disclosure:** AI assistance was used for engineering planning, implementation support and documentation. The project lead is responsible for reviewing and accepting the resulting work.
- **Scheduling limitation:** In-process cron does not run while the backend is stopped. It is not a distributed scheduler for multiple independent backend processes.
- **Database limitation:** MongoDB transactions require a replica set or compatible managed MongoDB deployment.
- **Demo limitation:** Authentication uses a fixed assignment OTP; it is not an SMS delivery system.

## Vacation pauses and delivery streaks

Only successful deliveries on scheduled business dates increment a streak. A Not Delivered result breaks it. Paused vacation dates and individually skipped delivery dates preserve the streak and neither increment nor break it; dates without a scheduled delivery have no effect. A delivery pending Admin review has no streak effect until finalized. Streak reconciliation uses each order's business delivery date, so late Admin decisions are applied to the correct date. Rewards are issued only for enabled configured milestones and are idempotent.

## Scope cuts and demo/submission flow

The assignment implementation uses mock OTP rather than SMS, Razorpay Test Mode rather than live payments, fixed customer-to-rider route mappings rather than geographic optimization, and in-process jobs rather than a managed scheduler. Optional future integrations and production deployment are not represented as complete.

For a local walkthrough: start MongoDB as a replica set, seed data, run the backend and Expo app, then sign in as the active consumer to inspect catalogue/subscription/calendar flows; sign in as the new consumer to verify the empty subscription state; use a Rider account to view stops and record delivery; and use Admin to inspect routes, customers, demand and operations. Fill in the hosted API URL and APK link above only after deployment/build verification, then include the setup and demo credentials with the submission.

## Checks

- `npm run typecheck`
- `npm run build`
- `npm test --workspace @worli-dairy/backend`
