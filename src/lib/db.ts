import { randomUUID } from 'node:crypto';
import { getSupabase } from './supabase';

export type NoteStatus = 'pending' | 'approved';
export type UploadMode = 'open' | 'moderated' | 'admin_only';

export interface NoteRecord {
  id: string;
  semester: number;
  subject_code: string;
  subject_name: string;
  title: string;
  description: string;
  file_name: string;
  storage_path: string;
  file_size_bytes: number;
  likes_count: number;
  status: NoteStatus;
  created_at: string;
  liked_by_me: boolean;
}

export interface CreateNoteInput {
  semester: number;
  subjectCode: string;
  subjectName: string;
  title: string;
  description: string;
  fileName: string;
  storagePath: string;
  fileSizeBytes: number;
  status: NoteStatus;
}

type NoteRow = Omit<NoteRecord, 'liked_by_me'>;

function requireData<T>(
  data: T | null,
  error: { message: string } | null,
  operation: string
): T {
  if (error) {
    throw new Error(`Supabase ${operation} failed: ${error.message}`);
  }
  if (data === null) {
    throw new Error(`Supabase ${operation} returned no data.`);
  }
  return data;
}

function mapNote(row: NoteRow, likedByMe = false): NoteRecord {
  return {
    ...row,
    status: row.status === 'pending' ? 'pending' : 'approved',
    liked_by_me: likedByMe,
  };
}

async function addLikeState(
  rows: NoteRow[],
  clientToken: string | null
): Promise<NoteRecord[]> {
  if (rows.length === 0) return [];
  if (!clientToken) return rows.map((row) => mapNote(row));

  const { data, error } = await getSupabase()
    .from('note_likes')
    .select('note_id')
    .eq('client_token', clientToken)
    .in(
      'note_id',
      rows.map((row) => row.id)
    );
  const likes = requireData(data, error, 'load note likes');
  const likedIds = new Set(likes.map((like) => like.note_id as string));
  return rows.map((row) => mapNote(row, likedIds.has(row.id)));
}

export async function getUploadMode(): Promise<UploadMode> {
  const { data, error } = await getSupabase()
    .from('app_settings')
    .select('value')
    .eq('key', 'upload_mode')
    .maybeSingle();
  if (error) {
    throw new Error(`Supabase load upload mode failed: ${error.message}`);
  }

  if (data?.value === 'admin_only') return 'admin_only';
  if (data?.value === 'moderated') return 'moderated';
  return 'open';
}

export async function setUploadMode(mode: UploadMode): Promise<UploadMode> {
  const { error } = await getSupabase()
    .from('app_settings')
    .upsert({ key: 'upload_mode', value: mode }, { onConflict: 'key' });
  if (error) {
    throw new Error(`Supabase save upload mode failed: ${error.message}`);
  }
  return mode;
}

export async function createNote(input: CreateNoteInput): Promise<NoteRecord> {
  const id = randomUUID();
  const { data, error } = await getSupabase()
    .from('notes')
    .insert({
      id,
      semester: input.semester,
      subject_code: input.subjectCode,
      subject_name: input.subjectName,
      title: input.title,
      description: input.description,
      file_name: input.fileName,
      storage_path: input.storagePath,
      file_size_bytes: input.fileSizeBytes,
      status: input.status,
    })
    .select('*')
    .single();

  return mapNote(requireData(data, error, 'create note'));
}

export async function getNoteById(
  id: string,
  clientToken: string | null
): Promise<NoteRecord | null> {
  const { data, error } = await getSupabase()
    .from('notes')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) {
    throw new Error(`Supabase load note failed: ${error.message}`);
  }
  if (!data) return null;

  const [note] = await addLikeState([data as NoteRow], clientToken);
  return note;
}

export async function listNotesBySemester(
  semester: number,
  clientToken: string | null
): Promise<NoteRecord[]> {
  const { data, error } = await getSupabase()
    .from('notes')
    .select('*')
    .eq('status', 'approved')
    .eq('semester', semester)
    .order('likes_count', { ascending: false })
    .order('created_at', { ascending: false });
  return addLikeState(
    requireData(data, error, 'list semester notes') as NoteRow[],
    clientToken
  );
}

export async function listNotesBySubject(
  semester: number | null,
  subjectCode: string,
  clientToken: string | null
): Promise<NoteRecord[]> {
  let query = getSupabase()
    .from('notes')
    .select('*')
    .eq('status', 'approved')
    .ilike(
      'subject_code',
      subjectCode.trim().replace(/[\\%_]/g, '\\$&')
    )
    .order('likes_count', { ascending: false })
    .order('created_at', { ascending: false });

  if (semester !== null) {
    query = query.eq('semester', semester);
  }

  const { data, error } = await query;
  return addLikeState(
    requireData(data, error, 'list subject notes') as NoteRow[],
    clientToken
  );
}

