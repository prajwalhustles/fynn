import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { getSupabase } from './supabase';

const STORAGE_BUCKET = 'fynn-pdfs';
export const MAX_PDF_BYTES = 20 * 1024 * 1024;

function normalizeStoragePath(storagePath: string): string | null {
  const normalized = storagePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = normalized.split('/');
  if (
    !normalized ||
    segments.some((segment) => !segment || segment === '.' || segment === '..')
  ) {
    return null;
  }
  return segments.join('/');
}

function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

function sanitizeFilename(rawName: string): string {
  const base = path.basename(rawName, path.extname(rawName));
  const cleaned = base
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `${cleaned || 'notes'}.pdf`;
}

export async function savePdfFile(
  semester: number,
  subjectCode: string,
  file: File
): Promise<{
  storagePath: string;
  fileName: string;
  fileSizeBytes: number;
}> {
  if (file.size <= 0) {
    throw new Error('The uploaded PDF file is empty.');
  }
  if (file.size > MAX_PDF_BYTES) {
    throw new Error('PDF exceeds the 20 MB maximum file size.');
  }

  const ext = path.extname(file.name).toLowerCase();
  if (ext !== '.pdf' && file.type !== 'application/pdf') {
    throw new Error('Only PDF files (.pdf) are allowed.');
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!hasPdfMagicHeader(bytes)) {
    throw new Error('Invalid file signature. Please upload a valid PDF document.');
  }

  const safeSubject = subjectCode.replace(/[^A-Za-z0-9_-]/g, '') || 'GENERAL';
  const safeName = sanitizeFilename(file.name);
  const storagePath = path.posix.join(
    `sem-${semester}`,
    safeSubject,
    `${randomUUID().slice(0, 8)}-${safeName}`
  );
  const { error } = await getSupabase()
    .storage.from(STORAGE_BUCKET)
    .upload(storagePath, bytes, {
      contentType: 'application/pdf',
      upsert: false,
    });
  if (error) {
    throw new Error(`Supabase upload PDF failed: ${error.message}`);
  }

  return {
    storagePath,
    fileName: file.name || safeName,
    fileSizeBytes: bytes.byteLength,
  };
}

export async function readPdfFile(
  storagePath: string
): Promise<Buffer | null> {
  const normalized = normalizeStoragePath(storagePath);
  if (!normalized) return null;

  const { data, error } = await getSupabase()
    .storage.from(STORAGE_BUCKET)
    .download(normalized);
  if (error) {
    if (error.statusCode === '404') return null;
    throw new Error(`Supabase read PDF failed: ${error.message}`);
  }
  return Buffer.from(await data.arrayBuffer());
}

export async function deletePdfFile(storagePath: string): Promise<void> {
  const normalized = normalizeStoragePath(storagePath);
  if (!normalized) return;

  const { error } = await getSupabase()
    .storage.from(STORAGE_BUCKET)
    .remove([normalized]);
  if (error && error.statusCode !== '404') {
    throw new Error(`Supabase delete PDF failed: ${error.message}`);
  }
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}
