import { Button, Empty, EmptyHeader, EmptyMedia, EmptyTitle, Spinner } from '@orahako/ui-primitives';
import { ArrowLeft, Radio } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { resolveHttpUrl } from '../config';
import { TrackRow } from '../components/track-row';
import type { SearchTrackItem } from '../protocol/types';
import { EnqueueFab } from './enqueue-fab';
import type { ViewProps } from './props';
import { YuzuRadioPlayButton } from './radio-button';
import { useEnqueue } from './use-enqueue';

const COLLECTION_PAGE_SIZE = 50;

export function CollectionView({ t, state, ctrl, route, back, onNeedRoom }: ViewProps) {
  const source = route.detail?.kind === 'source' ? route.detail.source : '';
  const [tracks, setTracks] = useState<SearchTrackItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const enqueue = useEnqueue({ ctrl, canAdd: Boolean(state.currentRoomId), onNeedRoom });
  const catalogItem = state.radioCatalog.find((item) => item.source === source);

  useEffect(() => {
    if (!source) return;
    let cancelled = false;
    setTracks([]);
    setHasMore(false);
    setLoading(true);
    void ctrl.radioTracks(source, { offset: 0, limit: COLLECTION_PAGE_SIZE })
      .then((next) => {
        if (cancelled) return;
        setTracks(next);
        setHasMore(next.length === COLLECTION_PAGE_SIZE);
      })
      .catch((error) => {
        if (!cancelled) toast.error(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ctrl, source, state.serverUrl]);

  const refs = tracks.map((track) => track.track_ref);
  useEffect(() => {
    enqueue.setRows(refs);
  }, [enqueue.setRows, refs.join('\u0000')]);

  const loadMore = async () => {
    if (!hasMore || loading) return;
    setLoading(true);
    try {
      const next = await ctrl.radioTracks(source, { offset: tracks.length, limit: COLLECTION_PAGE_SIZE });
      setTracks((current) => [...current, ...next]);
      setHasMore(next.length === COLLECTION_PAGE_SIZE);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="flex min-w-0 flex-col gap-3"
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
          event.preventDefault();
          enqueue.selectAll(refs);
        }
        if (event.key === 'Escape') enqueue.clear();
      }}
    >
      <header className="flex min-w-0 flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={back}><ArrowLeft className="mr-1 h-4 w-4" />{t('shellBack')}</Button>
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-base font-semibold text-foreground">{catalogItem?.name ?? source}</h2>
          {catalogItem?.description && <p className="break-words text-[13px] text-muted-foreground">{catalogItem.description}</p>}
        </div>
        <YuzuRadioPlayButton source={source} state={state} ctrl={ctrl} t={t} onNeedRoom={onNeedRoom} />
      </header>

      {loading && tracks.length === 0 ? (
        <Spinner className="mx-auto my-6 h-5 w-5" />
      ) : tracks.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon"><Radio className="h-6 w-6" /></EmptyMedia>
            <EmptyTitle>{t('libNoSearchResults')}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <div role="listbox" aria-multiselectable className="overflow-hidden rounded-xl border border-border">
          {tracks.map((track, index) => (
            <TrackRow
              key={`${track.track_ref}:${index}`}
              index={index + 1}
              cover={track.cover_url ? resolveHttpUrl(state.serverUrl, track.cover_url) : undefined}
              title={track.title}
              artist={track.artist}
              durationMs={track.duration_ms}
              selected={enqueue.selected.has(track.track_ref)}
              onSelect={(event) => enqueue.onSelect(track.track_ref, event)}
              onOpen={() => enqueue.enqueue(track.track_ref)}
              onAdd={() => enqueue.enqueue(track.track_ref)}
              labels={{ add: t('shellAddToQueue') }}
            />
          ))}
        </div>
      )}

      {hasMore && (
        <Button variant="outline" disabled={loading} onClick={() => void loadMore()}>
          {loading && <Spinner className="mr-2 h-4 w-4" />}
          {t('shellLoadMore')}
        </Button>
      )}

      <EnqueueFab
        count={enqueue.selected.size}
        label={t('shellAddToQueueCount', { count: enqueue.selected.size })}
        pending={enqueue.pending}
        onClick={() => void enqueue.submit()}
      />
    </div>
  );
}
