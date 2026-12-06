import type { APIRoute } from 'astro';
import { resolveSubjectForUpload } from '../../../../data/syllabus';
import { isAdminAuthenticated } from '../../../../lib/adminAuth';
import {
  deleteNoteById,
  updateNoteAdmin,
  type NoteStatus,
} from '../../../../lib/db';
import { deletePdfFile } from '../../../../lib/storage';

export const PATCH: APIRoute = async ({ params, request, cookies }) => {
  if (!isAdminAuthenticated(cookies)) {
    return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  const id = params.id?.trim();
  if (!id) {
    return Response.json({ error: 'Missing note id.' }, { status: 400 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const updates: {
    status?: NoteStatus;
    title?: string;
    description?: string;
    semester?: number;
    subjectCode?: string;
    subjectName?: string;
  } = {};

  if (body.status !== undefined) {
    if (body.status !== 'pending' && body.status !== 'approved') {
      return Response.json({ error: 'Invalid status.' }, { status: 400 });
    }
    updates.status = body.status;
  }

  if (typeof body.title === 'string') {
    const title = body.title.trim();
    if (title.length < 2 || title.length > 140) {
      return Response.json(
        { error: 'Title must be between 2 and 140 characters.' },
        { status: 400 }
      );
    }
    updates.title = title;
  }

  if (typeof body.description === 'string') {
    updates.description = body.description.trim().slice(0, 500);
  }

  if (body.semester !== undefined) {
    const semester = Number(body.semester);
    if (!Number.isInteger(semester) || semester < 1 || semester > 8) {
      return Response.json({ error: 'Invalid semester.' }, { status: 400 });
    }
    const rawSubject =
      typeof body.subjectCode === 'string' ? body.subjectCode : 'GENERAL';
    const resolved = resolveSubjectForUpload(semester, rawSubject);
    if (!resolved) {
      return Response.json(
        { error: 'Invalid subject for the selected semester.' },
        { status: 400 }
      );
    }
    updates.semester = semester;
    updates.subjectCode = resolved.code;
    updates.subjectName = resolved.name;
  }

  const updated = await updateNoteAdmin(id, updates);
  if (!updated) {
    return Response.json({ error: 'Note not found.' }, { status: 404 });
  }

  return Response.json({ note: updated });
};

export const DELETE: APIRoute = async ({ params, cookies }) => {
  if (!isAdminAuthenticated(cookies)) {
    return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  const id = params.id?.trim();
  if (!id) {
    return Response.json({ error: 'Missing note id.' }, { status: 400 });
  }

  const deleted = await deleteNoteById(id);
  if (!deleted) {
    return Response.json({ error: 'Note not found.' }, { status: 404 });
  }

  await deletePdfFile(deleted.storage_path);
  return Response.json({ deletedId: id });
};
