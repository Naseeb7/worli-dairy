import assert from 'node:assert/strict';
import test from 'node:test';
import { getRoleRouteRedirect, hasExpectedRole } from './role-access.ts';

const roles = ['consumer', 'rider', 'admin'];

test('role sign-in accepts only an account with the expected role', () => {
  for (const expectedRole of roles) {
    for (const actualRole of roles) {
      assert.equal(hasExpectedRole(actualRole, expectedRole), actualRole === expectedRole);
    }
  }
});

test('unauthenticated workspace access redirects to that role sign-in', () => {
  assert.equal(getRoleRouteRedirect('consumer', false, null, false), '/consumer/sign-in');
  assert.equal(getRoleRouteRedirect('rider', false, null, false), '/rider/sign-in');
  assert.equal(getRoleRouteRedirect('admin', false, null, false), '/admin/sign-in');
});

test('unauthenticated users can remain on role-specific sign-in routes', () => {
  for (const role of roles) {
    assert.equal(getRoleRouteRedirect(role, false, null, true), null);
  }
});

test('authenticated role mismatch redirects to the signed-in role workspace', () => {
  for (const requiredRole of roles) {
    for (const userRole of roles) {
      const expected = requiredRole === userRole ? null : `/${userRole}`;
      assert.equal(getRoleRouteRedirect(requiredRole, true, userRole, false), expected);
    }
  }
});

test('an authenticated user visiting a sign-in route is sent to their workspace', () => {
  assert.equal(getRoleRouteRedirect('consumer', true, 'consumer', true), '/consumer');
  assert.equal(getRoleRouteRedirect('rider', true, 'rider', true), '/rider');
  assert.equal(getRoleRouteRedirect('admin', true, 'admin', true), '/admin');
});
