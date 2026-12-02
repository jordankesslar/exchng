/**
 * Auth boundary checks: the two token families must not be interchangeable.
 * Run with the stack up: `node scripts/auth-boundary.mjs`
 */
const API = process.env.API_URL ?? 'http://localhost:4000';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@exchange.local';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Admin12345!';

async function status(path, token, method = 'GET') {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  return response.status;
}

const login = await fetch(`${API}/admin/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD, totp: '000000' }),
}).then((response) => response.json());

const adminToken = login.accessToken;
const checks = [
  ['admin token on admin route', await status('/admin/dashboard', adminToken), 200],
  ['no token on admin route', await status('/admin/dashboard', null), 401],
  ['admin token on user route', await status('/account/balances', adminToken), 401],
  ['no token on user route', await status('/account/balances', null), 401],
  ['admin token on public route', await status('/market/pairs', adminToken), 200],
  ['garbage token on user route', await status('/account/balances', 'not.a.token'), 401],
];

let failed = 0;
for (const [label, actual, expected] of checks) {
  const pass = actual === expected;
  if (!pass) failed += 1;
  console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${label}: ${actual} (expected ${expected})`);
}

console.log(failed === 0 ? '\nAuth boundaries hold.' : `\n${failed} boundary check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
