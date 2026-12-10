import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createObservableSource,
  type MediaPlaybackSession,
  type MediaPlaybackSnapshot,
  type MediaPlaybackTrackSpec,
} from '@orahako/sdk';
import { NativeAudioRenderer } from '../src/player/native-renderer.ts';
import { ClockSync } from '../src/protocol/clock.ts';
import type { Playback } from '../src/protocol/types.ts';

function playback(updatedAt: number, positionMs = 0): Playback {
  return {
    current: {
      entry_id: 'entry-1', track_ref: 'p:one', title: 'One', artist: 'Artist',
      duration_ms: 180_000, requested_by: 'listener', added_at: 0, stream_url: '/stream',
    },
    position_ms: positionMs, updated_at: updatedAt, playing: true, rate: 1,
  };
}

function fixture() {
  const state = createObservableSource<MediaPlaybackSnapshot>({
    status: 'idle', positionMs: 0, durationMs: 0, playbackRate: 1,
    volume: 1, muted: false, loop: false, updatedAtMs: 0,
  });
  const calls: Array<{ method: string; value?: unknown }> = [];
  let preparedImmediately = false;
  const session: MediaPlaybackSession = {
    id: 'test', state, isActive: () => true,
    async setTrack(spec: MediaPlaybackTrackSpec) {
      calls.push({ method: 'setTrack', value: spec });
      const next = {
        ...state.getSnapshot(),
        status: spec.playing === false ? 'paused' as const : preparedImmediately ? 'playing' as const : 'buffering' as const,
        positionMs: spec.positionMs ?? 0,
        durationMs: spec.durationMs ?? 0,
        trackId: spec.trackId,
        updatedAtMs: Date.now(),
      };
      state.set(next);
      return next;
    },
    async setMetadata() { return state.getSnapshot(); },
    async play(positionMs) {
      calls.push({ method: 'play', value: positionMs });
      const next = { ...state.getSnapshot(), status: 'playing' as const, positionMs: positionMs ?? 0, updatedAtMs: Date.now() };
      state.set(next);
      return next;
    },
    async pause() { return state.getSnapshot(); },
    async seekTo(positionMs) {
      calls.push({ method: 'seekTo', value: positionMs });
      const next = { ...state.getSnapshot(), positionMs, updatedAtMs: Date.now() };
      state.set(next);
      return next;
    },
    async setVolume() { return state.getSnapshot(); },
    async setPlaybackRate() { return state.getSnapshot(); },
    async setLoop() { return state.getSnapshot(); },
    async getState() { return state.getSnapshot(); },
    async stop() {
      calls.push({ method: 'stop' });
      return state.getSnapshot();
    },
    onAction() { return () => {}; },
    onInterrupted() { return () => {}; },
    async dispose() {},
  };
  let serverNow = 1000;
  let playbackOffsetMs = 0;
  const clock = new ClockSync(async () => ({}));
  clock.serverNow = () => serverNow;
  let ended = 0;
  const renderer = new NativeAudioRenderer(
    session,
    clock,
    'https://music.example.org',
    () => ({ roomName: 'Room', canControl: true, volume: 1, muted: false, playbackOffsetMs }),
    undefined,
    undefined,
    () => { ended += 1; },
  );
  return {
    renderer, session, state, calls,
    setPreparedImmediately(value: boolean) { preparedImmediately = value; },
    setServerNow(value: number) { serverNow = value; },
    setPlaybackOffsetMs(value: number) { playbackOffsetMs = value; },
    get ended() { return ended; },
  };
}

