import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Slider } from '@orahako/ui-primitives';
import { Disc3, ListMusic, Pause, Play, SkipForward, Volume2, VolumeX, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { formatDurationMs } from '../config';
import type { YuzuControllerActions, YuzuControllerState } from '../controller';
import { activeLineIndex } from '../player/lyrics';
import { LyricsPanel } from './lyrics-panel';

interface FullscreenPlayerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state: YuzuControllerState;
  controller: YuzuControllerActions;
  coverSrc: string;
  positionMs: number;
  volume: number;
  muted: boolean;
  t: (key: string) => string;
}

export function YuzuFullscreenPlayer({ open, onOpenChange, state, controller: ctrl, coverSrc, positionMs, volume, muted, t }: FullscreenPlayerProps) {
  const [showLyrics, setShowLyrics] = useState(true);
  const [seekDraft, setSeekDraft] = useState<number | null>(null);
  const track = state.playback?.current;
  const durationMs = track?.duration_ms ?? 0;
  useEffect(() => { setSeekDraft(null); }, [open, state.currentRoomId, track?.entry_id]);
  const displayedPosition = Math.max(0, Math.min(seekDraft ?? positionMs, durationMs));
  const control = Boolean(state.capabilities.controller);
  const perform = (operation: Promise<void>) => { void operation.catch((error) => toast.error(error instanceof Error ? error.message : String(error))); };
  const seek = (position: number) => perform(ctrl.seekRoom(position));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="yuzu-fullscreen-player">
        <header className="flex min-w-0 items-center justify-between gap-3">
          <DialogTitle className="truncate">{t('fullscreenPlayer')}</DialogTitle>
          <div className="flex shrink-0 gap-1">
            <Button variant="ghost" size="icon" aria-label={t('tabLyrics')} aria-pressed={showLyrics} className="md:hidden" onClick={() => setShowLyrics(!showLyrics)}><ListMusic /></Button>
            <Button variant="ghost" size="icon" aria-label={t('closePlayer')} onClick={() => onOpenChange(false)}><X /></Button>
          </div>
        </header>
        <DialogDescription className="sr-only">{track?.title ?? t('widgetEmptyTrack')}</DialogDescription>
        <div className="grid min-h-0 min-w-0 flex-1 gap-6 md:grid-cols-2 md:items-center">
          <div className={`min-h-0 min-w-0 flex-col items-center justify-center gap-4 ${showLyrics ? 'hidden md:flex' : 'flex'}`}>
            <div className="yuzu-fullscreen-cover flex shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-muted">
              {coverSrc ? <img src={coverSrc} alt={track?.title ?? ''} className="h-full w-full object-cover" /> : <Disc3 className="h-16 w-16 text-muted-foreground" />}
            </div>
            <div className="w-full min-w-0 text-center">
              <p className="break-words text-xl font-semibold">{track?.title ?? t('widgetEmptyTrack')}</p>
              <p className="break-words text-sm text-muted-foreground">{track?.artist ?? ''}</p>
            </div>
          </div>
          <div className={`h-full min-h-0 min-w-0 ${showLyrics ? 'block' : 'hidden md:block'}`}>
            <LyricsPanel lines={state.lyrics} activeIndex={activeLineIndex(state.lyrics, positionMs)} emptyText={t('lyricsEmpty')} followText={t('followLyrics')} large onSeek={control && track ? seek : undefined} />
          </div>
        </div>
        <footer className="flex shrink-0 flex-col gap-3">
          {showLyrics && <div className="min-w-0 text-center md:hidden"><p className="truncate font-semibold">{track?.title ?? t('widgetEmptyTrack')}</p><p className="truncate text-sm text-muted-foreground">{track?.artist ?? ''}</p></div>}
          <Slider value={[displayedPosition]} max={Math.max(durationMs, 1)} step={1000} disabled={!control || !track || durationMs <= 0} aria-label={t('playbackPosition')} onValueChange={(values) => { if (values[0] !== undefined) setSeekDraft(values[0]); }} onValueCommit={(values) => { setSeekDraft(null); if (values[0] !== undefined) seek(values[0]); }} onPointerCancel={() => setSeekDraft(null)} onBlur={() => setSeekDraft(null)} />
          <div className="flex justify-between text-xs tabular-nums text-muted-foreground"><span>{formatDurationMs(displayedPosition)}</span><span>{formatDurationMs(durationMs)}</span></div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button variant="secondary" aria-label={state.personalPaused ? t('personalResume') : t('personalPause')} disabled={!state.currentRoomId} onClick={() => ctrl.togglePersonalPause()}>{state.personalPaused ? <Play /> : <Pause />}<span>{state.personalPaused ? t('personalResume') : t('personalPause')}</span></Button>
            {control && track && <>
              <Button variant="outline" aria-label={state.playback?.playing ? t('roomPause') : t('roomResume')} onClick={() => perform(state.playback?.playing ? ctrl.pauseRoom() : ctrl.resumeRoom())}>{state.playback?.playing ? <Pause /> : <Play />}<span>{state.playback?.playing ? t('roomPause') : t('roomResume')}</span></Button>
              <Button variant="ghost" size="icon" aria-label={t('roomSkip')} onClick={() => perform(ctrl.skipRoom())}><SkipForward /></Button>
            </>}
            <Button variant="ghost" size="icon" aria-label={t('volume')} aria-pressed={muted} onClick={() => ctrl.setMuted(!muted)}>{muted ? <VolumeX /> : <Volume2 />}</Button>
            <div className="w-24"><Slider value={[Math.round(volume * 100)]} max={100} step={1} onValueChange={(values) => { if (values[0] !== undefined) ctrl.setVolume(values[0] / 100); }} /></div>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
