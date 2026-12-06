import type { APIRoute } from 'astro';
import { isAdminAuthenticated } from '../../../lib/adminAuth';
import { setUploadMode, type UploadMode } from '../../../lib/db';

export const POST: APIRoute = async ({ request, cookies }) => {
  if (!isAdminAuthenticated(cookies)) {
    return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  let mode: UploadMode | null = null;
  try {
    const body = await request.json();
    if (
      body?.uploadMode === 'open' ||
      body?.uploadMode === 'moderated' ||
      body?.uploadMode === 'admin_only'
    ) {
      mode = body.uploadMode;
    }
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  if (!mode) {
    return Response.json(
      { error: 'uploadMode must be "open", "moderated", or "admin_only".' },
      { status: 400 }
    );
  }

  const saved = await setUploadMode(mode);
  return Response.json({ uploadMode: saved });
};
