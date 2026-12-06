import type { APIRoute } from 'astro';
import { getOrCreateClientToken } from '../../../../lib/clientToken';
import { toggleNoteLike } from '../../../../lib/db';

export const POST: APIRoute = async ({ params, cookies }) => {
  const noteId = params.id?.trim();
  if (!noteId) {
    return Response.json({ error: 'Missing note id.' }, { status: 400 });
  }

  const clientToken = getOrCreateClientToken(cookies);
  const result = await toggleNoteLike(noteId, clientToken);
  if (!result) {
    return Response.json({ error: 'Note not found.' }, { status: 404 });
  }

  return Response.json({
    noteId,
    liked: result.liked,
    likesCount: result.likesCount,
  });
};
