import type { APIRoute } from 'astro';
import { readClientToken } from '../../../lib/clientToken';
import { searchNotes } from '../../../lib/db';

export const GET: APIRoute = async ({ url, cookies }) => {
  const clientToken = readClientToken(cookies);
  const query = (url.searchParams.get('q') ?? '').trim();
  const semRaw = url.searchParams.get('semester');

  let semesterFilter: number | null = null;
  if (semRaw && semRaw !== 'all') {
    const parsed = Number(semRaw);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 8) {
      semesterFilter = parsed;
    }
  }

  const notes = await searchNotes(query, semesterFilter, clientToken, 30);
  return Response.json({
    query,
    semester: semesterFilter,
    count: notes.length,
    notes,
  });
};
