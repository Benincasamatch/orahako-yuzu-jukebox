import { Button } from '@orahako/ui-primitives';
import { Disc3, Heart, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatDurationMs } from '../config';

export interface TrackRowProps {
  index?: number;
  cover?: string;
  /** Hide the 40x40 artwork slot when `cover` is absent (e.g. providers without search covers). */
  hideEmptyCover?: boolean;
  title: string;
  artist: string;
  durationMs?: number;
  requester?: string;
  liked?: boolean;
  likeBusy?: boolean;
  selected?: boolean;
  onSelect?: (event: { meta: boolean; shift: boolean }) => void;
  /** Double click / Enter: add this one track to the queue. */
  onOpen?: () => void;
  onAdd?: () => void;
  addDisabled?: boolean;
  onLike?: () => void;
  trailing?: React.ReactNode;
  /** Label pair for the icon buttons; views pass the translated strings. */
  labels?: { add?: string; like?: string };
}

/**
 * One queueable track line shared by every list view. The row is the selection target;
 * the `+` and heart are siblings so they never toggle the selection.
 */
export function TrackRow({
  index,
  cover,
  hideEmptyCover = false,
  title,
  artist,
  durationMs,
  requester,
  liked = false,
  likeBusy = false,
  selected = false,
  onSelect,
  onOpen,
  onAdd,
  addDisabled = false,
  onLike,
  trailing,
  labels,
}: TrackRowProps) {
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => {
    setImgFailed(false);
  }, [cover]);
  const showImage = Boolean(cover && !imgFailed);
  const meta = [artist, durationMs ? formatDurationMs(durationMs) : '', requester ? `· ${requester}` : '']
    .filter(Boolean)
    .join(' · ');
  return (
    <div
      role="option"
      aria-selected={selected}
      data-track-row=""
      data-selected={selected ? '' : undefined}
      tabIndex={0}
      onClick={(event) => onSelect?.({ meta: event.metaKey || event.ctrlKey, shift: event.shiftKey })}
      onDoubleClick={() => onOpen?.()}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        onOpen?.();
      }}
      className={`flex min-w-0 cursor-default items-center gap-2.5 border-b border-border/50 px-3 py-2.5 last:border-b-0 hover:bg-muted/40 ${selected ? 'bg-primary/10' : ''}`}
    >
      {index !== undefined && (
        <span className="w-6 shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
          {String(index).padStart(2, '0')}
        </span>
      )}
      {(showImage || !hideEmptyCover) && (
        <div className="h-10 w-10 shrink-0 overflow-hidden rounded-md bg-muted">
          {showImage ? (
            <img
              src={cover}
              alt=""
              className="h-full w-full object-cover"
              loading="lazy"
              onError={() => setImgFailed(true)}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-muted-foreground">
              <Disc3 className="h-4 w-4" />
            </div>
          )}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-medium text-foreground">{title}</p>
        <p className="truncate text-[12px] text-muted-foreground">{meta}</p>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {onLike && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={labels?.like ?? 'Like'}
            aria-pressed={liked}
            disabled={likeBusy || liked}
            onClick={(event) => {
              event.stopPropagation();
              onLike();
            }}
          >
            <Heart className={`h-3.5 w-3.5 ${liked ? 'fill-current text-primary' : ''}`} />
          </Button>
        )}
        {onAdd && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={labels?.add ?? 'Add to queue'}
            disabled={addDisabled}
            onClick={(event) => {
              event.stopPropagation();
              onAdd();
            }}
          >
            <Plus className="h-4 w-4" />
          </Button>
        )}
        {trailing}
      </div>
    </div>
  );
}

export interface TrackCardProps {
  cover?: string;
  title: string;
  artist: string;
  subtitle?: string;
  onOpen?: () => void;
  onAdd?: () => void;
  addDisabled?: boolean;
  addLabel?: string;
}

/** Shelf / grid tile: 160px wide, cover on top, one optional queue action. */
export function TrackCard({ cover, title, artist, subtitle, onOpen, onAdd, addDisabled = false, addLabel }: TrackCardProps) {
  return (
    <div
      data-track-card=""
      role={onOpen ? 'button' : undefined}
      tabIndex={onOpen ? 0 : undefined}
      onClick={onOpen ? () => onOpen() : undefined}
      onKeyDown={onOpen ? (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onOpen();
      } : undefined}
      className={`group relative flex w-40 shrink-0 flex-col gap-1.5 rounded-xl p-1.5 text-left transition-colors hover:bg-muted/50 ${onOpen ? 'cursor-pointer focus-visible:outline-2 focus-visible:outline-primary' : ''}`}
    >
      <div className="aspect-square w-full overflow-hidden rounded-lg bg-muted">
        {cover ? (
          <img src={cover} alt="" className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground">
            <Disc3 className="h-8 w-8" />
          </div>
        )}
      </div>
      <p className="truncate text-[13px] font-medium text-foreground">{title}</p>
      <p className="truncate text-[12px] text-muted-foreground">{artist}</p>
      {subtitle && <p className="truncate text-[11px] text-muted-foreground">{subtitle}</p>}
      {onAdd && (
        <Button
          size="icon-sm"
          variant="secondary"
          aria-label={addLabel ?? 'Add to queue'}
          disabled={addDisabled}
          className="absolute right-2 top-2 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          onClick={(event) => {
            event.stopPropagation();
            onAdd();
          }}
        >
          <Plus className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  );
}
