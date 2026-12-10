# Worli Dairy

A dairy subscription and early-morning delivery application built as a TypeScript monorepo. The project includes a shared backend, an Expo mobile app for Consumer, Rider and Admin roles, subscription and wallet workflows, delivery operations, demand planning, and Razorpay Test Mode recharge.

## Submission links

- **Repository:** https://github.com/Naseeb7/worli-dairy
- **Hosted API:** https://worli-dairy-api-xm1j.onrender.com
- **API health:** https://worli-dairy-api-xm1j.onrender.com/health
- **Android APK:** Built with EAS; provided as a separate submission artifact.
- **Admin access:** In the Android app after signing in with the Admin demo account. There is no separate Admin URL.

The hosted backend and demo database are deployed. The hosted Consumer, Rider and Admin flows, subscription/delivery/demand workflows, and Razorpay Test Mode recharge were tested using the app configured against the hosted API.

## Demo accounts

Use the assignment OTP `123456` for all demo accounts.

| Role | Phone | Account |
|---|---|---|
| Consumer | `9000000002` | Active subscription, funded wallet and delivery history |
| Consumer | `9000000021` | New account without an active subscription |
| Rider | `9110000001` | Assigned delivery route |
| Admin | `9220000001` | Operational management |

All records are fictional demo data. Razorpay is configured for Test Mode only. Do not use real payment details.

## Core workflows

### Consumer
- Browse the dairy catalogue and manage daily, alternate-day or weekday subscriptions.
- Change quantity, skip a date, or pause a subscription.
- Add eligible add-ons, recharge the wallet using Razorpay Test Mode, and view wallet activity.
- Review offers and savings, delivery calendar, and saved delivery instructions.

### Rider
- View assigned route, customer addresses, instructions and load summary.
- Record Delivered or Not Delivered outcomes with the required delivery evidence.
- Queue actions while offline and synchronize them when connectivity returns.
- Delivery actions are enforced by the backend using server time.

### Admin
- Manage products, customers, subscriptions, wallets, offers, riders and routes.
- Review delivery outcomes and operational records.
- Inspect next-day demand and delivery summaries.
- Configure subscription cutoff and rider lockout settings.

## Business rules

- Business timezone: **Asia/Kolkata (IST)**, independent of the device timezone.
- Subscription cutoff: **20:00 IST**. A change before cutoff affects the next delivery day; a change at or after cutoff affects the day after tomorrow.
- Delivery window: **04:00–07:00 IST**.
- At 07:00, remaining open stops become Not Delivered with reason `missed delivery window`; no wallet debit is made.
- A late offline action is not accepted based on the phone's clock. Server receipt time is authoritative; late actions enter the existing Admin review flow.
- Wallet debit occurs only after a successful delivery. Not Delivered outcomes are not charged.
- Offer eligibility and reward issuance are decided server-side and protected against duplicate application.

## Architecture

- `apps/mobile`: React Native, Expo and Expo Router app.
- `apps/backend`: Express API, domain services, validation, authentication, persistence and scheduled jobs.
- `packages/shared`: shared types, contracts and constants.
- npm workspaces and Turborepo coordinate the monorepo.
- MongoDB transactions protect multi-record and financial operations; use a replica set.
- API routes are versioned under `/api/v1`.

See [mobile setup](apps/mobile/README.md) and [backend setup and operations](apps/backend/README.md).

## Local setup

Requirements: Node.js 22.13 or newer, npm, and MongoDB running as a replica set.

```bash
npm install
cp apps/backend/.env.example apps/backend/.env
```

Configure the backend environment, start a local MongoDB replica set, then seed and run the backend:

```bash
npm run seed --workspace @worli-dairy/backend
npm run dev --workspace @worli-dairy/backend
```

In another terminal, create `apps/mobile/.env` with the local API URL:

```env
EXPO_PUBLIC_API_BASE_URL=http://localhost:5000/api/v1
```

Then start Expo:

```bash
npm run dev --workspace @worli-dairy/mobile
```

For the exact environment variables, seed options, EAS build profile and operational details, see the app-specific READMEs.

