# Backend demo accounts

Run the idempotent seed with `npm run seed -w @worli-dairy/backend`.

All demo accounts use the fixed assignment OTP `123456`:

- Admin: `9220000001`
- Riders: `9110000001`, `9110000002`
- Consumers: `9000000001` through `9000000020`

The seeded product catalog contains six products. Settings default to a 20:00 subscription cutoff, 07:00 rider lockout and `Asia/Kolkata` timezone. Set `JWT_SECRET` to a private random string of at least 32 characters before starting the API.
