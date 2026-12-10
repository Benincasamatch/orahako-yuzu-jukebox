import type { Playback } from '../protocol/types.ts';

const SEEK_THRESHOLD_MS = 150;
const UNCALIBRATED_DRIFT_MS = 1_000;

export type PlayerIntent = { type: 'seek'; ms: number };

/**
 * Returns the authoritative playback position at a server-clock instant.
 * A negative result indicates the pre-buffer start-lead window.
 */
export function shouldBePositionMs(playback: Playback, serverNowMs: number): number {
  if (!playback.playing) {
    return playback.position_ms;
  }

  return playback.position_ms + (serverNowMs - playback.updated_at) * playback.rate;
}

/**
 * Learns the audio device's stable position-reporting bias and corrects only
 * drift beyond that bias.
 */
export class DriftCorrector {
  private playback: Playback | null = null;
  private trackRef: string | null = null;
  private baselineMs: number | null = null;

  onPlayback(playback: Playback, serverNowMs: number): PlayerIntent[] {
    const nextTrackRef = playback.current?.track_ref ?? null;
    const trackChanged = nextTrackRef !== this.trackRef;

    this.playback = playback;

    if (!trackChanged) {
      return [];
    }

    this.trackRef = nextTrackRef;
    this.baselineMs = null;

    if (nextTrackRef === null || !playback.playing) {
      return [];
    }

    const shouldBeMs = shouldBePositionMs(playback, serverNowMs);
    if (shouldBeMs < 0) {
      return [];
    }

    return [{ type: 'seek', ms: shouldBeMs }];
  }

  sample(positionMs: number, settled: boolean, serverNowMs: number): PlayerIntent[] {
    const playback = this.playback;
    if (playback?.current === null || playback === null || !playback.playing || !settled) {
      return [];
    }

    const shouldBeMs = shouldBePositionMs(playback, serverNowMs);
    if (shouldBeMs < 0) {
      return [];
    }

    const driftMs = positionMs - shouldBeMs;

    if (this.baselineMs === null) {
      if (Math.abs(driftMs) > UNCALIBRATED_DRIFT_MS) {
        return [{ type: 'seek', ms: shouldBeMs }];
      }

      this.baselineMs = driftMs;
      return [];
    }

    const deviationMs = driftMs - this.baselineMs;

    if (Math.abs(deviationMs) > SEEK_THRESHOLD_MS) {
      const targetMs = shouldBeMs + this.baselineMs;
      this.baselineMs = null;
      return [{ type: 'seek', ms: targetMs }];
    }

    return [];
  }

  resetBaseline(): void {
    this.baselineMs = null;
  }

  reset(): void {
    this.playback = null;
    this.trackRef = null;
    this.baselineMs = null;
  }
}
