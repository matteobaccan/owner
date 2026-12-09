export function allowedOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;

  const configuredOrigin = Deno.env.get('SITE_ORIGIN');
  const localOrigin = Deno.env.get('LOCAL_SITE_ORIGIN');
  return origin === configuredOrigin || origin === localOrigin;
}

export function corsHeaders(request: Request): HeadersInit {
  const origin = request.headers.get('origin');
  const headers: Record<string, string> = {
    'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
    'access-control-allow-methods': 'POST, OPTIONS',
    'content-type': 'application/json; charset=utf-8',
    vary: 'Origin',
  };
  if (origin && allowedOrigin(request)) headers['access-control-allow-origin'] = origin;
  return headers;
}

export function jsonResponse(
  request: Request,
  body: Record<string, unknown>,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(request) });
}

export function preflightResponse(request: Request): Response {
  return new Response(null, {
    status: allowedOrigin(request) ? 204 : 403,
    headers: corsHeaders(request),
  });
}

export function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing server configuration: ${name}`);
  return value;
}

export function supabaseUrl(): string {
  return requiredEnv('SUPABASE_URL').replace(/\/+$/, '');
}

export async function supabaseRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    apikey: string;
    authorization: string;
    prefer?: string;
  },
): Promise<T> {
  const headers: Record<string, string> = {
    apikey: options.apikey,
    authorization: options.authorization,
    'content-type': 'application/json',
  };
  if (options.prefer) headers.prefer = options.prefer;
  const response = await fetch(`${supabaseUrl()}/rest/v1/${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    throw new Error('Supabase returned an unreadable response');
  }
  if (!response.ok) {
    const message =
      typeof payload === 'object' && payload !== null && 'message' in payload
        ? String(payload.message)
        : `Supabase request failed (${response.status})`;
    throw new Error(message);
  }
  return payload as T;
}

export function userAuthorization(request: Request): { apikey: string; authorization: string } {
  const apikey = request.headers.get('apikey');
  const authorization = request.headers.get('authorization');
  if (!apikey || !authorization?.startsWith('Bearer ')) {
    throw new Error('Sign in before starting checkout');
  }
  return { apikey, authorization };
}

export async function authenticatedUser(
  request: Request,
): Promise<{ id: string; email: string; email_confirmed_at?: string | null }> {
  const auth = userAuthorization(request);
  const response = await fetch(`${supabaseUrl()}/auth/v1/user`, {
    headers: { apikey: auth.apikey, authorization: auth.authorization },
  });
  const user = await response.json().catch(() => null);
  if (!response.ok || !user?.id || !user?.email) {
    throw new Error('Your sign-in has expired. Sign in again to continue.');
  }
  return user;
}

export async function serviceRpc<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const serviceKey = requiredEnv('SUPABASE_SERVICE_ROLE_KEY');
  return supabaseRequest<T>(`rpc/${name}`, {
    method: 'POST',
    body,
    apikey: serviceKey,
    authorization: `Bearer ${serviceKey}`,
  });
}
