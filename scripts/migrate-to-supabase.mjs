import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const bucketName = 'fynn-pdfs';
const maxPdfBytes = 20 * 1024 * 1024;
const chunkSize = 100;

function getCredentials() {
  const url = process.env.SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      'Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env before migrating.'
    );
  }
  try {
    if (new URL(url).protocol !== 'https:') throw new Error();
  } catch {
    throw new Error('SUPABASE_URL must be a valid HTTPS project URL.');
  }
  if (key.startsWith('sb_publishable_')) {
    throw new Error(
      'Use a server-side sb_secret key or legacy service_role JWT, not a publishable key.'
    );
  }
  if (!key.startsWith('sb_secret_')) {
    const payload = key.split('.')[1];
    let role;
    try {
      role = JSON.parse(Buffer.from(payload, 'base64url').toString()).role;
    } catch {
      role = undefined;
    }
    if (role !== 'service_role') {
      throw new Error(
        'The Supabase key must be an sb_secret key or legacy service_role JWT.'
      );
    }
  }
  return { url, key };
}

function chunks(items) {
  const result = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    result.push(items.slice(i, i + chunkSize));
  }
  return result;
}

function assertNoError(error, operation) {
  if (error) throw new Error(`Supabase ${operation} failed: ${error.message}`);
}

function sameRow(left, right, fields) {
  return fields.every((field) => left[field] === right[field]);
}

function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function safeStoragePath(rawPath) {
  const normalized = String(rawPath).replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/');
  if (
    !normalized ||
    parts.some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error('A SQLite note has an unsafe storage_path.');
  }
  return parts.join('/');
}

async function findFiles(root, prefix = '') {
  let entries;
  try {
    entries = await readdir(path.join(root, ...prefix.split('/').filter(Boolean)), {
      withFileTypes: true,
    });
  } catch (error) {
    if (error.code === 'ENOENT' && !prefix) return [];
    throw error;
  }

  const result = [];
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) {
      throw new Error(`Refusing to migrate a symbolic link under uploads: ${relative}`);
    }
    if (entry.isDirectory()) {
      result.push(...(await findFiles(root, relative)));
    } else if (entry.isFile()) {
      if (path.extname(entry.name).toLowerCase() !== '.pdf') {
        throw new Error(`Unexpected non-PDF file under uploads: ${relative}`);
      }
      result.push(relative);
    }
  }
  return result;
}

function sqliteRows(db, table) {
  return db.prepare(`select * from "${table}"`).all();
}

async function ensurePrivateBucket(supabase) {
  const { data: buckets, error } = await supabase.storage.listBuckets();
  assertNoError(error, 'list storage buckets');
  const bucket = buckets.find((item) => item.name === bucketName);
  if (!bucket) {
    const { error: createError } = await supabase.storage.createBucket(bucketName, {
      public: false,
      fileSizeLimit: maxPdfBytes,
      allowedMimeTypes: ['application/pdf'],
    });
    assertNoError(createError, 'create private PDF bucket');
    return;
  }
  if (
    bucket.public ||
    bucket.file_size_limit !== maxPdfBytes ||
    !bucket.allowed_mime_types?.includes('application/pdf')
  ) {
    throw new Error(
      `The ${bucketName} bucket must be private, allow PDFs, and have a 20 MB limit; run supabase/schema.sql first.`
    );
  }
}

async function findExistingRow(supabase, table, column, value, keyColumn) {
  const { data, error } = await supabase
    .from(table)
    .select('*')
    .eq(column, value);
  assertNoError(error, `check existing ${table} row`);
  return data.find((row) => row[keyColumn] === value) ?? null;
}

async function migratePdf(supabase, root, storagePath) {
  const localPath = path.resolve(root, ...storagePath.split('/'));
  const relative = path.relative(root, localPath);
  if (
    !relative ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(`Unsafe PDF path: ${storagePath}`);
  }
  const bytes = await readFile(localPath);
  if (bytes.length > maxPdfBytes) {
    throw new Error(
      `PDF exceeds the configured 20 MB bucket limit: ${storagePath}`
    );
  }
  if (
    bytes.length < 5 ||
    bytes[0] !== 0x25 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x44 ||
    bytes[3] !== 0x46 ||
    bytes[4] !== 0x2d
  ) {
    throw new Error(`Invalid PDF signature in local file: ${storagePath}`);
  }

  const object = supabase.storage.from(bucketName);
  const { data: existing, error: downloadError } =
    await object.download(storagePath);
  if (downloadError && downloadError.statusCode !== '404') {
    assertNoError(downloadError, 'check existing PDF');
  }
  if (existing) {
    const remoteHash = hash(Buffer.from(await existing.arrayBuffer()));
    if (remoteHash !== hash(bytes)) {
      throw new Error(
        `A different PDF already exists in Supabase at ${storagePath}; nothing was overwritten.`
      );
    }
    return;
  }

  const { error: uploadError } = await object.upload(storagePath, bytes, {
    contentType: 'application/pdf',
    upsert: false,
  });
  assertNoError(uploadError, 'upload PDF');

  const { data: uploaded, error: verifyError } =
    await object.download(storagePath);
  assertNoError(verifyError, 'verify uploaded PDF');
  if (hash(Buffer.from(await uploaded.arrayBuffer())) !== hash(bytes)) {
    throw new Error(`PDF verification failed for ${storagePath}.`);
  }
}

