# Backend demo accounts

Run the idempotent seed with `npm run seed -w @worli-dairy/backend`.

All demo accounts use the fixed assignment OTP `123456`:

- Admin: `9220000001`
- Riders: `9110000001`, `9110000002`
- Consumers: `9000000001` through `9000000020`

The seeded product catalog contains six products. Settings default to a 20:00 subscription cutoff, 07:00 rider lockout and `Asia/Kolkata` timezone. Set `JWT_SECRET` to a private random string of at least 32 characters before starting the API.

Set `ORDER_GENERATION_SECRET` to a separate private random string of at least 32 characters. The external scheduler calls `POST /api/v1/internal/order-generation` with that value in `x-order-generation-secret`. Keep this backend secret out of mobile code. New scheduler runs are accepted after the current business cutoff; before then, only an existing run can be resumed. Admins can inspect generation runs, retry failed runs, backfill the latest missing delivery date before its configured rider lockout, list orders by delivery date and cancel scheduled orders through the Admin API. Backfill uses `POST /api/v1/admin/order-generation/backfill` with `{ "deliveryDate": "YYYY-MM-DD" }`.

MongoDB must run as a replica set for transactional wallet and order operations. For local single-node development, initialize a replica set named `rs0` and use the replica-set URI shown in `.env.example`.

Admin changes to the subscription cutoff, rider lockout or business timezone are scheduled for the next cutoff under the currently active settings. The settings response includes any pending revision and its activation time. Revision activation follows that timestamp even if the order-generation scheduler misses the cutoff.
