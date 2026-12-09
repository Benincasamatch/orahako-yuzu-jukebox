import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  ResponsiveModal,
  ResponsiveModalBody,
  ResponsiveModalContent,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
  Spinner,
} from '@orahako/ui-primitives';
import { Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { resolveHttpUrl } from '../config';
import type { SearchTrackItem } from '../protocol/types';
import type { ViewProps } from '../views/props';
import { TrackRow } from './track-row';

export interface SimilarTarget {
  readonly provider: string;
  readonly trackId: string;
  readonly title: string;
}

interface SimilarTracksModalProps extends Pick<ViewProps, 't' | 'state' | 'ctrl'> {
  target: SimilarTarget | null;
  onClose: () => void;
  onEnqueue: (trackRef: string) => void;
}

/** Popup displaying real `/api/v1/providers/:provider/similar` recommendations with one-tap enqueue. */
export function SimilarTracksModal({ t, state, ctrl, target, onClose, onEnqueue }: SimilarTracksModalProps) {
  const [tracks, setTracks] = useState<SearchTrackItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!target) {
      setTracks([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setTracks([]);
    setLoading(true);
    void ctrl.similarTracks(target.provider, target.trackId)
      .then((items) => {
        if (!cancelled) setTracks(items);
      })
      .catch((error) => {
        if (!cancelled) toast.error(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [ctrl, target?.provider, target?.trackId]);

  const anyCover = tracks.some((item) => Boolean(item.cover_url));

  return (
    <ResponsiveModal open={target !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <ResponsiveModalContent className="flex max-h-[82dvh] min-w-0 flex-col overflow-hidden sm:max-w-lg" closeLabel={t('shellClose')}>
        <ResponsiveModalHeader>
          <ResponsiveModalTitle className="flex items-center gap-2 truncate">
            <Sparkles className="h-4 w-4 shrink-0 text-primary" />
            <span className="truncate">{t('libSimilar')}{target?.title ? ` · ${target.title}` : ''}</span>
          </ResponsiveModalTitle>
        </ResponsiveModalHeader>
        <ResponsiveModalBody className="min-h-0 flex-1 overflow-y-auto p-3">
          {loading ? (
            <div className="flex justify-center py-10">
              <Spinner className="h-5 w-5" />
            </div>
          ) : tracks.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon"><Sparkles className="h-5 w-5" /></EmptyMedia>
                <EmptyTitle>{t('libNoSearchResults')}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
              {tracks.map((track, index) => (
                <TrackRow
                  key={`${track.track_ref}:${index}`}
                  index={index + 1}
                  cover={track.cover_url ? resolveHttpUrl(state.serverUrl, track.cover_url) : undefined}
                  hideEmptyCover={!anyCover}
                  title={track.title}
                  artist={track.artist}
                  durationMs={track.duration_ms}
                  onOpen={() => onEnqueue(track.track_ref)}
                  onAdd={() => onEnqueue(track.track_ref)}
                  labels={{ add: t('shellAddToQueue') }}
                />
              ))}
            </div>
          )}
        </ResponsiveModalBody>
      </ResponsiveModalContent>
    </ResponsiveModal>
  );
}
