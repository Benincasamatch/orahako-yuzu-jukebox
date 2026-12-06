import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HttpRequest, HttpResponse, PluginHttpService } from '@orahako/sdk';
import { YuzuAdminApi } from '../src/api/admin.ts';
import { YuzuLibraryApi } from '../src/api/library.ts';
import { YuzuError } from '../src/protocol/types.ts';

type Send = Pick<PluginHttpService, 'send'>;

function createHttp(handler: (request: HttpRequest) => HttpResponse | Promise<HttpResponse>): Send {
  return {
    send: async (request) => {
      assert.equal(request.transport, 'direct');
      return handler(request);
    },
  };
}

function reply(body: unknown, status = 200): HttpResponse {
  return {
    status,
    headers: {},
    url: '',
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}

const baseUrl = () => 'https://music.102.yuna.team';

for (const kind of ['admin', 'library'] as const) {
  const createApi = (http: Send, getToken: () => string, onUnauthorized: (token: string) => void) => kind === 'admin'
    ? new YuzuAdminApi(http, baseUrl, getToken, { onUnauthorized })
    : new YuzuLibraryApi(http, baseUrl, getToken, { onUnauthorized });
  const request = (api: YuzuAdminApi | YuzuLibraryApi) => api instanceof YuzuAdminApi ? api.listRooms() : api.media();

  test(`${kind} 401 reports the rejected request token, not a newer session`, async () => {
    let token = 'old-session';
    const rejected: string[] = [];
    const http = createHttp((incoming) => {
      assert.equal(incoming.headers?.authorization, 'Bearer old-session');
      token = 'new-session';
      return reply('not JSON', 401);
    });
    const api = createApi(http, () => token, (value) => rejected.push(value));
    await assert.rejects(request(api), (error) => error instanceof YuzuError && error.code === 'unauthorized');
    assert.deepEqual(rejected, ['old-session']);
    assert.equal(token, 'new-session');
  });

  test(`${kind} preserves server authorization errors while notifying session policy`, async () => {
    const rejected: string[] = [];
    const http = createHttp(() => reply({ error: { code: 'session_expired', message: 'Session expired' } }, 401));
    const api = createApi(http, () => 'session', (value) => rejected.push(value));
    await assert.rejects(request(api), (error) => error instanceof YuzuError && error.code === 'session_expired' && error.message === 'Session expired');
    assert.deepEqual(rejected, ['session']);
  });

  test(`${kind} forbidden responses do not invalidate a valid session`, async () => {
    const rejected: string[] = [];
    const http = createHttp(() => reply({ code: 'forbidden', message: 'Admin role required' }, 403));
    const api = createApi(http, () => 'session', (value) => rejected.push(value));
    await assert.rejects(request(api), (error) => error instanceof YuzuError && error.code === 'forbidden');
    assert.deepEqual(rejected, []);
  });

  test(`${kind} missing local token neither sends a request nor calls the server-401 policy`, async () => {
    let requests = 0;
    const rejected: string[] = [];
    const http = createHttp(() => {
      requests += 1;
      return reply('', 401);
    });
    const api = createApi(http, () => '', (value) => rejected.push(value));
    await assert.rejects(request(api), (error) => error instanceof YuzuError && error.code === 'unauthorized');
    assert.equal(requests, 0);
    assert.deepEqual(rejected, []);
  });
}

test('provider credentials preserve payloads and QR polling preserves encoded login keys', async () => {
  const http = createHttp((incoming) => {
    const path = new URL(incoming.url).pathname;
    if (path.endsWith('/credential')) {
      assert.equal(path, '/api/v1/providers/custom%2Fprovider/credential');
      assert.deepEqual(JSON.parse(String(incoming.body)), { payload: 'cookie=value; other=x=y' });
      return reply({ provider: 'custom/provider', status: 'ok' });
    }
    if (path.endsWith('/qrlogin')) return reply({ key: 'key/with spaces', qr_content: 'provider://login?key=a&b=c' });
    assert.equal(path, '/api/v1/providers/custom%2Fprovider/qrlogin/key%2Fwith%20spaces');
    return reply({ status: 'scanned', message: 'Confirm on your phone' });
  });
  const api = new YuzuLibraryApi(http, baseUrl, () => 'session');
  assert.equal((await api.setCredential('custom/provider', 'cookie=value; other=x=y')).status, 'ok');
  const qr = await api.qrLoginStart('custom/provider');
  assert.equal(qr.qr_content, 'provider://login?key=a&b=c');
  assert.deepEqual(await api.qrLoginPoll('custom/provider', qr.key), { status: 'scanned', message: 'Confirm on your phone' });
});

test('remote mute commands preserve false rather than treating it as a missing value', async () => {
  const http = createHttp((incoming) => {
    assert.equal(new URL(incoming.url).pathname, '/api/v1/players/living%20room/command');
    assert.deepEqual(JSON.parse(String(incoming.body)), { op: 'set_mute', value: false });
    return reply({ ok: true });
  });
  const api = new YuzuLibraryApi(http, baseUrl, () => 'session');
  assert.deepEqual(await api.playerCommand('living room', 'set_mute', false), { ok: true });
});

test('external binding returns the one-time code and its server expiration', async () => {
  const http = createHttp((incoming) => {
    assert.equal(new URL(incoming.url).pathname, '/api/v1/auth/external-binding-codes');
    return reply({ code: 'BIND-42', expires_at: 1_800_000_000 }, 201);
  });
  const api = new YuzuLibraryApi(http, baseUrl, () => 'session');
  assert.deepEqual(await api.issueExternalBindingCode(), { code: 'BIND-42', expires_at: 1_800_000_000 });
});

test('admin room updates and deletes use direct PATCH/DELETE requests', async () => {
  const seen: Array<{ method: string; path: string; body?: unknown }> = [];
  const http = createHttp((incoming) => {
    const path = new URL(incoming.url).pathname;
    seen.push({ method: incoming.method, path, body: incoming.body });
    return path.endsWith('/rooms/room%20one') ? reply({ room: { id: 'room one' } }) : reply({ ok: true });
  });
  const api = new YuzuAdminApi(http, baseUrl, () => 'session');
  await api.updateRoom('room one', { name: 'New' });
  await api.deleteRoom('room one');
  assert.deepEqual(seen.map((entry) => [entry.method, entry.path]), [
    ['PATCH', '/api/v1/rooms/room%20one'],
    ['DELETE', '/api/v1/rooms/room%20one'],
  ]);
  assert.deepEqual(JSON.parse(String(seen[0]?.body)), { name: 'New' });
});
