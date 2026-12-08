# Backend demo accounts

Run the idempotent seed with `npm run seed -w @worli-dairy/backend`.

All demo accounts use the fixed assignment OTP `123456`:

- Admin: `9220000001`
- Riders: `9110000001`, `9110000002`
- Consumers: `9000000001` through `9000000020`

The seeded product catalog contains six products. Settings default to a 20:00 subscription cutoff, 07:00 rider lockout and `Asia/Kolkata` timezone. Set `JWT_SECRET` to a private random string of at least 32 characters before starting the API.

Set `ORDER_GENERATION_SECRET` to a separate private random string of at least 32 characters. The external scheduler calls `POST /api/v1/internal/order-generation` with that value in `x-order-generation-secret`. Keep this backend secret out of mobile code. New scheduler runs are accepted after the current business cutoff; before then, only an existing run can be resumed. Admins can inspect generation runs, retry failed runs, backfill the latest missing delivery date before its configured rider lockout, list orders by delivery date and cancel scheduled orders through the Admin API. Backfill uses `POST /api/v1/admin/order-generation/backfill` with `{ "deliveryDate": "YYYY-MM-DD" }`.

Wallet recharge uses Razorpay Test Mode only. Configure a test key ID beginning with `rzp_test_`, its API secret, and a separate webhook secret using `apps/backend/.env.example` as a template. Keep all three values backend-only. The configured recharge amount limits are integer paise (defaults: ₹1 minimum and ₹10,000 maximum). Consumers create a recharge through `POST /api/v1/wallet/recharges`, verify a checkout signal through `POST /api/v1/wallet/recharges/:rechargeId/verify`, and can read recharge history/details under `/api/v1/wallet/recharges`. The callback does not establish payment success: the backend fetches the provider payment and credits only a captured payment. Configure Razorpay to send signed webhooks to `POST /api/v1/payments/razorpay/webhook`. Admins inspect and resolve provider reconciliation cases under `/api/v1/admin/recharges/reconciliation`; reconciliation requires a reason and evidence and does not manually capture payments or credit wallets. Razorpay order-creation timeouts remain pending for Admin lookup by the deterministic receipt; do not retry by creating another provider order.

The external scheduler should also call `POST /api/v1/internal/delivery-lockout` with the same backend-held secret at or after the configured rider lockout. The endpoint marks all due open orders Not Delivered and is safe to retry. Admins assign consumers to active riders through `PATCH /api/v1/admin/users/:userId/rider` with `{ "riderId": "<rider-id>" }` (or `null` to clear it); order generation snapshots that mapping onto new orders. Riders use `GET /api/v1/deliveries/today` and submit actions to `POST /api/v1/deliveries/:orderId/actions`. Delivered actions require device timestamp and GPS proof. Late offline actions are held for Admin review at `GET /api/v1/admin/delivery-reviews`; decisions use `POST /api/v1/admin/deliveries/:orderId/review` with an audit reason.

MongoDB must run as a replica set for transactional wallet and order operations. For local single-node development, initialize a replica set named `rs0` and use the replica-set URI shown in `.env.example`.

Admin changes to the subscription cutoff, rider lockout or business timezone are scheduled for the next cutoff under the currently active settings. The settings response includes any pending revision and its activation time. Revision activation follows that timestamp even if the order-generation scheduler misses the cutoff.
