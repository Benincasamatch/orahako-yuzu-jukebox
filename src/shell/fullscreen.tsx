import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@orahako/ui-primitives';
import { Disc3, ListMusic, Pause, Play, Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import { activeLineIndex } from '../player/lyrics';
import { LyricsPanel } from '../pages/lyrics-panel';
import type { ViewProps } from '../views/props';

interface FullscreenProps extends Pick<ViewProps, 't' | 'state' | 'ctrl'> {
  open: boolean;
  onClose: () => void;
  positionMs: number;
  coverSrc: string;
  onOpenArtist: (name: string) => void;
  onOpenSimilar: (name: string) => void;
}

/**
 * Fullscreen player: a display surface, not a transport. Desktop shows artwork and lyrics with no
 * playback controls (the player bar keeps them); mobile offers only the personal pause and a
 * cover/lyrics switch. Lyrics never seek, matching the reference client.
 */
export function Fullscreen({ open, onClose, t, state, ctrl, positionMs, coverSrc, onOpenArtist, onOpenSimilar }: FullscreenProps) {
  const [showLyrics, setShowLyrics] = useState(true);
  const track = state.playback?.current ?? null;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent showCloseButton={false} className="yuzu-fullscreen-player">
        <header className="flex min-w-0 items-center justify-between gap-3">
          <DialogTitle className="truncate">{t('fullscreenPlayer')}</DialogTitle>
          <div className="flex shrink-0 gap-1">
            {state.currentRoomId && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={state.personalPaused ? t('personalResume') : t('personalPause')}
                onClick={() => ctrl.togglePersonalPause()}
                className="md:hidden"
              >
                {state.personalPaused ? <Play /> : <Pause />}
              </Button>
            )}
            <Button variant="ghost" size="icon" aria-label={t('tabLyrics')} aria-pressed={showLyrics} className="md:hidden" onClick={() => setShowLyrics(!showLyrics)}>
              <ListMusic />
            </Button>
            <Button variant="ghost" size="icon" aria-label={t('closePlayer')} onClick={onClose}>
              <X />
            </Button>
          </div>
        </header>
        <DialogDescription className="sr-only">{track?.title ?? t('widgetEmptyTrack')}</DialogDescription>

        <div className="grid min-h-0 min-w-0 flex-1 gap-6 md:grid-cols-2 md:items-center">
          <div className={`min-h-0 min-w-0 flex-col items-center justify-center gap-4 ${showLyrics ? 'hidden md:flex' : 'flex'}`}>
            <button type="button" className="yuzu-fullscreen-cover flex shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-muted" onClick={() => { if (!showLyrics) setShowLyrics(true); }} aria-label={t('tabLyrics')}>
              {coverSrc ? <img src={coverSrc} alt={track?.title ?? ''} className="h-full w-full object-cover" /> : <Disc3 className="h-16 w-16 text-muted-foreground" />}
            </button>
            <div className="w-full min-w-0 text-center">
              <p className="break-words text-xl font-semibold">{track?.title ?? t('widgetEmptyTrack')}</p>
              {track ? (
                <>
                  <button type="button" className="break-words text-sm text-muted-foreground hover:text-foreground hover:underline" onClick={() => onOpenArtist(track.artist)}>{track.artist}</button>
                  <p className="break-words text-[11px] text-muted-foreground">
                    {(track.requester_name || track.requested_by) && <span>{track.requester_name || track.requested_by} · </span>}
                    <button type="button" className="inline-flex items-center gap-1 underline-offset-2 hover:text-foreground hover:underline" onClick={() => onOpenSimilar(track.artist)}>
                      <Sparkles className="h-3 w-3" />{t('libSimilar')}
                    </button>
                  </p>
                </>
              ) : null}
            </div>
          </div>
          <div className={`h-full min-h-0 min-w-0 ${showLyrics ? 'block' : 'hidden md:block'}`} onClick={() => { if (showLyrics) setShowLyrics(false); }}>
            <LyricsPanel lines={state.lyrics} activeIndex={activeLineIndex(state.lyrics, positionMs)} emptyText={t('lyricsEmpty')} followText={t('followLyrics')} large />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
