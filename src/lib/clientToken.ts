import { randomUUID } from 'node:crypto';
import type { AstroCookies } from 'astro';

const CLIENT_COOKIE_NAME = 'fynn_client_id';
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/**
 * Reads an existing anonymous client token from cookies without mutating headers.
 */
export function readClientToken(cookies: AstroCookies): string | null {
  const value = cookies.get(CLIENT_COOKIE_NAME)?.value?.trim();
  return value && value.length >= 16 ? value : null;
}

/**
 * Returns the existing anonymous client token or issues a new HttpOnly cookie.
 */
export function getOrCreateClientToken(cookies: AstroCookies): string {
  const existing = readClientToken(cookies);
  if (existing) {
    return existing;
  }

  const token = randomUUID();
  cookies.set(CLIENT_COOKIE_NAME, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: ONE_YEAR_SECONDS,
  });
  return token;
}
