import dns from 'node:dns/promises';
import net from 'node:net';

export interface UrlSafetyResult {
  safe: boolean;
  reason: string | null;
  normalizedUrl: string | null;
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local / cloud metadata 169.254.169.254
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isBlockedIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('::ffff:')) {
    const mappedV4 = lower.slice('::ffff:'.length);
    if (net.isIPv4(mappedV4)) return isBlockedIpv4(mappedV4);
  }
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local fc00::/7
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return true; // link-local fe80::/10
  }
  if (lower.startsWith('ff')) return true; // multicast
  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) return isBlockedIpv4(ip);
  if (kind === 6) return isBlockedIpv6(ip);
  return true;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  'instance-data',
]);

/**
 * Validates an external destination URL statically (scheme, credentials, hostname,
 * IP literals) without making any outbound requests.
 */
export function validateExternalWebhookUrl(rawUrl: string): UrlSafetyResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { safe: true, reason: null, normalizedUrl: '' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { safe: false, reason: 'Invalid URL format.', normalizedUrl: null };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { safe: false, reason: 'Only http:// and https:// URLs are permitted.', normalizedUrl: null };
  }
  if (parsed.username || parsed.password) {
    return { safe: false, reason: 'Embedded URL credentials are not allowed.', normalizedUrl: null };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) {
    return { safe: false, reason: 'URL hostname is missing.', normalizedUrl: null };
  }
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { safe: false, reason: 'Loopback, local, and internal metadata hostnames are blocked.', normalizedUrl: null };
  }
  if (net.isIP(host) && isBlockedIpAddress(host)) {
    return { safe: false, reason: 'Private, loopback, link-local, or reserved IP addresses are blocked.', normalizedUrl: null };
  }

  return { safe: true, reason: null, normalizedUrl: parsed.toString() };
}

/**
 * Resolves DNS and verifies every returned IP is a globally routable public address.
 * Intended for use prior to any future outbound webhook delivery (alongside re-checking redirects).
 */
export async function validateExternalUrlWithDns(rawUrl: string): Promise<UrlSafetyResult> {
  const staticCheck = validateExternalWebhookUrl(rawUrl);
  if (!staticCheck.safe || !staticCheck.normalizedUrl) {
    return staticCheck;
  }

  const parsed = new URL(staticCheck.normalizedUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    return staticCheck;
  }

  try {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    if (records.length === 0) {
      return { safe: false, reason: 'Hostname did not resolve to any IP address.', normalizedUrl: null };
    }
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address)) {
        return {
          safe: false,
          reason: 'Hostname resolves to a blocked private, loopback, or metadata IP address.',
          normalizedUrl: null,
        };
      }
    }
    return staticCheck;
  } catch {
    return { safe: false, reason: 'Unable to resolve hostname for safety verification.', normalizedUrl: null };
  }
}
