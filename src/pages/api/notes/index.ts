import type { APIRoute } from 'astro';
import { resolveSubjectForUpload } from '../../../data/syllabus';
import { isAdminAuthenticated } from '../../../lib/adminAuth';
import { readClientToken } from '../../../lib/clientToken';
import {
  createNote,
  getUploadMode,
  listNotesBySemester,
  listNotesBySubject,
  listRecentNotes,
} from '../../../lib/db';
import { savePdfFile } from '../../../lib/storage';

export const GET: APIRoute = async ({ url, cookies }) => {
  const clientToken = readClientToken(cookies);
  const semParam = url.searchParams.get('semester');
  const subjectParam = url.searchParams.get('subject');

  if (semParam) {
    const semester = Number(semParam);
    if (!Number.isInteger(semester) || semester < 1 || semester > 8) {
      return Response.json({ error: 'Invalid semester number.' }, { status: 400 });
    }
    const notes = subjectParam
      ? await listNotesBySubject(semester, subjectParam, clientToken)
      : await listNotesBySemester(semester, clientToken);
    return Response.json({ notes });
  }

  if (subjectParam) {
    return Response.json({
      notes: await listNotesBySubject(null, subjectParam, clientToken),
    });
  }

  return Response.json({ notes: await listRecentNotes(24, clientToken) });
};

export const POST: APIRoute = async ({ request, cookies }) => {
  try {
    const isAdmin = isAdminAuthenticated(cookies);
    const uploadMode = await getUploadMode();

    if (uploadMode === 'admin_only' && !isAdmin) {
      return Response.json(
        {
          error:
            'Uploads are currently restricted to admins only. Sign in at /admin to upload PDFs.',
        },
        { status: 403 }
      );
    }

    const formData = await request.formData();

    const rawSemester = formData.get('semester');
    const semester = Number(rawSemester);
    if (!Number.isInteger(semester) || semester < 1 || semester > 8) {
      return Response.json(
        { error: 'Please select a valid semester (1–8).' },
        { status: 400 }
      );
    }

    const rawSubject = formData.get('subjectCode');
    const resolvedSubject = resolveSubjectForUpload(
      semester,
      typeof rawSubject === 'string' ? rawSubject : null
    );
    if (!resolvedSubject) {
      return Response.json(
        { error: 'Selected subject is not valid for this semester.' },
        { status: 400 }
      );
    }

    const rawTitle = formData.get('title');
    const title = typeof rawTitle === 'string' ? rawTitle.trim() : '';
    if (title.length < 2 || title.length > 140) {
      return Response.json(
        { error: 'PDF title must be between 2 and 140 characters.' },
        { status: 400 }
      );
    }

    const rawDescription = formData.get('description');
    const description =
      typeof rawDescription === 'string' ? rawDescription.trim().slice(0, 500) : '';

    const fileEntry = formData.get('file');
    if (!(fileEntry instanceof File)) {
      return Response.json(
        { error: 'Please attach a PDF file to upload.' },
        { status: 400 }
      );
    }

    const stored = await savePdfFile(semester, resolvedSubject.code, fileEntry);
    const status = isAdmin || uploadMode === 'open' ? 'approved' : 'pending';
    const note = await createNote({
      semester,
      subjectCode: resolvedSubject.code,
      subjectName: resolvedSubject.name,
      title,
      description,
      fileName: stored.fileName,
      storagePath: stored.storagePath,
      fileSizeBytes: stored.fileSizeBytes,
      status,
    });

    return Response.json(
      {
        note,
        pendingReview: status === 'pending',
      },
      { status: 201 }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Failed to upload PDF.';
    return Response.json({ error: message }, { status: 400 });
  }
};
