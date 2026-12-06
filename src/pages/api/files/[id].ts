import type { APIRoute } from 'astro';
import { isAdminAuthenticated } from '../../../lib/adminAuth';
import { getNoteById } from '../../../lib/db';
import { readPdfFile } from '../../../lib/storage';

export const GET: APIRoute = async ({ params, url, cookies }) => {
  const noteId = params.id?.trim();
  if (!noteId) {
    return new Response('Missing file id.', { status: 400 });
  }

  const note = await getNoteById(noteId, null);
  if (!note) {
    return new Response('PDF not found.', { status: 404 });
  }

  if (note.status !== 'approved' && !isAdminAuthenticated(cookies)) {
    return new Response('PDF not found.', { status: 404 });
  }

  const buffer = await readPdfFile(note.storage_path);
  if (!buffer) {
    return new Response('PDF file is unavailable on storage.', { status: 404 });
  }

  const download = url.searchParams.get('download') === '1';
  const safeFilename = note.file_name.replace(/["\r\n]/g, '_');
  const disposition = download ? 'attachment' : 'inline';

  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${disposition}; filename="${safeFilename}"`,
      'Content-Length': String(buffer.byteLength),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control':
        note.status === 'approved' ? 'public, max-age=3600' : 'private, no-store',
    },
  });
};
