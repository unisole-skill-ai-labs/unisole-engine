// ============================================================================
// Which browser origins may call the school module (HTTP CORS + WebSocket)
// ----------------------------------------------------------------------------
// SCHOOL_CORS_ORIGIN (or SCHOOL_FRONTEND_URL): comma-separated origins.
//   - empty or "*"  -> any deployed origin is allowed
//   - "*" inside an entry is a wildcard for one host label part, e.g.
//     https://unisole-school-*.vercel.app  (Vercel preview addresses)
// SCHOOL_ALLOW_LOCALHOST_ORIGINS: may a frontend running on the developer's
//   own machine (http://localhost:<any port>, http://127.0.0.1:<port>) call
//   this backend? Default: yes, except when NODE_ENV=production.
//   Staging sets it to true, production to false: local frontends can test
//   against staging only, never against production data.
// Requests without an Origin header (curl, server-to-server) are not browser
// requests and are not affected by CORS.
// ============================================================================
const { env } = require('./env');

const LOCAL_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

function escapeRe(s) {
  return s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function toMatcher(entry) {
  const clean = entry.replace(/\/+$/, '');
  if (!clean.includes('*')) return (o) => o === clean;
  const re = new RegExp('^' + clean.split('*').map(escapeRe).join('[a-z0-9-]*') + '$', 'i');
  return (o) => re.test(o);
}

function buildOriginPolicy() {
  const raw = [env('CORS_ORIGIN'), env('FRONTEND_URL')].filter(Boolean).join(',');
  const entries = raw.split(',').map(s => s.trim()).filter(Boolean);
  const allowAll = entries.length === 0 || entries.includes('*');
  const matchers = entries.filter(e => e !== '*').map(toMatcher);
  const localFlag = String(env('ALLOW_LOCALHOST_ORIGINS') || '').toLowerCase();
  const allowLocalhost = localFlag === 'true' || (localFlag !== 'false' && process.env.NODE_ENV !== 'production');

  function isAllowed(origin) {
    if (!origin) return true;
    const clean = String(origin).replace(/\/+$/, '');
    if (LOCAL_RE.test(clean)) return allowLocalhost;
    if (allowAll) return true;
    return matchers.some(m => m(clean));
  }

  return { isAllowed, allowAll, allowLocalhost, entries };
}

module.exports = { buildOriginPolicy };