describe('NativeAudioRenderer synchronization', () => {
  it('compensates stream preparation time when playback becomes ready', () => {
    const test = fixture();
    try {
      test.renderer.render(playback(1000));
      assert.equal(test.calls.some((call) => call.method === 'seekTo'), false);
      test.setServerNow(2500);
      test.state.set({ ...test.state.getSnapshot(), status: 'playing' });
      assert.deepEqual(test.calls.filter((call) => call.method === 'seekTo').map((call) => call.value), [1500]);
    } finally { test.renderer.dispose(); }
  });

  it('skips redundant startup seek when preparation completes within tolerance', () => {
    const test = fixture();
    try {
      test.setPreparedImmediately(true);
      test.setPlaybackOffsetMs(250);
      test.renderer.render(playback(1000));
      const track = test.calls.find((call) => call.method === 'setTrack')?.value as MediaPlaybackTrackSpec;
      assert.equal(track.positionMs, 250);
      assert.deepEqual(test.calls.filter((call) => call.method === 'seekTo'), []);
    } finally { test.renderer.dispose(); }
  });

  it('applies a same-track authoritative seek immediately', () => {
    const test = fixture();
    try {
      test.setPreparedImmediately(true);
      test.renderer.render(playback(1000));
      test.calls.length = 0;
      test.setServerNow(2000);
      test.renderer.render(playback(2000, 20_000));
      assert.deepEqual(test.calls.filter((call) => call.method === 'seekTo').map((call) => call.value), [20_000]);
    } finally { test.renderer.dispose(); }
  });

  it('reports natural completion only once per ended transition', () => {
    const test = fixture();
    try {
      test.setPreparedImmediately(true);
      test.renderer.render(playback(1000));
      test.state.set({ ...test.state.getSnapshot(), status: 'ended' });
      test.state.set({ ...test.state.getSnapshot(), status: 'ended' });
      assert.equal(test.ended, 1);
    } finally { test.renderer.dispose(); }
  });

  it('starts a delayed pre-buffered track within tolerance at 0 and beyond tolerance at current position', (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const test = fixture();
    try {
      test.renderer.render(playback(3000));
      test.setServerNow(3050);
      context.mock.timers.tick(2000);
      assert.deepEqual(test.calls.filter((call) => call.method === 'play').map((call) => call.value), [0]);
    } finally { test.renderer.dispose(); }
  });

  it('loads short lead-in tracks directly with playing=true to avoid dropping native keep-alive', () => {
    const test = fixture();
    try {
      test.renderer.render(playback(1500));
      const track = test.calls.find((call) => call.method === 'setTrack')?.value as MediaPlaybackTrackSpec;
      assert.equal(track.playing, true);
      assert.equal(track.positionMs, 0);
    } finally { test.renderer.dispose(); }
  });

  it('re-aligns at zero crossing when a short lead-in track starts playing early', (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const test = fixture();
    try {
      test.setPreparedImmediately(true);
      test.renderer.render(playback(1400));
      assert.deepEqual(test.calls.filter((call) => call.method === 'seekTo'), []);

      // Advance to zero crossing while native audio has already played ~400ms ahead.
      test.setServerNow(1400);
      test.state.set({ ...test.state.getSnapshot(), status: 'playing', positionMs: 400, updatedAtMs: Date.now() });
      context.mock.timers.tick(400);
      assert.deepEqual(test.calls.filter((call) => call.method === 'seekTo').map((call) => call.value), [0]);
    } finally { test.renderer.dispose(); }
  });

  it('defers stopping native session across transient empty-track gaps', (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const test = fixture();
    try {
      test.renderer.render(playback(1000));
      test.calls.length = 0;
      test.renderer.render({ current: null, position_ms: 0, updated_at: 2000, playing: false, rate: 1 });
      assert.equal(test.calls.some((call) => call.method === 'stop'), false);

      test.setServerNow(2500);
      test.renderer.render({
        ...playback(2500),
        current: { ...playback(2500).current!, entry_id: 'entry-2', track_ref: 'p:two', stream_url: '/stream2' },
      });
      context.mock.timers.tick(6000);
      assert.equal(test.calls.some((call) => call.method === 'stop'), false);

      test.renderer.render({ current: null, position_ms: 0, updated_at: 9000, playing: false, rate: 1 });
      context.mock.timers.tick(5000);
      assert.equal(test.calls.filter((call) => call.method === 'stop').length, 1);
    } finally { test.renderer.dispose(); }
  });
});
