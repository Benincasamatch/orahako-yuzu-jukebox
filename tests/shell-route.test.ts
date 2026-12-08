import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hrefFor, parseShellRoute, routeParams } from '../src/shell/route.ts';

test('an empty or unknown view falls back to home', () => {
  assert.deepEqual(parseShellRoute({}), {
    view: 'home', detail: null, query: '', provider: '', room: '', roomKey: '',
  });
  assert.equal(parseShellRoute({ view: 'bogus' }).view, 'home');
  assert.equal(parseShellRoute({ view: 'search ' }).view, 'search');
});

test('each view round-trips its own bare parameters', () => {
  for (const view of ['home', 'search', 'library'] as const) {
    const route = parseShellRoute({ view });
    assert.equal(route.view, view);
    assert.equal(route.detail, null);
    assert.deepEqual(routeParams(route), { view });
  }
});

test('search keeps the committed query and provider', () => {
  const route = parseShellRoute({ view: 'search', q: '  uta  ', p: 'netease' });
  assert.equal(route.query, 'uta');
  assert.equal(route.provider, 'netease');
  assert.deepEqual(routeParams(route), { view: 'search', q: 'uta', p: 'netease' });
});

test('the query is dropped outside the search view', () => {
  const route = parseShellRoute({ view: 'library', q: 'uta', p: 'netease' });
  assert.equal(route.query, '');
  assert.deepEqual(routeParams(route), { view: 'library' });
});

test('library carries a playlist detail', () => {
  const route = parseShellRoute({ view: 'library', pl: ' p1 ' });
  assert.deepEqual(route.detail, { kind: 'playlist', id: 'p1' });
  assert.deepEqual(routeParams(route), { view: 'library', pl: 'p1' });
});

test('search carries an artist detail that wins over the entity parameters', () => {
  const route = parseShellRoute({ view: 'search', artist: 'Uta', cat: 'album', id: 'a1', p: 'netease' });
  assert.deepEqual(route.detail, { kind: 'artist', name: 'Uta', provider: 'netease' });
  assert.deepEqual(routeParams(route), { view: 'search', p: 'netease', artist: 'Uta' });
});

test('search carries an entity detail only with both category and id', () => {
  const route = parseShellRoute({ view: 'search', cat: 'album', id: 'a1', p: 'netease', q: 'uta' });
  assert.deepEqual(route.detail, { kind: 'entity', category: 'album', id: 'a1', provider: 'netease' });
  assert.deepEqual(routeParams(route), { view: 'search', q: 'uta', p: 'netease', cat: 'album', id: 'a1' });
  assert.equal(parseShellRoute({ view: 'search', cat: 'album' }).detail, null);
});

test('home carries a radio source detail', () => {
  const route = parseShellRoute({ view: 'home', src: 'radio:global' });
  assert.deepEqual(route.detail, { kind: 'source', source: 'radio:global' });
  assert.deepEqual(routeParams(route), { view: 'home', src: 'radio:global' });
});

test('a detail belonging to another view is ignored on parse and never emitted', () => {
  assert.equal(parseShellRoute({ view: 'home', pl: 'p1' }).detail, null);
  assert.equal(parseShellRoute({ view: 'library', src: 'radio:global' }).detail, null);
  assert.equal(parseShellRoute({ view: 'home', artist: 'Uta' }).detail, null);
  assert.deepEqual(routeParams({ ...parseShellRoute({ view: 'home' }), detail: { kind: 'playlist', id: 'p1' } }), { view: 'home' });
});

test('direct-room parameters stay readable on the route but are never written back', () => {
  const route = parseShellRoute({ view: 'home', room: 'room-1', key: 'secret' });
  assert.equal(route.room, 'room-1');
  assert.equal(route.roomKey, 'secret');
  assert.deepEqual(routeParams(route), { view: 'home' });
});

test('hrefFor targets the plugin index page with the view parameters', () => {
  const href = hrefFor(parseShellRoute({ view: 'search', q: 'uta', p: 'netease' }));
  assert.match(href, /plugin=community\.yuzu-jukebox/);
  assert.match(href, /page=index/);
  assert.match(href, /view=search/);
  assert.match(href, /q=uta/);
  assert.match(href, /p=netease/);
});
