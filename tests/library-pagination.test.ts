import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { YuzuLibraryApi } from '../src/api/library.ts';
import { YuzuHttpApi } from '../src/api/http.ts';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const track = (id: number) => ({ track_ref: `ncm:${id}`, title: `Track ${id}`, artist: 'Artist', duration_ms: 1000 });
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

test('playlist pages and category/entity searches forward explicit offsets and limits', async () => {
  const urls: URL[] = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    urls.push(url);
    if (url.pathname.includes('/playlists/')) return json({ playlist: { id: 'mix', item_count: 300 }, items: [{ ord: 200, track_ref: 'ncm:200' }], offset: 200, limit: 100 });
    return json({ tracks: [track(50)], results: [{ id: 'artist-50', name: 'Artist' }] });
  };
  const api = new YuzuLibraryApi(() => 'https://music.102.yuna.team', () => 'session');
  const page = await api.playlist('mix', 200, 100);
  assert.equal(page.items[0]?.ord, 200);
  await api.searchCategory('ncm', 'query', 'artist', { offset: 50, limit: 50 });
  await api.searchEntityTracks('ncm', 'artist', 'artist-50', 'tracks', { offset: 50, limit: 50 });
  assert.deepEqual(urls.map((url) => [url.searchParams.get('offset'), url.searchParams.get('limit')]), [['200', '100'], ['50', '50'], ['50', '50']]);
});

test('radio drilldown with explicit options reads only the requested page', async () => {
  let calls = 0;
  globalThis.fetch = async (input) => {
    calls += 1;
    const query = new URL(String(input)).searchParams;
    assert.equal(query.get('offset'), '50');
    assert.equal(query.get('limit'), '50');
    return json({ tracks: [track(50)], total: 450 });
  };
  const api = new YuzuLibraryApi(() => 'https://music.102.yuna.team', () => 'session');
  const tracks = await api.radioTracks('ncm:playlist:large', { offset: 50, limit: 50 });
  assert.equal(tracks[0]?.track_ref, 'ncm:50');
  assert.equal(calls, 1);
});

for (const total of [450, null]) {
  test(`radio track drilldown retrieves pages beyond 200 with total=${total}`, async () => {
    const offsets: number[] = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      assert.equal(url.searchParams.get('source'), 'ncm:playlist:large');
      assert.equal(url.searchParams.get('limit'), '100');
      const offset = Number(url.searchParams.get('offset'));
      offsets.push(offset);
      const count = Math.min(100, 450 - offset);
      return json({ tracks: Array.from({ length: count }, (_, index) => track(offset + index)), total });
    };
    const api = new YuzuLibraryApi(() => 'https://music.102.yuna.team', () => 'session');
    const tracks = await api.radioTracks('ncm:playlist:large');
    assert.deepEqual(offsets, [0, 100, 200, 300, 400]);
    assert.equal(tracks.at(-1)?.track_ref, 'ncm:449');
    assert.equal(tracks.length, 450);
  });
}

test('empty radio page terminates even if stale total claims more', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return json({ tracks: [], total: 999 }); };
  const api = new YuzuLibraryApi(() => 'https://music.102.yuna.team', () => 'session');
  assert.deepEqual(await api.radioTracks('empty'), []);
  assert.equal(calls, 1);
});

test('oversized explicit radio pages stay within the backend maximum', async () => {
  globalThis.fetch = async (input) => {
    const query = new URL(String(input)).searchParams;
    assert.equal(query.get('offset'), '300');
    assert.equal(query.get('limit'), '100');
    return json({ tracks: [track(300)], total: 450 });
  };
  const api = new YuzuLibraryApi(() => 'https://music.102.yuna.team', () => 'session');
  assert.equal((await api.radioTracks('large', { offset: 300, limit: 500 }))[0]?.track_ref, 'ncm:300');
});

test('playlist sync and detach return backend mutation results without a playlist wrapper', async () => {
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    return json(url.pathname.endsWith('/sync') ? { synced: 23 } : { detached: 'playlist-42' });
  };
  const api = new YuzuLibraryApi(() => 'https://music.102.yuna.team', () => 'session');
  assert.deepEqual(await api.syncPlaylist('playlist-42'), { synced: 23 });
  assert.deepEqual(await api.detachPlaylist('playlist-42'), { detached: 'playlist-42' });
});

test('playlist cover upload sends multipart file without forcing JSON content type', async () => {
  globalThis.fetch = async (input, init) => {
    assert.equal(new URL(String(input)).pathname, '/api/v1/playlists/my%20mix/cover');
    if (init?.method === 'PUT') {
      assert.ok(init.body instanceof FormData);
      assert.equal((init.body.get('file') as File).name, 'cover.png');
      assert.equal(new Headers(init.headers).has('content-type'), false);
    } else assert.equal(init?.method, 'DELETE');
    return json({ ok: true });
  };
  const api = new YuzuLibraryApi(() => 'https://music.102.yuna.team', () => 'session');
  await api.setPlaylistCover('my mix', new File(['image'], 'cover.png', { type: 'image/png' }));
  await api.clearPlaylistCover('my mix');
});

test('all-provider search does not discard later provider results', async () => {
  const api = new YuzuHttpApi({ send: async ({ url }: { url: string }) => {
    const provider = new URL(url).searchParams.get('provider');
    return { status: 200, text: async () => JSON.stringify({ tracks: Array.from({ length: 30 }, (_, index) => ({ ...track(index), track_ref: `${provider}:${index}` })) }) };
  } } as never, () => 'https://music.102.yuna.team');
  api.listProviders = async () => [{ id: 'ncm', name: 'NCM' }, { id: 'qq', name: 'QQ' }];
  const tracks = await api.searchTracks({ q: 'query', limit: 30 }, 'session');
  assert.equal(tracks.length, 60);
  assert.ok(tracks.some((item) => item.track_ref === 'qq:29'));
});