## Assignment questions

### 1. A customer taps “skip tomorrow” at 8:05 PM, five minutes after cutoff. What should the app do and why?

The app should explain that tomorrow's delivery is already locked and schedule the skip for the day after tomorrow. It should not silently remove tomorrow's delivery. The 20:00 IST cutoff gives operations time to finalize demand, procurement and rider loads. Applying late changes to the next eligible day keeps the customer-facing schedule consistent with the operational plan.

### 2. A rider marks an order Not Delivered. What happens to the wallet, unsold milk and customer?

The customer is not charged and the wallet is unchanged. The stop records the Not Delivered outcome and its reason, and the customer is notified. The undelivered product returns to the hub for physical reconciliation and disposition. The demo records delivery outcomes and financial effects; it does not claim a complete physical inventory reconciliation system.

### 3. A rider records Delivered offline at 6:55 AM but the phone syncs at 7:20 AM. How should the system decide?

The backend uses server receipt time, not the device clock or the timestamp supplied by the phone. Since the request arrives after the 07:00 lockout, it must not automatically complete the delivery or debit the wallet. It enters the Admin review flow with its available evidence. An Admin decision determines whether the outcome is accepted; the wallet is not charged before approval.

### 4. How should tomorrow's demand be forecast beyond existing subscriptions?

Start with eligible active subscriptions and their scheduled quantities. Adjust for confirmed skips, pauses, new sign-ups and add-ons before cutoff. Use recent weekday-level demand and known festival or local-event adjustments as planning inputs, with Admin override for exceptional days. Keep the forecast and the final locked demand sheet distinct so that late changes do not silently alter the procurement and rider plan.

### 5. Which feature most reduces wastage?

The cutoff-driven demand sheet is the highest-impact operational control. It consolidates active subscriptions and timely changes into a next-day quantity before procurement and route loading. Skips and pauses reduce planned quantities before the cutoff, while the locked sheet gives the team one operational source of truth. Better forecasting can improve the estimate further, but reliable capture of customer intent is the foundation.

### 6. What single metric belongs at the top of the Admin home?

**On-time delivery completion rate**: successful deliveries completed within the 04:00–07:00 IST window divided by deliveries due that day. It summarizes whether the operation fulfilled its core promise and helps Admin quickly identify route or execution problems. The rate should be accompanied by the underlying due, delivered and Not Delivered counts so the percentage is actionable.

### 7. What retention offer or game mechanic would you use, and how would you prevent abuse?

Use delivery streak milestones with a clearly displayed wallet reward. The backend evaluates eligible successful delivery dates and issues each milestone reward idempotently, subject to configured limits. Skipped and paused dates preserve a streak; a finalized Not Delivered outcome breaks it. Eligibility is tied to the account/phone and reward history, with rate limits and server-side checks. Production use should add verified phone authentication and stronger abuse controls; the assignment OTP is only a demo mechanism.

### 8. What did you cut, and what would you build with one more week?

The assignment prioritizes the end-to-end subscription, wallet, delivery and Admin workflows. Advanced geographic route optimization, production SMS/OTP delivery, complete physical inventory reconciliation and a broader referral campaign are outside the delivered scope. With one more week, I would harden edge cases around offline synchronization and Admin review, improve operational reporting and reconciliation, and add stronger production authentication and monitoring before expanding integrations.

## Assumptions and limitations

- Seeded customers, riders, routes, balances and transactions are fictional.
- OTP `123456` is fixed for the assignment; no SMS is sent.
- Razorpay uses Test Mode credentials only; no real money is collected.
- The backend uses in-process scheduled jobs. They run only while the service process is awake. The hosted free service may sleep after inactivity, so the first request can take time to wake it and scheduled jobs do not execute while it is asleep.
- MongoDB must support replica-set transactions.
- The Android APK is built for internal distribution and is supplied separately from this repository.

## AI use

AI assistance was used for engineering planning, implementation support, debugging and documentation. All project decisions, code review and final acceptance remain the responsibility of the project developer.
