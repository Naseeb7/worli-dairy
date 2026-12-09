import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { normalizePhoneInput } from './auth/phone-input.mjs';

test('sign-in phone input keeps only the first ten digits, including formatted paste', () => {
  assert.equal(normalizePhoneInput('9876543210'), '9876543210');
  assert.equal(normalizePhoneInput('+91 98765-43210'), '9876543210');
  assert.equal(normalizePhoneInput('98 76x543210 11'), '9876543210');
  assert.equal(normalizePhoneInput('98 76'), '9876');
});

test('sign-in passes only a complete normalized phone number and keeps incomplete feedback', async () => {
  const screen = await readFile(new URL('./auth/otp-sign-in-screen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /normalizePhoneInput\(value\)/);
  assert.match(screen, /phone\.length !== 10/);
  assert.match(screen, /Enter a valid 10-digit phone number\./);
  assert.match(screen, /requestOtp\(phone\)/);
  assert.match(screen, /signIn\(phone, otp\.trim\(\)\)/);
});

test('notification popup is globally available, compact, supports all states and auto-dismisses', async () => {
  const popup = await readFile(new URL('../components/ui/notification-popup.tsx', import.meta.url), 'utf8');
  const statePanel = await readFile(new URL('../components/ui/state-panel.tsx', import.meta.url), 'utf8');
  const root = await readFile(new URL('../app/_layout.tsx', import.meta.url), 'utf8');
  assert.match(root, /<NotificationProvider>/);
  assert.match(popup, /'success' \| 'error' \| 'warning' \| 'info'/);
  assert.match(popup, /next\.kind === 'error' \? 6000 : 4000/);
  assert.match(popup, /setTimeout\(\(\) => setNotification\(null\)/);
  assert.match(popup, /pointerEvents="box-none"/);
  assert.match(popup, /useNotification must be used inside NotificationProvider/);
  assert.match(popup, /export function NotificationViewport\(\)/);
  assert.match(statePanel, /if \(kind === 'success'\) showNotification\(\{ kind: 'success', title, message \}\)/);
  assert.match(statePanel, /if \(kind === 'error'\) showNotification\(\{ kind: 'error', title, message \}\)/);
  assert.match(statePanel, /if \(kind === 'success' \|\| kind === 'error'\) return null/);
});

test('transient Consumer success and status feedback uses the shared popup', async () => {
  const signIn = await readFile(new URL('./auth/otp-sign-in-screen.tsx', import.meta.url), 'utf8');
  const addOn = await readFile(new URL('../app/consumer/add-on.tsx', import.meta.url), 'utf8');
  const instructions = await readFile(new URL('../app/consumer/delivery-instructions.tsx', import.meta.url), 'utf8');
  const subscription = await readFile(new URL('../app/consumer/subscription/[id].tsx', import.meta.url), 'utf8');
  const wallet = await readFile(new URL('../app/consumer/(tabs)/wallet.tsx', import.meta.url), 'utf8');
  for (const screen of [signIn, addOn, instructions, subscription, wallet]) assert.match(screen, /useNotification\(\)/);
  assert.match(addOn, /Add-on request accepted by the backend\./);
  assert.match(instructions, /Delivery instructions cleared\./);
  assert.match(subscription, /Subscription updated/);
  assert.match(wallet, /Wallet credit will appear only after the backend confirms settlement\./);
  assert.match(wallet, /The payment needs backend review/);
});

test('Consumer Home loads on entry without focus polling and keeps pull-to-refresh', async () => {
  const home = await readFile(new URL('../app/consumer/(tabs)/index.tsx', import.meta.url), 'utf8');
  const appScreen = await readFile(new URL('../components/ui/app-screen.tsx', import.meta.url), 'utf8');
  assert.match(home, /useEffect\(\(\) => \{ void load\(\); \}, \[load\]\)/);
  assert.doesNotMatch(home, /useFocusEffect|setInterval|setTimeout/);
  assert.match(home, /RefreshControl refreshing=\{refreshing\} onRefresh=\{\(\) => void load\(true\)\}/);
  assert.match(home, /<AppScreen refreshControl=\{refreshControl\}>/);
  assert.match(appScreen, /refreshControl\?: ReactElement/);
  assert.match(appScreen, /refreshControl=\{refreshControl\}/);
});
