/**
 * Optional split-origin API base URL (empty by default for single-service deployments
 * where Express serves both /api/v1/* and the compiled Vite SPA from the same origin).
 */
function getConfiguredApiBaseUrl(): string {
  const raw = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() ?? '';
  return raw ? raw.replace(/\/+$/, '') : '';
}

export function buildApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getConfiguredApiBaseUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export function buildWsUrl(wsPath = '/ws'): string {
  const normalizedPath = wsPath.startsWith('/') ? wsPath : `/${wsPath}`;
  const base = getConfiguredApiBaseUrl();
  if (base) {
    try {
      const parsed = new URL(base);
      const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${wsProtocol}//${parsed.host}${normalizedPath}`;
    } catch {
      // Fall through to current window origin
    }
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${normalizedPath}`;
}

export function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const normalized = contentType.toLowerCase();
  return normalized.includes('application/json') || normalized.includes('+json');
}

/**
 * Safely parses JSON API responses by validating Content-Type and HTTP status first.
 * Prevents cryptic `Unexpected token 'N', "Not Found" is not valid JSON` failures
 * when an API request hits a static host, proxy error page, or SPA fallback HTML.
 */
export async function parseJsonResponse<T = Record<string, unknown>>(
  res: Response,
  fallbackErrorMessage?: string,
): Promise<T> {
  const contentType = res.headers.get('content-type');
  const statusLabel = `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`;

  if (!isJsonContentType(contentType)) {
    const rawBody = await res.text().catch(() => '');
    const snippet = rawBody.replace(/\s+/g, ' ').trim().slice(0, 120);
    const receivedType = contentType ? contentType.split(';')[0].trim() : 'unknown content type';

    if (res.status === 404) {
      throw new Error(
        `${fallbackErrorMessage || 'API request failed'} (${statusLabel}). The backend API returned ${receivedType} instead of JSON${snippet ? ` ("${snippet}")` : ''}. Confirm ProofFlow is deployed as a Web Service running server.ts, not a Static Site.`,
      );
    }

    throw new Error(
      `${fallbackErrorMessage || 'API request failed'} (${statusLabel}). Expected JSON but received ${receivedType}${snippet ? `: "${snippet}"` : ''}.`,
    );
  }

  let data: T;
  try {
    data = (await res.json()) as T;
  } catch {
    throw new Error(
      `${fallbackErrorMessage || 'API request failed'} (${statusLabel}). Server returned malformed JSON.`,
    );
  }

  if (!res.ok) {
    const serverError =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : undefined;
    throw new Error(serverError || `${fallbackErrorMessage || 'Request failed'} (${statusLabel}).`);
  }

  return data;
}
