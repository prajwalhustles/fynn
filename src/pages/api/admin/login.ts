import type { APIRoute } from 'astro';
import {
  createAdminSession,
  isAdminConfigured,
  verifyAdminPassword,
} from '../../../lib/adminAuth';

export const POST: APIRoute = async ({ request, cookies }) => {
  if (!isAdminConfigured()) {
    return Response.json(
      { error: 'ADMIN_PASSWORD is not configured on the server.' },
      { status: 503 }
    );
  }

  let password = '';
  try {
    const body = await request.json();
    password = typeof body?.password === 'string' ? body.password : '';
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  if (!verifyAdminPassword(password)) {
    return Response.json({ error: 'Incorrect admin password.' }, { status: 401 });
  }

  createAdminSession(cookies);
  return Response.json({ ok: true });
};
