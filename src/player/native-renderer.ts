import { estimateMediaPlaybackPosition, type MediaPlaybackSession } from '@orahako/sdk';
import { resolveHttpUrl } from '../config.ts';
import type { ClockSync } from '../protocol/clock';
import type { Playback } from '../protocol/types';
import {
  DriftCorrector,
  shouldBePositionMs,
} from './drift.ts';

const LEAD_START_TOLERANCE_MS = 150;
const DRIFT_SAMPLE_INTERVAL_MS = 5_000;

export interface NativePlaybackOptions {
  readonly roomName: string;
  readonly canControl: boolean;
  readonly volume: number;
  readonly muted: boolean;
}

export class NativeAudioRenderer {
  private httpBase: string;
  private playback: Playback | null = null;
  private loadedTrackRef: string | null = null;
  private loadedStreamUrl: string | null = null;
  private loadedCanControl = false;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private personalPaused = false;
  private disposed = false;
  private lastDriftPollAt = 0;
  private driftPollInFlight = false;
  private reportedErrorTrackRef: string | null = null;

  private readonly session: MediaPlaybackSession;
  private readonly clock: ClockSync;
  private readonly corrector: DriftCorrector;
  private readonly getOptions: () => NativePlaybackOptions;
  private readonly onPlaybackError?: (code: 'audio_load_failed') => void;
  private readonly unsubscribeState: () => void;

  constructor(
    session: MediaPlaybackSession,
    clock: ClockSync,
    httpBase: string,
    getOptions: () => NativePlaybackOptions,
    corrector = new DriftCorrector(),
    onPlaybackError?: (code: 'audio_load_failed') => void,
  ) {
    this.session = session;
    this.clock = clock;
    this.httpBase = httpBase;
    this.getOptions = getOptions;
    this.corrector = corrector;
    this.onPlaybackError = onPlaybackError;
    this.unsubscribeState = this.session.state.subscribe(() => {
      if (this.disposed) return;
      const snap = this.session.state.getSnapshot();
      const activeRef = this.loadedTrackRef;
      if (snap.status === 'error' && activeRef && this.reportedErrorTrackRef !== activeRef) {
        this.reportedErrorTrackRef = activeRef;
        this.onPlaybackError?.('audio_load_failed');
      }
    });
  }

  setHttpBase(httpBase: string): void {
    this.httpBase = httpBase;
  }

  setVolume(volume: number): void {
    void this.session.setVolume({ volume: Math.max(0, Math.min(1, volume)) }).catch(() => {});
  }

  setMuted(muted: boolean): void {
    void this.session.setVolume({ muted }).catch(() => {});
  }

  syncCapabilities(): void {
    if (this.disposed || this.loadedTrackRef === null) return;
    const { canControl } = this.getOptions();
    if (canControl === this.loadedCanControl) return;
    this.loadedCanControl = canControl;
    void this.session.setMetadata({
      canNext: canControl,
      canSeek: canControl,
    }).catch(() => {});
  }

  get isPersonalPaused(): boolean {
    return this.personalPaused;
  }

  getPositionMs(): number {
    return estimateMediaPlaybackPosition(this.session.state.getSnapshot());
  }

