import type { MediaPlaybackSession, MediaPlaybackSnapshot, MediaPlaybackStatus } from '@orahako/sdk';
import { resolveHttpUrl } from '../config.ts';
import type { ClockSync } from '../protocol/clock';
import type { Playback } from '../protocol/types';
import {
  DriftCorrector,
  shouldBePositionMs,
} from './drift.ts';
import type { LyricLine } from './lyrics.ts';

const LEAD_START_TOLERANCE_MS = 150;
const SHORT_LEAD_IMMEDIATE_MS = 500;
const EMPTY_TRACK_STOP_DELAY_MS = 5_000;
const SEEK_ALIGN_TOLERANCE_MS = 150;
const DRIFT_SAMPLE_INTERVAL_MS = 5_000;
const SEEK_SETTLE_MS = 1_000;
const LYRIC_RETRY_DELAY_MS = 800;
const LYRIC_PROVIDER_ID = 'community.yuzu-jukebox';

function formatLrcTimestamp(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const minutes = Math.floor(clamped / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1_000);
  const millis = clamped % 1_000;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

export function buildLyricInfoExtra(
  track: { readonly trackId: string; readonly title: string; readonly artist: string; readonly album?: string },
  lines: readonly LyricLine[],
): string | null {
  const timedLines = lines.filter((line) => Number.isFinite(line.timeMs) && line.text.trim().length > 0);
  if (timedLines.length === 0) return null;

  const lyric = timedLines
    .map((line) => `[${formatLrcTimestamp(line.timeMs)}]${line.text.trim()}`)
    .join('\n');
  const translationLines = timedLines.filter(
    (line) => typeof line.translation === 'string' && line.translation.trim().length > 0,
  );
  const translationLyric = translationLines.length > 0
    ? translationLines
      .map((line) => `[${formatLrcTimestamp(line.timeMs)}]${line.translation!.trim()}`)
      .join('\n')
    : undefined;

  return JSON.stringify({
    songName: track.title,
    artist: track.artist,
    ...(track.album ? { album: track.album } : {}),
    songId: track.trackId,
    lyricType: 0,
    lyric,
    ...(translationLyric ? { translationLyric } : {}),
    provider: LYRIC_PROVIDER_ID,
    noLyric: false,
  });
}

function estimatePlaybackPosition(snapshot: MediaPlaybackSnapshot, nowMs = Date.now()): number {
  if (snapshot.status !== 'playing' || snapshot.updatedAtMs <= 0) {
    return snapshot.positionMs;
  }
  const elapsedMs = Math.max(0, nowMs - snapshot.updatedAtMs) * snapshot.playbackRate;
  const estimated = snapshot.positionMs + elapsedMs;
  return snapshot.durationMs > 0 ? Math.min(snapshot.durationMs, estimated) : estimated;
}

export interface NativePlaybackOptions {
  readonly roomName: string;
  readonly canControl: boolean;
  readonly volume: number;
  readonly muted: boolean;
  readonly playbackOffsetMs: number;
}

export class NativeAudioRenderer {
  private httpBase: string;
  private playback: Playback | null = null;
  private loadedTrackRef: string | null = null;
  private loadedStreamUrl: string | null = null;
  private loadedCanControl = false;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private emptyStopTimer: ReturnType<typeof setTimeout> | null = null;
  private lyricRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private personalPaused = false;
  private disposed = false;
  private lastDriftPollAt = 0;
  private driftPollInFlight = false;
  private reportedErrorTrackRef: string | null = null;
  private lyricsTrackRef: string | null = null;
  private lyricLines: readonly LyricLine[] | null = null;
  private pendingPlayingAlignRef: string | null = null;
  private lastSeekAt = 0;
  private lastNativeStatus: MediaPlaybackStatus | null = null;

  private readonly session: MediaPlaybackSession;
  private readonly clock: ClockSync;
  private readonly corrector: DriftCorrector;
  private readonly getOptions: () => NativePlaybackOptions;
  private readonly onPlaybackError?: (code: 'audio_load_failed') => void;
  private readonly onEnded?: () => void;
  private readonly unsubscribeState: () => void;

  constructor(
    session: MediaPlaybackSession,
    clock: ClockSync,
    httpBase: string,
    getOptions: () => NativePlaybackOptions,
    corrector = new DriftCorrector(),
    onPlaybackError?: (code: 'audio_load_failed') => void,
    onEnded?: () => void,
  ) {
    this.session = session;
    this.clock = clock;
    this.httpBase = httpBase;
    this.getOptions = getOptions;
    this.corrector = corrector;
    this.onPlaybackError = onPlaybackError;
    this.onEnded = onEnded;
    this.unsubscribeState = this.session.state.subscribe(() => {
      if (this.disposed) return;
      const snap = this.session.state.getSnapshot();
      const activeRef = this.loadedTrackRef;
      const previousStatus = this.lastNativeStatus;
      this.lastNativeStatus = snap.status;
      if (snap.status === 'error' && activeRef && this.reportedErrorTrackRef !== activeRef) {
        this.reportedErrorTrackRef = activeRef;
        this.onPlaybackError?.('audio_load_failed');
      }
      if (snap.status === 'ended' && activeRef && previousStatus !== 'ended') {
        this.onEnded?.();
      }
      if (snap.status === 'playing' && activeRef && this.pendingPlayingAlignRef === activeRef) {
        this.pendingPlayingAlignRef = null;
        this.alignPlayingPosition(activeRef, snap);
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
      canSeek: false,
    }).catch(() => {});
  }

  /** Updates cached LRC metadata and pushes `extras.lyricInfo` to supported Android lock-screen/status-bar consumers. */
  setLyrics(trackRef: string, lines: readonly LyricLine[]): void {
    if (this.disposed || !trackRef) return;
    this.lyricsTrackRef = trackRef;
    this.lyricLines = lines;
    if (this.loadedTrackRef !== trackRef) return;
    const current = this.playback?.current;
    if (!current || current.track_ref !== trackRef) return;
    this.cancelLyricRetryTimer();
    const { roomName } = this.getOptions();
    const lyricInfo = buildLyricInfoExtra(
      { trackId: trackRef, title: current.title, artist: current.artist, album: current.album ?? roomName },
      lines,
    );
    const push = () => {
      void this.session.setMetadata({
        trackId: trackRef,
        extras: { lyricInfo },
      }).catch(() => {});
    };
    push();
    // ColorOS SystemUI debounce window can swallow the first submission; retry once idempotently.
    if (lyricInfo !== null) {
      this.lyricRetryTimer = setTimeout(() => {
        this.lyricRetryTimer = null;
        if (this.disposed || this.loadedTrackRef !== trackRef) return;
        push();
      }, LYRIC_RETRY_DELAY_MS);
    }
  }

  get isPersonalPaused(): boolean {
    return this.personalPaused;
  }

  getPositionMs(): number {
    return estimatePlaybackPosition(this.session.state.getSnapshot());
  }

  render(playback: Playback, forceSync = false): void {
    if (this.disposed) return;
    this.cancelStartTimer();
    if (forceSync) {
      this.corrector.resetBaseline();
    }

    const current = playback.current;
    const streamUrl = current?.stream_url
      ? resolveHttpUrl(this.httpBase, current.stream_url)
      : null;

    const timelineChanged = this.playback !== null && (
      this.playback.updated_at !== playback.updated_at ||
      this.playback.position_ms !== playback.position_ms ||
      this.playback.playing !== playback.playing ||
      this.playback.rate !== playback.rate
    );
    const offsetMs = this.getOptions().playbackOffsetMs;
    const calibrated = offsetMs === 0 ? playback : { ...playback, position_ms: playback.position_ms + offsetMs };
    const initialIntents = this.corrector.onPlayback(calibrated, this.clock.serverNow());
    this.playback = playback;

    if (current === null || streamUrl === null) {
      if (this.loadedTrackRef !== null) {
        if (this.personalPaused) {
          this.stopLoadedTrack();
        } else if (this.emptyStopTimer === null) {
          // Defer stopping the native foreground session briefly across transient
          // empty-track gaps so Android 12+ doesn't reject background FGS restart
          // when the next track arrives moments later.
          this.emptyStopTimer = setTimeout(() => {
            this.emptyStopTimer = null;
            if (!this.disposed && (this.playback?.current === null || !this.playback?.current?.stream_url)) {
              this.stopLoadedTrack();
            }
          }, EMPTY_TRACK_STOP_DELAY_MS);
        }
      }
      return;
    }

    this.cancelEmptyStopTimer();

    // Keep idle (no native notification or stream load) while entered paused before ever loading a track.
    if (this.personalPaused && this.loadedTrackRef === null) {
      return;
    }

    const mediaChanged = current.track_ref !== this.loadedTrackRef || streamUrl !== this.loadedStreamUrl;
    if (this.lyricsTrackRef !== null && this.lyricsTrackRef !== current.track_ref) {
      this.cancelLyricRetryTimer();
      this.lyricsTrackRef = null;
      this.lyricLines = null;
    }
    const { canControl } = this.getOptions();
    const shouldBeMs = this.targetPositionMs(playback);

    if (shouldBeMs < 0) {
      const shouldPlay = playback.playing && !this.personalPaused;
      if (shouldPlay && -shouldBeMs <= SHORT_LEAD_IMMEDIATE_MS) {
        if (mediaChanged) {
          this.loadTrack(playback, streamUrl, 0, true);
        } else {
          const snap = this.session.state.getSnapshot();
          if (snap.status !== 'playing' && snap.status !== 'buffering') {
            void this.session.play(0).catch(() => {});
          }
        }
        return;
      }

      if (mediaChanged) {
        this.loadTrack(playback, streamUrl, 0, false);
      } else {
        void this.session.pause().catch(() => {});
      }

      if (shouldPlay) {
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
      this.loadTrack(playback, streamUrl, Math.max(0, shouldBeMs), shouldPlay);
      return;
    }

    if (canControl !== this.loadedCanControl) {
      this.loadedCanControl = canControl;
      void this.session.setMetadata({
        canNext: canControl,
        canSeek: false,
      }).catch(() => {});
    }

    if (shouldPlay) {
      const snap = this.session.state.getSnapshot();
      const actualMs = estimatePlaybackPosition(snap);
      const drifted = Math.abs(actualMs - shouldBeMs) > SEEK_ALIGN_TOLERANCE_MS;
      const needsSeek = forceSync || (timelineChanged && drifted) || initialIntents.some((intent) => intent.type === 'seek');
      if (snap.status !== 'playing' && snap.status !== 'buffering') {
        void this.session.play(Math.max(0, shouldBeMs)).catch(() => {});
      } else if (needsSeek && snap.status === 'playing') {
        this.lastSeekAt = Date.now();
        void this.session.seekTo(Math.max(0, shouldBeMs)).catch(() => {});
      } else if (needsSeek) {
        this.pendingPlayingAlignRef = current.track_ref;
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
    const playback = this.playback;
    if (!playback || !playback.playing || !playback.current) return;
    const snap = this.session.state.getSnapshot();
    if (snap.status !== 'playing') return;

    const now = Date.now();
    if (
      this.driftPollInFlight ||
      now - this.lastDriftPollAt < DRIFT_SAMPLE_INTERVAL_MS ||
      now - this.lastSeekAt < SEEK_SETTLE_MS
    ) return;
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
        const sampledPositionMs = estimatePlaybackPosition(fresh);
        const intents = this.corrector.sample(sampledPositionMs, true, this.clock.serverNow());
        for (const intent of intents) {
          this.lastSeekAt = Date.now();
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
    this.cancelEmptyStopTimer();
    this.cancelLyricRetryTimer();
    this.loadedTrackRef = null;
    this.loadedStreamUrl = null;
    this.reportedErrorTrackRef = null;
    this.lyricsTrackRef = null;
    this.lyricLines = null;
    this.pendingPlayingAlignRef = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelStartTimer();
    this.cancelEmptyStopTimer();
    this.cancelLyricRetryTimer();
    this.unsubscribeState();
    this.corrector.reset();
    if (this.loadedTrackRef !== null) {
      void this.session.stop().catch(() => {});
    }
    this.playback = null;
    this.loadedTrackRef = null;
    this.loadedStreamUrl = null;
    this.lyricsTrackRef = null;
    this.lyricLines = null;
    this.pendingPlayingAlignRef = null;
    this.lastNativeStatus = null;
  }

  private alignPlayingPosition(expectedTrackRef: string, snap = this.session.state.getSnapshot()): void {
    const playback = this.playback;
    if (
      this.disposed ||
      this.personalPaused ||
      !playback?.playing ||
      playback.current?.track_ref !== expectedTrackRef ||
      snap.status !== 'playing'
    ) {
      return;
    }
    const shouldBeMs = this.targetPositionMs(playback);
    if (shouldBeMs < 0) {
      this.cancelStartTimer();
      this.startTimer = setTimeout(() => {
        this.startTimer = null;
        this.alignPlayingPosition(expectedTrackRef);
      }, -shouldBeMs);
      return;
    }
    const actualMs = estimatePlaybackPosition(snap);
    if (Math.abs(actualMs - shouldBeMs) > SEEK_ALIGN_TOLERANCE_MS) {
      this.corrector.resetBaseline();
      this.lastSeekAt = Date.now();
      void this.session.seekTo(Math.max(0, shouldBeMs)).catch(() => {});
    }
  }

  private targetPositionMs(playback: Playback): number {
    return shouldBePositionMs(playback, this.clock.serverNow()) + this.getOptions().playbackOffsetMs;
  }

  private loadTrack(playback: Playback, streamUrl: string, positionMs: number, playing: boolean): void {
    const current = playback.current;
    if (!current) return;
    const { roomName, canControl, volume, muted } = this.getOptions();
    const album = current.album ?? roomName;
    const artworkUrl = current.cover_url ? resolveHttpUrl(this.httpBase, current.cover_url) : null;
    const lyricInfo = this.lyricsTrackRef === current.track_ref && this.lyricLines
      ? buildLyricInfoExtra({ trackId: current.track_ref, title: current.title, artist: current.artist, album }, this.lyricLines)
      : null;

    this.loadedTrackRef = current.track_ref;
    this.loadedStreamUrl = streamUrl;
    this.loadedCanControl = canControl;
    this.reportedErrorTrackRef = null;
    this.pendingPlayingAlignRef = current.track_ref;
    this.lastDriftPollAt = 0;

    void this.session.setTrack({
      trackId: current.track_ref,
      url: streamUrl,
      title: current.title,
      artist: current.artist,
      album,
      artworkUrl,
      durationMs: current.duration_ms,
      positionMs,
      playing,
      playbackRate: playback.rate || 1,
      volume,
      muted,
      canNext: canControl,
      canPrevious: false,
      canSeek: false,
      extras: { lyricInfo },
    }).catch(() => {});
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
    const shouldBeMs = this.targetPositionMs(playback);
    const startAt = shouldBeMs > LEAD_START_TOLERANCE_MS ? shouldBeMs : 0;
    void this.session.play(startAt).catch(() => {});
  }

  private stopLoadedTrack(): void {
    this.cancelEmptyStopTimer();
    this.cancelLyricRetryTimer();
    if (this.loadedTrackRef === null) return;
    this.loadedTrackRef = null;
    this.loadedStreamUrl = null;
    this.reportedErrorTrackRef = null;
    this.lyricsTrackRef = null;
    this.lyricLines = null;
    this.pendingPlayingAlignRef = null;
    void this.session.stop().catch(() => {});
  }

  private cancelStartTimer(): void {
    if (this.startTimer === null) return;
    clearTimeout(this.startTimer);
    this.startTimer = null;
  }

  private cancelEmptyStopTimer(): void {
    if (this.emptyStopTimer === null) return;
    clearTimeout(this.emptyStopTimer);
    this.emptyStopTimer = null;
  }

  private cancelLyricRetryTimer(): void {
    if (this.lyricRetryTimer === null) return;
    clearTimeout(this.lyricRetryTimer);
    this.lyricRetryTimer = null;
  }
}
