/**
 * Restore a session from secure storage. Invalid credentials and validation
 * failures clear the stored token; callers never receive a stale session.
 */
export async function restoreStoredSession(readToken, getCurrentUser, isSupportedRole, clearToken) {
  try {
    const accessToken = await readToken();
    if (!accessToken) return null;

    const user = await getCurrentUser(accessToken);
    if (!isSupportedRole(user.role)) throw new Error('Unsupported account role.');
    return { accessToken, user };
  } catch {
    try {
      await clearToken();
    } catch {
      // Keep the app signed out even when secure storage cannot be cleared.
    }
    return null;
  }
}
