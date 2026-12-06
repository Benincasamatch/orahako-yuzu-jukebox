import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { YuzuAdminApi } from '../src/api/admin.ts';
import { YuzuLibraryApi } from '../src/api/library.ts';
import { YuzuError } from '../src/protocol/types.ts';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const baseUrl = () => 'https://music.102.yuna.team';

for (const kind of ['admin', 'library'] as const) {
  const createApi = (getToken: () => string, onUnauthorized: (token: string) => void) => kind === 'admin'
    ? new YuzuAdminApi(baseUrl, getToken, { onUnauthorized })
    : new YuzuLibraryApi(baseUrl, getToken, { onUnauthorized });
  const request = (api: YuzuAdminApi | YuzuLibraryApi) => api instanceof YuzuAdminApi ? api.listRooms() : api.media();

  test(`${kind} 401 reports the rejected request token, not a newer session`, async () => {
    let token = 'old-session';
    const rejected: string[] = [];
    globalThis.fetch = async (_input, init) => {
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer old-session');
      token = 'new-session';
      return new Response('not JSON', { status: 401 });
    };
    const api = createApi(() => token, (value) => rejected.push(value));
    await assert.rejects(request(api), (error) => error instanceof YuzuError && error.code === 'unauthorized');
    assert.deepEqual(rejected, ['old-session']);
    assert.equal(token, 'new-session');
  });

  test(`${kind} preserves server authorization errors while notifying session policy`, async () => {
    const rejected: string[] = [];
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 'session_expired', message: 'Session expired' } }), { status: 401 });
    const api = createApi(() => 'session', (value) => rejected.push(value));
    await assert.rejects(request(api), (error) => error instanceof YuzuError && error.code === 'session_expired' && error.message === 'Session expired');
    assert.deepEqual(rejected, ['session']);
  });

  test(`${kind} forbidden responses do not invalidate a valid session`, async () => {
    const rejected: string[] = [];
    globalThis.fetch = async () => new Response(JSON.stringify({ code: 'forbidden', message: 'Admin role required' }), { status: 403 });
    const api = createApi(() => 'session', (value) => rejected.push(value));
    await assert.rejects(request(api), (error) => error instanceof YuzuError && error.code === 'forbidden');
    assert.deepEqual(rejected, []);
  });

  test(`${kind} missing local token neither sends a request nor calls the server-401 policy`, async () => {
    let requests = 0;
    const rejected: string[] = [];
    globalThis.fetch = async () => { requests += 1; return new Response('', { status: 401 }); };
    const api = createApi(() => '', (value) => rejected.push(value));
    await assert.rejects(request(api), (error) => error instanceof YuzuError && error.code === 'unauthorized');
    assert.equal(requests, 0);
    assert.deepEqual(rejected, []);
  });
}

test('provider credentials preserve payloads and QR polling preserves encoded login keys', async () => {
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/credential')) {
      assert.equal(path, '/api/v1/providers/custom%2Fprovider/credential');
      assert.deepEqual(JSON.parse(String(init?.body)), { payload: 'cookie=value; other=x=y' });
      return new Response(JSON.stringify({ provider: 'custom/provider', status: 'ok' }));
    }
    if (path.endsWith('/qrlogin')) return new Response(JSON.stringify({ key: 'key/with spaces', qr_content: 'provider://login?key=a&b=c' }));
    assert.equal(path, '/api/v1/providers/custom%2Fprovider/qrlogin/key%2Fwith%20spaces');
    return new Response(JSON.stringify({ status: 'scanned', message: 'Confirm on your phone' }));
  };
  const api = new YuzuLibraryApi(baseUrl, () => 'session');
  assert.equal((await api.setCredential('custom/provider', 'cookie=value; other=x=y')).status, 'ok');
  const qr = await api.qrLoginStart('custom/provider');
  assert.equal(qr.qr_content, 'provider://login?key=a&b=c');
  assert.deepEqual(await api.qrLoginPoll('custom/provider', qr.key), { status: 'scanned', message: 'Confirm on your phone' });
});

test('remote mute commands preserve false rather than treating it as a missing value', async () => {
  globalThis.fetch = async (input, init) => {
    assert.equal(new URL(String(input)).pathname, '/api/v1/players/living%20room/command');
    assert.deepEqual(JSON.parse(String(init?.body)), { op: 'set_mute', value: false });
    return new Response(JSON.stringify({ ok: true }));
  };
  const api = new YuzuLibraryApi(baseUrl, () => 'session');
  assert.deepEqual(await api.playerCommand('living room', 'set_mute', false), { ok: true });
});

test('external binding returns the one-time code and its server expiration', async () => {
  globalThis.fetch = async (input) => {
    assert.equal(new URL(String(input)).pathname, '/api/v1/auth/external-binding-codes');
    return new Response(JSON.stringify({ code: 'BIND-42', expires_at: 1_800_000_000 }), { status: 201 });
  };
  const api = new YuzuLibraryApi(baseUrl, () => 'session');
  assert.deepEqual(await api.issueExternalBindingCode(), { code: 'BIND-42', expires_at: 1_800_000_000 });
});
