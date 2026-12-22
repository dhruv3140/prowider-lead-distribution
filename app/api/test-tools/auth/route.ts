import { NextResponse } from 'next/server';
import { TEST_TOOLS_COOKIE, tokenMatches } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST /api/test-tools/auth  { token } -> sets an httpOnly cookie for /test-tools */
export async function POST(request: Request) {
  let body: { token?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body must be JSON.' }, { status: 400 });
  }
  if (!tokenMatches(body.token)) {
    return NextResponse.json({ error: 'Invalid test-tools token.' }, { status: 401 });
  }
  const response = NextResponse.json({ status: 'ok' });
  response.cookies.set(TEST_TOOLS_COOKIE, String(body.token), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 8,
    secure: process.env.NODE_ENV === 'production',
  });
  return response;
}

/** DELETE /api/test-tools/auth -> clears the cookie */
export async function DELETE() {
  const response = NextResponse.json({ status: 'signed_out' });
  response.cookies.set(TEST_TOOLS_COOKIE, '', { path: '/', maxAge: 0 });
  return response;
}
