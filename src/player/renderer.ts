import { resolveHttpUrl } from '../config.ts';
import type { ClockSync } from '../protocol/clock';
import type { Playback } from '../protocol/types';
import {
  DriftCorrector,
  shouldBePositionMs,
  type PlayerIntent,
} from './drift.ts';

const LEAD_START_TOLERANCE_MS = 150;

export class AudioRenderer {
  private httpBase: string;
  private playback: Playback | null = null;
  private loadedTrackRef: string | null = null;
  private loadedStreamUrl: string | null = null;
  private pendingReadyHandler: EventListener | null = null;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private mediaFailed = false;
  private personalPaused = false;
  private playbackOffsetMs = 0;
  private readonly onError: () => void;
  private readonly audio: HTMLAudioElement;
  private readonly clock: ClockSync;
  private readonly corrector: DriftCorrector;
  private readonly onAutoplayBlocked?: () => void;
  private readonly onPlaybackError?: (code: 'audio_load_failed') => void;
  private disposed = false;

  constructor(
    audio: HTMLAudioElement,
    clock: ClockSync,
    httpBase: string,
    corrector = new DriftCorrector(),
    onAutoplayBlocked?: () => void,
    onPlaybackError?: (code: 'audio_load_failed') => void,
  ) {
    this.audio = audio;
    this.clock = clock;
    this.corrector = corrector;
    this.onAutoplayBlocked = onAutoplayBlocked;
    this.onPlaybackError = onPlaybackError;
    this.httpBase = httpBase;
    this.onError = () => {
      this.mediaFailed = true;
      this.onPlaybackError?.('audio_load_failed');
    };
    this.audio.addEventListener('error', this.onError);
    this.audio.preload = 'auto';
  }

  setHttpBase(httpBase: string): void {
    this.httpBase = httpBase;
  }

  setVolume(volume: number): void {
    this.audio.volume = Math.max(0, Math.min(1, volume));
  }

  setMuted(muted: boolean): void {
    this.audio.muted = muted;
  }

  setPlaybackOffsetMs(offsetMs: number): void {
    this.playbackOffsetMs = offsetMs;
  }

  render(playback: Playback, forceSync = false): void {
    this.cancelStartTimer();
    if (forceSync) {
      this.corrector.resetBaseline();
    }

    const current = playback.current;
    const streamUrl = current?.stream_url
      ? resolveHttpUrl(this.httpBase, current.stream_url)
      : null;
    const mediaChanged = current !== null
      && (current.track_ref !== this.loadedTrackRef || this.mediaFailed);

    if (
      current !== null
      && streamUrl !== null
      && current.track_ref === this.loadedTrackRef
      && streamUrl !== this.loadedStreamUrl
      && !this.mediaFailed
    ) {
      this.loadedStreamUrl = streamUrl;
    }

    const calibrated = this.playbackOffsetMs === 0
      ? playback
      : { ...playback, position_ms: playback.position_ms + this.playbackOffsetMs };
    const initialIntents = this.corrector.onPlayback(
      calibrated,
      this.clock.serverNow(),
    );
    this.playback = playback;

    if (current === null) {
      this.cancelPendingReadyHandler();
      this.loadedTrackRef = null;
      this.loadedStreamUrl = null;
      this.mediaFailed = false;
      this.audio.pause();
      const hadSource = this.audio.src.length > 0;
      this.audio.src = '';
      if (hadSource) {
        this.audio.load();
      }
      return;
    }

    let needsInitialSeek = forceSync;
    for (const intent of initialIntents) {
      if (intent.type === 'seek') {
        needsInitialSeek = true;
      }
    }

    if (mediaChanged) {
      this.cancelPendingReadyHandler();
      this.loadedTrackRef = current.track_ref;
      this.loadedStreamUrl = streamUrl;
      this.mediaFailed = false;

      if (streamUrl === null) {
        this.audio.pause();
        const hadSource = this.audio.src.length > 0;
        this.audio.src = '';
        if (hadSource) {
          this.audio.load();
        }
      } else {
        this.audio.src = streamUrl;

        if (needsInitialSeek && playback.playing) {
          const expectedTrackRef = current.track_ref;
          const readyHandler: EventListener = () => {
            this.cancelPendingReadyHandler();
            const latest = this.playback;
            if (
              latest?.current?.track_ref !== expectedTrackRef
              || !latest.playing
              || this.personalPaused
            ) {
              return;
            }

            this.audio.currentTime = Math.max(
              0,
              this.targetPositionMs(latest) / 1_000,
            );
          };
          this.pendingReadyHandler = readyHandler;
          this.audio.addEventListener('loadedmetadata', readyHandler);
          this.audio.addEventListener('canplay', readyHandler);
        }

        this.audio.load();
      }
    }

    const shouldBeMs = this.targetPositionMs(playback);
    if (shouldBeMs < 0) {
      if (!this.audio.paused) {
        this.audio.pause();
      }
      if (this.audio.currentTime !== 0) {
        this.audio.currentTime = 0;
      }
      if (streamUrl !== null && playback.playing && !this.personalPaused) {
        const expectedTrackRef = current.track_ref;
        this.startTimer = setTimeout(
          () => this.startLeadPlayback(expectedTrackRef),
          -shouldBeMs,
        );
      }
      return;
    }

    if (streamUrl !== null && playback.playing && !this.personalPaused) {
      if (!mediaChanged && forceSync && this.pendingReadyHandler === null) {
        this.audio.currentTime = Math.max(0, shouldBeMs / 1_000);
      }
      if (mediaChanged || this.audio.paused) {
        void this.audio.play().catch(() => {
          if (!this.disposed && !this.personalPaused) this.onAutoplayBlocked?.();
        });
      }
    } else if (mediaChanged || !this.audio.paused) {
      this.audio.pause();
    }

    if (!forceSync) {
      this.tick();
    }
  }

