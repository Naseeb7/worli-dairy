# Mobile application

React Native application built with Expo and Expo Router. It provides the Consumer, Rider and Admin experiences in one Android app.

## Requirements

- Node.js 22.13 or newer (required by the configured Expo SDK).
- npm.
- Android device or emulator for runtime testing.
- A running Worli Dairy API.

## Configure the API

Create `.env` in this directory:

```env
EXPO_PUBLIC_API_BASE_URL=http://localhost:5000/api/v1
```

Use the appropriate reachable backend URL for your device. For a physical Android device, `localhost` refers to the device itself; use the development machine's LAN address. The hosted API is:

```env
EXPO_PUBLIC_API_BASE_URL=https://worli-dairy-api-xm1j.onrender.com/api/v1
```

Do not put JWT secrets, MongoDB credentials, Razorpay secrets or other backend-only values in the mobile environment.

## Install and run

From the repository root:

```bash
npm install
npm run dev --workspace @worli-dairy/mobile
```

Use the Expo CLI prompts to open the app on an Android device or emulator. The backend must be running and reachable.

## Android APK

The Android internal-distribution APK is built with EAS using the `preview` profile in `eas.json`. The profile produces an APK:

```bash
eas build --platform android --profile preview
```

The configured Android application ID is `com.worlidairy.app`. The completed APK is supplied as a separate assignment submission artifact.

## Demo sign-in

Use the assignment OTP `123456`:

| Role | Phone | Demo state |
|---|---|---|
| Consumer | `9000000002` | Active subscription, funded wallet and delivery history |
| Consumer | `9000000021` | New account without an active subscription |
| Rider | `9110000001` | Assigned delivery route |
| Admin | `9220000001` | Admin operations |

All accounts and operational data are fictional. Razorpay recharge is Test Mode only.

## Role walkthrough

- **Consumer:** catalogue, subscription frequency and quantity, skip/pause, add-ons, wallet recharge, offers, calendar and delivery instructions.
- **Rider:** assigned route and load, stop details, delivery outcome and proof, offline action queue and synchronization.
- **Admin:** products, customers, subscriptions, wallet operations, offers, routes, demand and delivery operations.

The Admin role is available in this app; there is no separate Admin web URL.

## Delivery and timezone behavior

- All business cutoffs use `Asia/Kolkata`, regardless of device timezone.
- Subscription changes lock at 20:00 IST for the next delivery day.
- The rider delivery window is 04:00–07:00 IST.
- The backend enforces the 07:00 lockout using server time. A device timestamp does not override the server deadline.

## Checks

From the repository root:

```bash
npm run typecheck --workspace @worli-dairy/mobile
npm run build --workspace @worli-dairy/mobile
```

See the [root README](../../README.md) for architecture, assignment decisions and the full demo overview. See the [backend README](../backend/README.md) for API configuration and seed instructions.
