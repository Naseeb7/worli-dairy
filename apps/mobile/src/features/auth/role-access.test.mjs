import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { getRoleRouteRedirect, getWorkspacePath, isSupportedUserRole } from './role-access.ts';
import { restoreStoredSession } from './session-persistence.mjs';

const roles = ['consumer', 'rider', 'admin'];

test('unauthenticated workspace access redirects to the global sign-in route', () => {
  for (const role of roles) assert.equal(getRoleRouteRedirect(role, false, null), '/sign-in');
});

for (const role of roles) {
  test(`successful ${role} authentication routes to the ${role} workspace`, () => {
    assert.equal(getWorkspacePath(role), `/${role}`);
  });
}

test('authenticated users entering another role workspace are redirected to their own', () => {
  for (const requiredRole of roles) {
    for (const userRole of roles) {
      const expected = requiredRole === userRole ? null : `/${userRole}`;
      assert.equal(getRoleRouteRedirect(requiredRole, true, userRole), expected);
    }
  }
});

test('unsupported or missing roles are rejected and never produce a workspace redirect', () => {
  for (const role of [undefined, null, '', 'superuser']) {
    assert.equal(isSupportedUserRole(role), false);
    assert.equal(getWorkspacePath(role), null);
    assert.equal(getRoleRouteRedirect('consumer', true, role), '/sign-in');
  }
});

test('authentication uses the verified token to fetch and validate the backend user role', async () => {
  const session = await readFile(new URL('./session-context.tsx', import.meta.url), 'utf8');
  const signIn = await readFile(new URL('../../app/sign-in.tsx', import.meta.url), 'utf8');
  const otpScreen = await readFile(new URL('./otp-sign-in-screen.tsx', import.meta.url), 'utf8');
  assert.match(session, /verifyOtp\(phone, otp\)/);
  assert.match(session, /getCurrentUser\(token\)/);
  assert.match(session, /isSupportedUserRole\(currentUser\.role\)/);
  assert.match(session, /return currentUser\.role/);
  assert.match(otpScreen, /await signIn\(phone\.trim\(\), otp\.trim\(\)\)/);
  assert.match(signIn, /getWorkspacePath\(user\?\.role\)/);
  assert.match(signIn, /router\.replace\(workspacePath\)/);
  assert.doesNotMatch(otpScreen, /expectedRole|roleLabels/);
  assert.match(signIn, /OtpSignInScreen/);
});

test('workspace guards use only the global sign-in route and layouts contain no sign-in tabs', async () => {
  const guard = await readFile(new URL('../../components/auth/role-route-guard.tsx', import.meta.url), 'utf8');
  assert.match(guard, /getRoleRouteRedirect\(role, Boolean\(accessToken\), user\?\.role\)/);
  assert.doesNotMatch(guard, /useSegments|sign-in/);
  for (const role of roles) {
    const layout = await readFile(new URL(`../../app/${role}/_layout.tsx`, import.meta.url), 'utf8');
    assert.doesNotMatch(layout, /Tabs\.Screen name="sign-in"/);
  }
  assert.equal(getRoleRouteRedirect('rider', false, null), '/sign-in');
});

test('sign-out clears session and replaces the route with the welcome screen', async () => {
  const session = await readFile(new URL('./session-context.tsx', import.meta.url), 'utf8');
  const account = await readFile(new URL('../../app/consumer/(tabs)/account.tsx', import.meta.url), 'utf8');
  const sharedAccount = await readFile(new URL('./role-account-screen.tsx', import.meta.url), 'utf8');
  assert.match(session, /signOut\(\)\s*\{\s*setAccessToken\(null\);\s*setUser\(null\);/);
  assert.match(account, /signOut\(\);\s*router\.replace\('\/'\)/);
  assert.match(sharedAccount, /signOut\(\);\s*router\.replace\('\/'\)/);
});

test('welcome screen offers one global sign-in action and Consumer Home has no sign-in fallback', async () => {
  const welcome = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8');
  const consumerHome = await readFile(new URL('../../app/consumer/(tabs)/index.tsx', import.meta.url), 'utf8');
  assert.match(welcome, /href="\/sign-in" replace/);
  assert.match(welcome, /title="Sign in"/);
  assert.doesNotMatch(welcome, /Choose your workspace|USER_ROLES/);
  assert.doesNotMatch(consumerHome, /ConsumerSignInScreen|sign-in/);
});

test('session restoration validates the stored token and returns only the current backend user', async () => {
  const events = [];
  const restored = await restoreStoredSession(
    async () => { events.push('read'); return 'secure-token'; },
    async (token) => { events.push(`validate:${token}`); return { id: 'user-1', role: 'rider' }; },
    isSupportedUserRole,
    async () => { events.push('clear'); },
  );
  assert.deepEqual(restored, { accessToken: 'secure-token', user: { id: 'user-1', role: 'rider' } });
  assert.deepEqual(events, ['read', 'validate:secure-token']);
});

test('expired or unsupported stored sessions are cleared and returned as signed out', async () => {
  for (const validate of [
    async () => { throw new Error('Unauthorized'); },
    async () => ({ id: 'user-1', role: 'unknown' }),
  ]) {
    let clearCount = 0;
    const restored = await restoreStoredSession(
      async () => 'stale-token', validate, isSupportedUserRole,
      async () => { clearCount += 1; },
    );
    assert.equal(restored, null);
    assert.equal(clearCount, 1);
  }
});

test('sign-out clears the persisted token and restoration loading gates all entry routes', async () => {
  const session = await readFile(new URL('./session-context.tsx', import.meta.url), 'utf8');
  const welcome = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8');
  const signIn = await readFile(new URL('../../app/sign-in.tsx', import.meta.url), 'utf8');
  const guard = await readFile(new URL('../../components/auth/role-route-guard.tsx', import.meta.url), 'utf8');
  const signOut = session.match(/signOut\(\)\s*\{[\s\S]*?\n    },/);
  assert.ok(signOut);
  assert.match(signOut[0], /setAccessToken\(null\)/);
  assert.match(signOut[0], /setUser\(null\)/);
  assert.match(signOut[0], /SecureStore\.deleteItemAsync\(ACCESS_TOKEN_KEY\)/);
  assert.match(session, /setIsRestoring\(false\)/);
  assert.match(welcome, /if \(isRestoring \|\| workspacePath\)/);
  assert.match(signIn, /if \(isRestoring \|\| workspacePath\)/);
  assert.match(guard, /if \(isRestoring\)/);
});

test('failed sign-in clears stored credentials and does not establish a stale session', async () => {
  const session = await readFile(new URL('./session-context.tsx', import.meta.url), 'utf8');
  const signIn = session.match(/async signIn\(phone, otp\) \{[\s\S]*?\n    },/);
  assert.ok(signIn);
  assert.match(signIn[0], /SecureStore\.deleteItemAsync\(ACCESS_TOKEN_KEY\)/);
  assert.match(signIn[0], /catch \(cause\)/);
  assert.match(signIn[0], /setAccessToken\(null\)/);
  assert.match(signIn[0], /setUser\(null\)/);
  assert.match(signIn[0], /throw cause/);
});
