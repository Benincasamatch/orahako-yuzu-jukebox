import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HttpRequest, HttpResponse, PluginHttpService } from '@orahako/sdk';
import { YuzuLibraryApi } from '../src/api/library.ts';
import { YuzuHttpApi } from '../src/api/http.ts';

type Send = Pick<PluginHttpService, 'send'>;

function createHttp(handler: (request: HttpRequest) => HttpResponse | Promise<HttpResponse>): Send {
  return {
    send: async (request) => {
      assert.equal(request.transport, 'direct');
      return handler(request);
    },
  };
}

const track = (id: number) => ({ track_ref: `ncm:${id}`, title: `Track ${id}`, artist: 'Artist', duration_ms: 1000 });
const response = (body: unknown, status = 200): HttpResponse => ({
  status,
  headers: {},
  url: '',
  text: async () => JSON.stringify(body),
  arrayBuffer: async () => new ArrayBuffer(0),
});
const createApi = (http: Send) => new YuzuLibraryApi(http, () => 'https://music.102.yuna.team', () => 'session');

test('recent plays use the current session across rooms and preserve server ordering', async () => {
  const history = [track(2), track(1)].map((item) => ({ ...item, requested_by: 'me', started_at: 1, ended_at: 2, end_reason: 'finished' }));
  const api = createApi(createHttp((request) => {
    const url = new URL(request.url);
    assert.equal(url.pathname, '/api/v1/history');
    assert.deepEqual(Object.fromEntries(url.searchParams), { requester: 'me', offset: '0', limit: '10' });
    assert.equal(request.headers?.authorization, 'Bearer session');
    return response({ history });
  }));
  assert.deepEqual(await api.myHistory(10), history);
});

test('recent plays distinguish empty history from a malformed or failed response', async () => {
  const read = (body: unknown, status = 200) => createApi(createHttp(() => response(body, status))).myHistory();
  for (const history of [null, []]) assert.deepEqual(await read({ history }), []);
  for (const body of [{}, { history: 'invalid' }, null]) {
    await assert.rejects(read(body), /Invalid history response/);
  }
  await assert.rejects(read({ message: 'History unavailable' }, 503), /History unavailable/);
});

test('playlist pages and category/entity searches forward explicit offsets and limits', async () => {
  const urls: URL[] = [];
  const http = createHttp((incoming) => {
    const url = new URL(incoming.url);
    urls.push(url);
    if (url.pathname.includes('/playlists/')) return response({ playlist: { id: 'mix', item_count: 300 }, items: [{ ord: 200, track_ref: 'ncm:200' }], offset: 200, limit: 100 });
    return response({ tracks: [track(50)], results: [{ id: 'artist-50', name: 'Artist' }] });
  });
  const api = createApi(http);
  const page = await api.playlist('mix', 200, 100);
  assert.equal(page.items[0]?.ord, 200);
  await api.searchCategory('ncm', 'query', 'artist', { offset: 50, limit: 50 });
  await api.searchEntityTracks('ncm', 'artist', 'artist-50', 'tracks', { offset: 50, limit: 50 });
  assert.deepEqual(urls.map((url) => [url.searchParams.get('offset'), url.searchParams.get('limit')]), [['200', '100'], ['50', '50'], ['50', '50']]);
});

test('radio drilldown with explicit options reads only the requested page', async () => {
  let calls = 0;
  const http = createHttp((incoming) => {
    calls += 1;
    const query = new URL(incoming.url).searchParams;
    assert.equal(query.get('offset'), '50');
    assert.equal(query.get('limit'), '50');
    return response({ tracks: [track(50)], total: 450 });
  });
  const tracks = await createApi(http).radioTracks('ncm:playlist:large', { offset: 50, limit: 50 });
  assert.equal(tracks[0]?.track_ref, 'ncm:50');
  assert.equal(calls, 1);
});

for (const total of [450, null]) {
  test(`radio track drilldown retrieves pages beyond 200 with total=${total}`, async () => {
    const offsets: number[] = [];
    const http = createHttp((incoming) => {
      const url = new URL(incoming.url);
      assert.equal(url.searchParams.get('source'), 'ncm:playlist:large');
      assert.equal(url.searchParams.get('limit'), '100');
      const offset = Number(url.searchParams.get('offset'));
      offsets.push(offset);
      const count = Math.min(100, 450 - offset);
      return response({ tracks: Array.from({ length: count }, (_, index) => track(offset + index)), total });
    });
    const tracks = await createApi(http).radioTracks('ncm:playlist:large');
    assert.deepEqual(offsets, [0, 100, 200, 300, 400]);
    assert.equal(tracks.at(-1)?.track_ref, 'ncm:449');
    assert.equal(tracks.length, 450);
  });
}

test('empty radio page terminates even if stale total claims more', async () => {
  let calls = 0;
  const http = createHttp(() => {
    calls += 1;
    return response({ tracks: [], total: 999 });
  });
  assert.deepEqual(await createApi(http).radioTracks('empty'), []);
  assert.equal(calls, 1);
});

test('oversized explicit radio pages stay within the backend maximum', async () => {
  const http = createHttp((incoming) => {
    const query = new URL(incoming.url).searchParams;
    assert.equal(query.get('offset'), '300');
    assert.equal(query.get('limit'), '100');
    return response({ tracks: [track(300)], total: 450 });
  });
  assert.equal((await createApi(http).radioTracks('large', { offset: 300, limit: 500 }))[0]?.track_ref, 'ncm:300');
});

test('playlist sync and detach return backend mutation results without a playlist wrapper', async () => {
  const http = createHttp((incoming) => {
    const url = new URL(incoming.url);
    return response(url.pathname.endsWith('/sync') ? { synced: 23 } : { detached: 'playlist-42' });
  });
  const api = createApi(http);
  assert.deepEqual(await api.syncPlaylist('playlist-42'), { synced: 23 });
  assert.deepEqual(await api.detachPlaylist('playlist-42'), { detached: 'playlist-42' });
});

test('playlist cover upload sends multipart file without forcing JSON content type', async () => {
  const http = createHttp((incoming) => {
    assert.equal(new URL(incoming.url).pathname, '/api/v1/playlists/my%20mix/cover');
    if (incoming.method === 'PUT') {
      assert.ok(incoming.body instanceof FormData);
      assert.equal((incoming.body.get('file') as File).name, 'cover.png');
      assert.equal(incoming.headers?.['content-type'], undefined);
    } else assert.equal(incoming.method, 'DELETE');
    return response({ ok: true });
  });
  const api = createApi(http);
  await api.setPlaylistCover('my mix', new File(['image'], 'cover.png', { type: 'image/png' }));
  await api.clearPlaylistCover('my mix');
});

test('all-provider search does not discard later provider results', async () => {
  const api = new YuzuHttpApi({ send: async (incoming: HttpRequest) => {
    assert.equal(incoming.transport, 'direct');
    const provider = new URL(incoming.url).searchParams.get('provider');
    return response({ tracks: Array.from({ length: 30 }, (_, index) => ({ ...track(index), track_ref: `${provider}:${index}` })) });
  } } as never, () => 'https://music.102.yuna.team');
  api.listProviders = async () => [{ id: 'ncm', name: 'NCM' }, { id: 'qq', name: 'QQ' }];
  const tracks = await api.searchTracks({ q: 'query', limit: 30 }, 'session');
  assert.equal(tracks.length, 60);
  assert.ok(tracks.some((item) => item.track_ref === 'qq:29'));
});