  tick(): void {
    if (this.personalPaused) {
      return;
    }

    const playback = this.playback;
    if (playback === null) {
      return;
    }

    const settled = this.pendingReadyHandler === null
      && this.loadedStreamUrl !== null
      && !this.audio.seeking
      && this.audio.readyState >= 3;
    const intents = this.corrector.sample(
      this.audio.currentTime * 1_000,
      settled,
      this.clock.serverNow(),
    );
    this.applyIntents(intents);
  }

  get isPersonalPaused(): boolean {
    return this.personalPaused;
  }

  pausePersonal(): void {
    if (this.personalPaused) {
      return;
    }
    this.personalPaused = true;
    this.cancelStartTimer();
    this.audio.pause();
  }

  resumePersonal(): void {
    if (!this.personalPaused) {
      return;
    }
    this.personalPaused = false;
    const playback = this.playback;
    const current = playback?.current;
    if (!playback || !current || playback.playing === false) {
      return;
    }
    const shouldBeMs = this.targetPositionMs(playback);
    if (this.loadedTrackRef === current.track_ref && shouldBeMs >= 0) {
      this.audio.currentTime = Math.max(0, shouldBeMs / 1_000);
    }
    this.render(playback);
  }

  resumeAfterGesture(): void {
    if (this.personalPaused) {
      return;
    }
    const playback = this.playback;
    const current = playback?.current;
    if (!playback || !current || !playback.playing) {
      return;
    }
    if (this.audio.src.length === 0 || !this.audio.paused) {
      return;
    }

    const shouldBeMs = this.targetPositionMs(playback);
    if (shouldBeMs < 0) {
      if (this.startTimer === null) {
        const expectedTrackRef = current.track_ref;
        this.startTimer = setTimeout(
          () => this.startLeadPlayback(expectedTrackRef),
          -shouldBeMs,
        );
      }
      return;
    }

    this.audio.currentTime = Math.max(0, shouldBeMs / 1_000);
    void this.audio.play().catch(() => {
      if (!this.disposed && !this.personalPaused) this.onAutoplayBlocked?.();
    });
  }

  dispose(): void {
    this.disposed = true;
    this.cancelStartTimer();
    this.cancelPendingReadyHandler();
    this.audio.removeEventListener('error', this.onError);
    this.audio.pause();
    this.audio.src = '';
    this.corrector.reset();
    this.playback = null;
    this.loadedTrackRef = null;
    this.loadedStreamUrl = null;
  }

  private targetPositionMs(playback: Playback): number {
    return shouldBePositionMs(playback, this.clock.serverNow()) + this.playbackOffsetMs;
  }

  private startLeadPlayback(expectedTrackRef: string): void {
    this.startTimer = null;
    const playback = this.playback;
    const current = playback?.current;
    if (this.disposed || this.personalPaused || !playback || !current || current.track_ref !== expectedTrackRef || !playback.playing) {
      return;
    }

    const shouldBeMs = this.targetPositionMs(playback);
    if (shouldBeMs > LEAD_START_TOLERANCE_MS) {
      this.audio.currentTime = shouldBeMs / 1_000;
    }

    void this.audio.play().catch(() => {
      if (!this.disposed && !this.personalPaused) this.onAutoplayBlocked?.();
    });
  }

  private applyIntents(intents: PlayerIntent[]): void {
    for (const intent of intents) {
      this.audio.currentTime = Math.max(0, intent.ms / 1_000);
    }
  }

  private cancelPendingReadyHandler(): void {
    const handler = this.pendingReadyHandler;
    if (handler === null) {
      return;
    }

    this.audio.removeEventListener('loadedmetadata', handler);
    this.audio.removeEventListener('canplay', handler);
    this.pendingReadyHandler = null;
  }

  private cancelStartTimer(): void {
    if (this.startTimer === null) {
      return;
    }

    clearTimeout(this.startTimer);
    this.startTimer = null;
  }
}
