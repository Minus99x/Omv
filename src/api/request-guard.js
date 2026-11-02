import crypto from 'node:crypto';

// Test-only request boundary: protects against cross-site browser requests,
// DNS rebinding and accidental LAN API exposure. Not user/wallet authentication.
export function validateOperatorToken(token) {
  if (token == null || token === '') return null;
  if (typeof token !== 'string' || !/^[A-Za-z0-9+/_=-]{32,256}$/.test(token)) {
    throw new Error('OMEGAVAULT_OPERATOR_TOKEN must be a 32–256 character random token; generate with openssl rand -hex 32.');
  }
  return token;
}

export function isLoopbackAddress(address) {
  const value = String(address ?? '').toLowerCase().replace(/^\[|\]$/g, '');
  return value === '::1' || value === 'localhost' || value === '127.0.0.1' ||
    value === '::ffff:127.0.0.1';
}

function normalizedIp(value) {
  const s = String(value ?? '').toLowerCase().replace(/^\[|\]$/g, '');
  return s.startsWith('::ffff:') ? s.slice(7) : s;
}

function authenticated(token, supplied) {
  if (typeof supplied !== 'string' || supplied.length > 512) return false;
  // Same-length digests avoid timing differences for malformed values.
  const a = crypto.createHash('sha256').update(token).digest();
  const b = crypto.createHash('sha256').update(supplied).digest();
  return crypto.timingSafeEqual(a, b);
}

export function checkRequestBoundary(req, { operatorToken = null } = {}) {
  const deny = (status, error) => ({ status, error });
  if (typeof req.url !== 'string' || !req.url.startsWith('/') || req.url.startsWith('//')) {
    return deny(400, 'Only origin-form HTTP request paths are supported.');
  }
  const raw = req.headers.host;
  const hostHeaders = (req.rawHeaders ?? []).filter((_, i) =>
    i % 2 === 0 && String(req.rawHeaders[i]).toLowerCase() === 'host');
  if (hostHeaders.length !== 1 || typeof raw !== 'string' ||
      !raw || /[\s\\/@]/.test(raw)) {
    return deny(400, 'Invalid or ambiguous Host header.');
  }
  let authority;
  try {
    authority = new URL('http://' + raw);
    if (authority.protocol !== 'http:' || authority.username || authority.password ||
        authority.pathname !== '/' || authority.search || authority.hash ||
        authority.port !== String(req.socket.localPort)) {
      return deny(400, 'Invalid Host authority or listening port.');
    }
  } catch {
    return deny(400, 'Invalid Host authority.');
  }
  const requested = normalizedIp(authority.hostname);
  const local = normalizedIp(req.socket.localAddress);
  const remoteLoopback = isLoopbackAddress(req.socket.remoteAddress);
  const allowed = remoteLoopback
    ? new Set([local, 'localhost', '127.0.0.1', '::1'])
    : new Set([local]);
  if (!allowed.has(requested)) return deny(403, 'Host is not bound to the OmegaVault test server.');
  // Nonloopback access is always denied unless the operator configured a token.
  if (!remoteLoopback && operatorToken === null) {
    return deny(403, 'Untrusted remote API access is disabled.');
  }

  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (req.method === 'POST') {
    const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/json') return deny(415, 'Mutating requests require application/json.');
    const fetchSite = req.headers['sec-fetch-site'];
    if (fetchSite && !['same-origin', 'none'].includes(String(fetchSite))) {
      return deny(403, 'Cross-site browser requests are not permitted.');
    }
    for (const header of ['origin', 'referer']) {
      if (req.headers[header] == null) continue;
      try {
        const value = new URL(String(req.headers[header]));
        if (value.origin !== authority.origin) {
          return deny(403, 'Cross-origin mutating requests are not permitted.');
        }
      } catch {
        return deny(403, 'Invalid request origin.');
      }
    }
  }

  if (pathname.startsWith('/api/') && !['/api/health', '/api/config'].includes(pathname) &&
      operatorToken !== null &&
      !authenticated(operatorToken, req.headers['x-omegavault-operator-token'])) {
    return deny(401, 'OmegaVault operator API token required.');
  }
  return null;
}
