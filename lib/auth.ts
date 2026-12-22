export const TEST_TOOLS_COOKIE = 'prowider_test_token';

/**
 * The /test-tools page and its API routes are gated by a shared token
 * (TEST_TOOLS_TOKEN). Ordinary visitors cannot activate subscriptions or
 * generate leads through them.
 */
export function testToolsToken(): string | null {
  const token = process.env.TEST_TOOLS_TOKEN;
  return token && token.trim().length > 0 ? token.trim() : null;
}

export function tokenMatches(candidate: string | null | undefined): boolean {
  const expected = testToolsToken();
  if (!expected || !candidate) return false;
  if (candidate.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= candidate.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

/** True when the request carries a valid test-tools token (cookie or header). */
export function isTestToolsAuthorised(request: Request): boolean {
  const header = request.headers.get('x-test-token');
  if (tokenMatches(header)) return true;
  const auth = request.headers.get('authorization');
  if (auth?.toLowerCase().startsWith('bearer ') && tokenMatches(auth.slice(7).trim())) return true;
  return tokenMatches(cookieValue(request, TEST_TOOLS_COOKIE));
}

export function isAdminAuthorised(request: Request): boolean {
  const expected = process.env.ADMIN_TOKEN;
  if (!expected) return isTestToolsAuthorised(request);
  return request.headers.get('x-admin-token') === expected;
}