async function main() {
  const { url, key } = getCredentials();
  const supabase = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const dataDir = process.env.FYNN_DATA_DIR
    ? path.resolve(process.env.FYNN_DATA_DIR)
    : path.resolve(process.cwd(), 'data');
  const dbPath = path.join(dataDir, 'fynn.db');
  const uploadsRoot = path.join(dataDir, 'uploads');
  const db = new DatabaseSync(dbPath, { readOnly: true });

  try {
    const integrityErrors = db.prepare('pragma foreign_key_check').all();
    if (integrityErrors.length) {
      throw new Error('SQLite foreign-key check failed; migration stopped.');
    }

    const notes = sqliteRows(db, 'notes');
    const likes = sqliteRows(db, 'note_likes');
    const settings = sqliteRows(db, 'app_settings');
    const files = await findFiles(uploadsRoot);
    const fileSet = new Set(files);
    const notePaths = notes.map((note) => safeStoragePath(note.storage_path));

    for (const storagePath of notePaths) {
      if (!fileSet.has(storagePath)) {
        throw new Error(
          `SQLite note ${note.id} references a missing local PDF: ${storagePath}`
        );
      }
    }

    const { error: schemaError } = await supabase
      .from('notes')
      .select('id', { head: true, count: 'exact' });
    assertNoError(schemaError, 'check database schema (run supabase/schema.sql first)');

    await ensurePrivateBucket(supabase);

    for (const note of notes) {
      const current = await findExistingRow(
        supabase,
        'notes',
        'id',
        note.id,
        'id'
      );
      if (
        current &&
        !sameRow(current, note, [
          'id',
          'semester',
          'subject_code',
          'subject_name',
          'title',
          'description',
          'file_name',
          'storage_path',
          'file_size_bytes',
          'likes_count',
          'status',
          'created_at',
        ])
      ) {
        throw new Error(
          `A different Supabase note already exists for SQLite id ${note.id}; nothing was overwritten.`
        );
      }
    }

    for (const like of likes) {
      const { data, error } = await supabase
        .from('note_likes')
        .select('*')
        .eq('note_id', like.note_id)
        .eq('client_token', like.client_token)
        .maybeSingle();
      assertNoError(error, 'check existing note like');
      if (
        data &&
        !sameRow(data, like, ['note_id', 'client_token', 'created_at'])
      ) {
        throw new Error(
          `A different Supabase like already exists for SQLite note ${like.note_id}; nothing was overwritten.`
        );
      }
    }

    for (const setting of settings) {
      const current = await findExistingRow(
        supabase,
        'app_settings',
        'key',
        setting.key,
        'key'
      );
      if (current && !sameRow(current, setting, ['key', 'value'])) {
        throw new Error(
          `Supabase setting "${setting.key}" differs from SQLite; nothing was overwritten.`
        );
      }
    }

    for (const storagePath of files) {
      await migratePdf(supabase, uploadsRoot, storagePath);
    }

    for (const batch of chunks(notes)) {
      const { error } = await supabase
        .from('notes')
        .upsert(batch, { onConflict: 'id' });
      assertNoError(error, 'import notes');
    }
    for (const batch of chunks(likes)) {
      const { error } = await supabase
        .from('note_likes')
        .upsert(batch, { onConflict: 'note_id,client_token' });
      assertNoError(error, 'import likes');
    }
    for (const batch of chunks(settings)) {
      const { error } = await supabase
        .from('app_settings')
        .upsert(batch, { onConflict: 'key' });
      assertNoError(error, 'import settings');
    }

    for (const batch of chunks(notes)) {
      const { data, error } = await supabase
        .from('notes')
        .select('*')
        .in(
          'id',
          batch.map((note) => note.id)
        );
      assertNoError(error, 'verify notes');
      for (const note of batch) {
        const migrated = data.find((row) => row.id === note.id);
        if (
          !migrated ||
          !sameRow(migrated, note, [
            'id',
            'semester',
            'subject_code',
            'subject_name',
            'title',
            'description',
            'file_name',
            'storage_path',
            'file_size_bytes',
            'likes_count',
            'status',
            'created_at',
          ])
        ) {
          throw new Error(`Note verification failed for SQLite id ${note.id}.`);
        }
      }
    }

    for (const like of likes) {
      const { data, error } = await supabase
        .from('note_likes')
        .select('*')
        .eq('note_id', like.note_id)
        .eq('client_token', like.client_token)
        .maybeSingle();
      assertNoError(error, 'verify likes');
      if (
        !data ||
        !sameRow(data, like, ['note_id', 'client_token', 'created_at'])
      ) {
        throw new Error(
          `Like verification failed for SQLite note ${like.note_id}.`
        );
      }
    }

    for (const setting of settings) {
      const { data, error } = await supabase
        .from('app_settings')
        .select('*')
        .eq('key', setting.key)
        .maybeSingle();
      assertNoError(error, 'verify settings');
      if (!data || !sameRow(data, setting, ['key', 'value'])) {
        throw new Error(`Setting verification failed for "${setting.key}".`);
      }
    }

    for (const storagePath of files) {
      const localBytes = await readFile(
        path.resolve(uploadsRoot, ...storagePath.split('/'))
      );
      const { data, error } = await supabase
        .storage.from(bucketName)
        .download(storagePath);
      assertNoError(error, 'verify PDF');
      if (hash(Buffer.from(await data.arrayBuffer())) !== hash(localBytes)) {
        throw new Error(`PDF verification failed for ${storagePath}.`);
      }
    }

    console.log(
      JSON.stringify(
        {
          status: 'verified',
          sqlitePath: dbPath,
          notes: notes.length,
          likes: likes.length,
          settings: settings.length,
          pdfs: files.length,
          sqliteFilesPreserved: true,
        },
        null,
        2
      )
    );
  } finally {
    db.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Supabase migration failed.');
  process.exitCode = 1;
});