  render(playback: Playback, forceSync = false): void {
    if (this.disposed) return;
    this.cancelStartTimer();

    const current = playback.current;
    const streamUrl = current?.stream_url
      ? resolveHttpUrl(this.httpBase, current.stream_url)
      : null;

    const initialIntents = this.corrector.onPlayback(playback, this.clock.serverNow());
    this.playback = playback;

    if (current === null || streamUrl === null) {
      if (this.loadedTrackRef !== null) {
        this.loadedTrackRef = null;
        this.loadedStreamUrl = null;
        this.reportedErrorTrackRef = null;
        void this.session.stop().catch(() => {});
      }
      return;
    }

    // Keep idle (no native notification or stream load) while entered paused before ever loading a track.
    if (this.personalPaused && this.loadedTrackRef === null) {
      return;
    }

    const mediaChanged = current.track_ref !== this.loadedTrackRef || streamUrl !== this.loadedStreamUrl;
    const { roomName, canControl, volume, muted } = this.getOptions();
    const artworkUrl = current.cover_url
      ? resolveHttpUrl(this.httpBase, current.cover_url)
      : null;
    const shouldBeMs = shouldBePositionMs(playback, this.clock.serverNow());

    if (shouldBeMs < 0) {
      if (mediaChanged) {
        this.loadedTrackRef = current.track_ref;
        this.loadedStreamUrl = streamUrl;
        this.loadedCanControl = canControl;
        this.reportedErrorTrackRef = null;
        void this.session.setTrack({
          trackId: current.track_ref,
          url: streamUrl,
          title: current.title,
          artist: current.artist,
          album: current.album ?? roomName,
          artworkUrl,
          durationMs: current.duration_ms,
          positionMs: 0,
          playing: false,
          playbackRate: playback.rate || 1,
          volume,
          muted,
          canNext: canControl,
          canPrevious: false,
          canSeek: canControl,
        }).catch(() => {});
      } else {
        void this.session.pause().catch(() => {});
      }

      if (playback.playing && !this.personalPaused) {
        const expectedTrackRef = current.track_ref;
        this.startTimer = setTimeout(
          () => this.startLeadPlayback(expectedTrackRef),
          -shouldBeMs,
        );
      }
      return;
    }

    const shouldPlay = playback.playing && !this.personalPaused;
    if (mediaChanged) {
      this.loadedTrackRef = current.track_ref;
      this.loadedStreamUrl = streamUrl;
      this.loadedCanControl = canControl;
      this.reportedErrorTrackRef = null;
      void this.session.setTrack({
        trackId: current.track_ref,
        url: streamUrl,
        title: current.title,
        artist: current.artist,
        album: current.album ?? roomName,
        artworkUrl,
        durationMs: current.duration_ms,
        positionMs: Math.max(0, shouldBeMs),
        playing: shouldPlay,
        playbackRate: playback.rate || 1,
        volume,
        muted,
        canNext: canControl,
        canPrevious: false,
        canSeek: canControl,
      }).catch(() => {});
      return;
    }

    if (canControl !== this.loadedCanControl) {
      this.loadedCanControl = canControl;
      void this.session.setMetadata({
        canNext: canControl,
        canSeek: canControl,
      }).catch(() => {});
    }

    if (shouldPlay) {
      const snap = this.session.state.getSnapshot();
      const needsSeek = forceSync || initialIntents.some((intent) => intent.type === 'seek');
      if (snap.status !== 'playing' && snap.status !== 'buffering') {
        void this.session.play(Math.max(0, shouldBeMs)).catch(() => {});
      } else if (needsSeek) {
        void this.session.seekTo(Math.max(0, shouldBeMs)).catch(() => {});
      }
    } else {
      const snap = this.session.state.getSnapshot();
      if (snap.status === 'playing' || snap.status === 'buffering') {
        void this.session.pause().catch(() => {});
      }
    }
  }

  tick(): void {
    if (this.disposed || this.personalPaused || this.loadedTrackRef === null) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const playback = this.playback;
    if (!playback || !playback.playing || !playback.current) return;
    const snap = this.session.state.getSnapshot();
    if (snap.status !== 'playing') return;

    const now = Date.now();
    if (this.driftPollInFlight || now - this.lastDriftPollAt < DRIFT_SAMPLE_INTERVAL_MS) return;
    this.lastDriftPollAt = now;
    this.driftPollInFlight = true;
    const expectedRef = playback.current.track_ref;
    void this.session
      .getState()
      .then((fresh) => {
        if (
          this.disposed ||
          this.personalPaused ||
          !fresh ||
          fresh.status !== 'playing' ||
          this.playback?.current?.track_ref !== expectedRef
        ) {
          return;
        }
        const intents = this.corrector.sample(fresh.positionMs, true, this.clock.serverNow());
        for (const intent of intents) {
          void this.session.seekTo(Math.max(0, intent.ms)).catch(() => {});
        }
      })
      .catch(() => {})
      .finally(() => {
        this.driftPollInFlight = false;
      });
  }

  pausePersonal(): void {
    if (this.personalPaused) return;
    this.personalPaused = true;
    this.cancelStartTimer();
    if (this.loadedTrackRef !== null) {
      void this.session.pause().catch(() => {});
    }
  }

  resumePersonal(): void {
    if (!this.personalPaused) return;
    this.personalPaused = false;
    const playback = this.playback;
    if (!playback || !playback.current) return;
    this.render(playback, true);
  }

  handleInterrupted(): void {
    this.personalPaused = true;
    this.cancelStartTimer();
    this.loadedTrackRef = null;
    this.loadedStreamUrl = null;
    this.reportedErrorTrackRef = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelStartTimer();
    this.unsubscribeState();
    this.corrector.reset();
    if (this.loadedTrackRef !== null) {
      void this.session.stop().catch(() => {});
    }
    this.playback = null;
    this.loadedTrackRef = null;
    this.loadedStreamUrl = null;
  }

  private startLeadPlayback(expectedTrackRef: string): void {
    this.startTimer = null;
    const playback = this.playback;
    const current = playback?.current;
    if (
      this.disposed ||
      this.personalPaused ||
      !playback ||
      !current ||
      current.track_ref !== expectedTrackRef ||
      !playback.playing
    ) {
      return;
    }
    const shouldBeMs = shouldBePositionMs(playback, this.clock.serverNow());
    const startAt = shouldBeMs > LEAD_START_TOLERANCE_MS ? shouldBeMs : 0;
    void this.session.play(startAt).catch(() => {});
  }

  private cancelStartTimer(): void {
    if (this.startTimer === null) return;
    clearTimeout(this.startTimer);
    this.startTimer = null;
  }
}
