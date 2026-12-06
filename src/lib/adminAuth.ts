import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AstroCookies } from 'astro';

const ADMIN_COOKIE_NAME = 'fynn_admin_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

function readEnv(key: string): string {
  const fromProcess = process.env[key];
  if (typeof fromProcess === 'string' && fromProcess.length > 0) {
    return fromProcess;
  }
  const metaEnv = import.meta.env as Record<string, string | undefined>;
  const fromMeta = metaEnv[key];
  return typeof fromMeta === 'string' ? fromMeta : '';
}

export function isAdminConfigured(): boolean {
  return readEnv('ADMIN_PASSWORD').length > 0;
}

function getSigningSecret(): string {
  return readEnv('ADMIN_SESSION_SECRET') || readEnv('ADMIN_PASSWORD');
}

function signPayload(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function verifyAdminPassword(candidate: string): boolean {
  const configured = readEnv('ADMIN_PASSWORD');
  if (!configured || !candidate) return false;
  return safeEqualString(candidate, configured);
}

export function createAdminSession(cookies: AstroCookies): boolean {
  const secret = getSigningSecret();
  if (!secret) return false;

  const expiresAt = Date.now() + SESSION_TTL_MS;
  const payload = `admin:${expiresAt}`;
  const sig = signPayload(payload, secret);
  const token = `${payload}.${sig}`;

  cookies.set(ADMIN_COOKIE_NAME, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
  return true;
}

export function clearAdminSession(cookies: AstroCookies): void {
  cookies.delete(ADMIN_COOKIE_NAME, { path: '/' });
}

export function isAdminAuthenticated(cookies: AstroCookies): boolean {
  const secret = getSigningSecret();
  if (!secret) return false;

  const raw = cookies.get(ADMIN_COOKIE_NAME)?.value;
  if (!raw) return false;

  const dotIdx = raw.lastIndexOf('.');
  if (dotIdx <= 0) return false;

  const payload = raw.slice(0, dotIdx);
  const sig = raw.slice(dotIdx + 1);
  if (!payload.startsWith('admin:')) return false;

  const expiresAt = Number(payload.slice('admin:'.length));
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) {
    return false;
  }

  const expectedSig = signPayload(payload, secret);
  return safeEqualString(sig, expectedSig);
}
