import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | undefined;

function readEnv(name: string): string {
  const processValue = process.env[name];
  if (processValue) return processValue;
  const metaEnv = import.meta.env as Record<string, string | undefined>;
  return metaEnv[name] ?? '';
}

function getServiceKey(): string {
  const key =
    readEnv('SUPABASE_SECRET_KEY') || readEnv('SUPABASE_SERVICE_ROLE_KEY');

  if (!key) {
    throw new Error(
      'Set SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY) to the server-side Supabase secret key.'
    );
  }
  if (key.startsWith('sb_publishable_')) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY must be a server-side secret key, not a publishable key.'
    );
  }

  if (key.startsWith('sb_secret_')) {
    return key;
  }

  const payload = key.split('.')[1];
  if (payload) {
    try {
      const claims = JSON.parse(
        Buffer.from(payload, 'base64url').toString('utf8')
      ) as { role?: string };
      if (claims.role === 'service_role') {
        return key;
      }
    } catch {
      // The key is rejected below if it is not a valid service-role JWT.
    }
  }

  throw new Error(
    'SUPABASE_SERVICE_ROLE_KEY must be an sb_secret key or a legacy service_role JWT.'
  );
}

export function getSupabase(): SupabaseClient {
  if (client) return client;

  const url = readEnv('SUPABASE_URL');
  if (!url) {
    throw new Error('Set SUPABASE_URL to your Supabase project URL.');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error('SUPABASE_URL must be a valid HTTPS URL.');
  }
  if (parsedUrl.protocol !== 'https:') {
    throw new Error('SUPABASE_URL must use HTTPS.');
  }

  client = createClient(url, getServiceKey(), {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
  return client;
}