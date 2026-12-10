import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AudioRenderer } from '../src/player/renderer.ts';
import { ClockSync } from '../src/protocol/clock.ts';
import type { Playback } from '../src/protocol/types.ts';

class TestAudio extends EventTarget {
  src = '';
  currentTime = 0;
  readyState = 4;
  networkState = 1;
  seeking = false;
  ended = false;
  paused = true;
  playbackRate = 1;
  plays = 0;
  play(): Promise<void> { this.paused = false; this.plays += 1; return Promise.resolve(); }
  pause(): void { this.paused = true; }
  load(): void {}
  removeAttribute(name: string): void { if (name === 'src') this.src = ''; }
}

function playback(track: string | null, updatedAt = 1000): Playback {
  return {
    current: track ? { entry_id: track, track_ref: `p:${track}`, title: track, artist: 'Artist', duration_ms: 180_000, requested_by: 'listener', added_at: 0, stream_url: '/stream' } : null,
    position_ms: 0, updated_at: updatedAt, playing: track !== null, rate: 1,
  };
}

function rendererFor(audio: TestAudio): AudioRenderer {
  const clock = new ClockSync(async () => ({}));
  clock.serverNow = () => 1000;
  return new AudioRenderer(audio as unknown as HTMLAudioElement, clock, 'https://music.example.org');
}

describe('renderer personal pause', () => {
  it('retains personal pause across an empty queue and a subsequent track', () => {
    const audio = new TestAudio();
    const renderer = rendererFor(audio);
    try {
      renderer.pausePersonal();
      renderer.render(playback(null));
      renderer.render(playback('next'));
      audio.dispatchEvent(new Event('loadedmetadata'));
      renderer.tick();
      assert.equal(audio.paused, true);
      assert.equal(audio.plays, 0);
    } finally { renderer.dispose(); }
  });

  it('does not start a pre-buffered future track after personal pause', (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const audio = new TestAudio();
    const renderer = rendererFor(audio);
    try {
      renderer.render(playback('future', 3000));
      renderer.pausePersonal();
      context.mock.timers.tick(3000);
      audio.dispatchEvent(new Event('canplay'));
      assert.equal(audio.paused, true);
      assert.equal(audio.plays, 0);
    } finally { renderer.dispose(); }
  });

  it('applies local calibration when media becomes ready', () => {
    const audio = new TestAudio();
    const renderer = rendererFor(audio);
    try {
      renderer.setPlaybackOffsetMs(250);
      renderer.render(playback('calibrated'));
      audio.dispatchEvent(new Event('loadedmetadata'));
      assert.equal(audio.currentTime, 0.25);
    } finally { renderer.dispose(); }
  });

  it('seeks immediately on forceSync for small same-track calibration steps', () => {
    const audio = new TestAudio();
    const renderer = rendererFor(audio);
    try {
      const current = playback('calibrated');
      renderer.render(current);
      audio.dispatchEvent(new Event('loadedmetadata'));
      assert.equal(audio.currentTime, 0);

      // Establish a non-null baseline via tick(), then nudge by +50ms (<= 150ms threshold).
      renderer.tick();
      renderer.setPlaybackOffsetMs(50);
      renderer.render(current, true);
      assert.equal(audio.currentTime, 0.05);

      // Subsequent tick at the newly calibrated position should not revert it.
      renderer.tick();
      assert.equal(audio.currentTime, 0.05);
    } finally { renderer.dispose(); }
  });

  it('reports audio failures as a translatable error code', () => {
    const audio = new TestAudio();
    const errors: string[] = [];
    const renderer = new AudioRenderer(audio as unknown as HTMLAudioElement, new ClockSync(async () => ({})), 'https://music.example.org', undefined, undefined, (code) => errors.push(code));
    audio.dispatchEvent(new Event('error'));
    assert.deepEqual(errors, ['audio_load_failed']);
    renderer.dispose();
    audio.dispatchEvent(new Event('error'));
    assert.deepEqual(errors, ['audio_load_failed']);
  });
});