export async function listRecentNotes(
  limit: number,
  clientToken: string | null
): Promise<NoteRecord[]> {
  const { data, error } = await getSupabase()
    .from('notes')
    .select('*')
    .eq('status', 'approved')
    .order('created_at', { ascending: false })
    .limit(limit);
  return addLikeState(
    requireData(data, error, 'list recent notes') as NoteRow[],
    clientToken
  );
}

export async function searchNotes(
  query: string,
  semesterFilter: number | null,
  clientToken: string | null,
  limit = 40
): Promise<NoteRecord[]> {
  const { data, error } = await getSupabase().rpc('search_notes', {
    p_query: query,
    p_semester_filter: semesterFilter,
    p_client_token: clientToken,
    p_limit: limit,
  });
  return requireData(data, error, 'search notes') as NoteRecord[];
}

export async function getSemesterNoteCounts(): Promise<Record<number, number>> {
  const { data, error } = await getSupabase().rpc('semester_note_counts');
  const rows = requireData(data, error, 'load semester note counts') as Array<{
    semester: number;
    total: number;
  }>;
  const counts: Record<number, number> = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
    6: 0,
    7: 0,
    8: 0,
  };
  for (const row of rows) {
    counts[row.semester] = Number(row.total) || 0;
  }
  return counts;
}

export async function getSubjectCountsForSemester(
  semester: number
): Promise<Record<string, number>> {
  const { data, error } = await getSupabase().rpc('subject_note_counts', {
    p_semester: semester,
  });
  const rows = requireData(data, error, 'load subject note counts') as Array<{
    code: string;
    total: number;
  }>;
  const counts: Record<string, number> = {};
  for (const row of rows) {
    counts[row.code] = Number(row.total) || 0;
  }
  return counts;
}

export async function getTotalNotesCount(): Promise<number> {
  const { count, error } = await getSupabase()
    .from('notes')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'approved');
  if (error) {
    throw new Error(`Supabase count notes failed: ${error.message}`);
  }
  return count ?? 0;
}

export async function listNotesForAdmin(
  statusFilter?: NoteStatus
): Promise<NoteRecord[]> {
  let query = getSupabase().from('notes').select('*');
  if (statusFilter) {
    query = query
      .eq('status', statusFilter)
      .order('created_at', { ascending: false });
  } else {
    query = query
      .order('status', { ascending: false })
      .order('created_at', { ascending: false });
  }

  const { data, error } = await query;
  const rows = requireData(data, error, 'list admin notes') as NoteRow[];
  return rows.map((row) => mapNote(row));
}

export async function updateNoteAdmin(
  id: string,
  updates: {
    status?: NoteStatus;
    title?: string;
    description?: string;
    semester?: number;
    subjectCode?: string;
    subjectName?: string;
  }
): Promise<NoteRecord | null> {
  const current = await getNoteById(id, null);
  if (!current) return null;

  const changes: Record<string, string | number> = {};
  if (updates.status !== undefined) changes.status = updates.status;
  if (updates.title !== undefined) changes.title = updates.title;
  if (updates.description !== undefined) {
    changes.description = updates.description;
  }
  if (updates.semester !== undefined) changes.semester = updates.semester;
  if (updates.subjectCode !== undefined) {
    changes.subject_code = updates.subjectCode;
  }
  if (updates.subjectName !== undefined) {
    changes.subject_name = updates.subjectName;
  }
  if (Object.keys(changes).length === 0) return current;

  const { data, error } = await getSupabase()
    .from('notes')
    .update(changes)
    .eq('id', id)
    .select('*')
    .maybeSingle();
  if (error) {
    throw new Error(`Supabase update note failed: ${error.message}`);
  }
  return data ? mapNote(data as NoteRow) : null;
}

export async function deleteNoteById(
  id: string
): Promise<NoteRecord | null> {
  const { data, error } = await getSupabase()
    .from('notes')
    .delete()
    .eq('id', id)
    .select('*')
    .maybeSingle();
  if (error) {
    throw new Error(`Supabase delete note failed: ${error.message}`);
  }
  return data ? mapNote(data as NoteRow) : null;
}

export async function toggleNoteLike(
  noteId: string,
  clientToken: string
): Promise<{ liked: boolean; likesCount: number } | null> {
  const { data, error } = await getSupabase().rpc('toggle_note_like', {
    p_note_id: noteId,
    p_client_token: clientToken,
  });
  const rows = requireData(data, error, 'toggle note like') as Array<{
    liked: boolean;
    likes_count: number;
  }>;
  if (rows.length === 0) return null;
  return {
    liked: rows[0].liked,
    likesCount: Number(rows[0].likes_count),
  };
}
