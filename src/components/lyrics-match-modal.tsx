import {
  Badge,
  Button,
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  FilterChips,
  Input,
  ResponsiveModal,
  ResponsiveModalBody,
  ResponsiveModalContent,
  ResponsiveModalDescription,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
  Spinner,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@orahako/ui-primitives';
import {
  Check,
  Clock,
  Eye,
  EyeOff,
  FileText,
  Music,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { formatDurationMs, resolveCurrentCoverUrl } from '../config';
import type { YuzuControllerActions } from '../controller';
import type { YuzuDictionary } from '../i18n';
import {
  clampLyricsOffsetMs,
  formatLyricsOffsetMs,
  hasValidLrcTimestamp,
  LYRICS_OFFSET_MS,
  MAX_CUSTOM_LRC_BYTES,
  parseLrc,
  utf8ByteLength,
  type LyricLine,
} from '../player/lyrics';
import type { LyricsCandidate, LyricsMeta, LyricsResponse } from '../protocol/types';
import { CoverImage } from './cover-image';

export interface LyricsEditTarget {
  readonly trackRef: string;
  readonly title: string;
  readonly artist: string;
  readonly durationMs?: number;
}

type ModalT = (key: keyof YuzuDictionary['zh'], params?: Record<string, string>) => string;

interface LyricsMatchModalProps {
  open: boolean;
  onClose: () => void;
  target: LyricsEditTarget | null;
  t: ModalT;
  serverUrl: string;
  ctrl: YuzuControllerActions;
  initialMeta?: LyricsMeta | null;
  initialRaw?: { lrc: string; tlrc: string } | null;
  onUpdated?: (res: LyricsResponse | null) => void;
}

interface PreviewEntry {
  loading: boolean;
  lines?: LyricLine[];
  error?: string;
}

const OFFSET_STEPS_MS = [-1_000, -500, -100, 100, 500, 1_000] as const;

export function lyricsSourceLabel(t: ModalT, source?: string): string {
  switch (source) {
    case 'auto':
      return t('lyricsSourceAuto');
    case 'manual':
      return t('lyricsSourceManual');
    case 'custom':
      return t('lyricsSourceCustom');
    case 'none':
      return t('lyricsSourceNone');
    case 'unmatched':
      return t('lyricsSourceUnmatched');
    case 'miss':
      return t('lyricsSourceMiss');
    default:
      return source || '';
  }
}

function formatDurationDelta(targetMs: number | undefined, candidateMs: number): { label: string; large: boolean } | null {
  if (!targetMs || targetMs <= 0 || candidateMs <= 0) return null;
  const diffSec = Math.round((candidateMs - targetMs) / 1_000);
  if (Math.abs(diffSec) < 2) return null;
  const sign = diffSec > 0 ? '+' : '-';
  return { label: `${sign}${Math.abs(diffSec)}s`, large: Math.abs(diffSec) > 15 };
}

export function LyricsMatchModal({
  open,
  onClose,
  target,
  t,
  serverUrl,
  ctrl,
  initialMeta,
  initialRaw,
  onUpdated,
}: LyricsMatchModalProps) {
  const [tab, setTab] = useState<'search' | 'offset' | 'custom'>('search');
  const [meta, setMeta] = useState<LyricsMeta | null>(initialMeta ?? null);
  const [raw, setRaw] = useState<{ lrc: string; tlrc: string } | null>(initialRaw ?? null);
  const [query, setQuery] = useState('');
  const [provider, setProvider] = useState('all');
  const [providers, setProviders] = useState<string[]>([]);
  const [candidates, setCandidates] = useState<LyricsCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [busyAction, setBusyAction] = useState('');

  const [expandedPreview, setExpandedPreview] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Record<string, PreviewEntry>>({});

  const [offsetInput, setOffsetInput] = useState('0');
  const [customLrc, setCustomLrc] = useState('');
  const [customTlrc, setCustomTlrc] = useState('');
  const [customOffsetInput, setCustomOffsetInput] = useState('0');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchSeqRef = useRef(0);

  const trackRef = target?.trackRef ?? '';

  // Sync live metadata when editing the currently playing track.
  useEffect(() => {
    if (!open || !target) return;
    if (initialMeta !== undefined) {
      setMeta(initialMeta);
      setOffsetInput(String(initialMeta?.offset_ms ?? 0));
      setCustomOffsetInput(String(initialMeta?.offset_ms ?? 0));
    }
  }, [open, target?.trackRef, initialMeta]);

  useEffect(() => {
    if (!open || !target) return;
    if (initialRaw !== undefined) {
      setRaw(initialRaw);
    }
  }, [open, target?.trackRef, initialRaw]);

  const runSearch = useCallback(async (opts: { q?: string; trackRef?: string; provider?: string }) => {
    const seq = ++searchSeqRef.current;
    setSearching(true);
    try {
      const res = await ctrl.searchLyrics({
        q: opts.q,
        trackRef: opts.trackRef,
        provider: opts.provider && opts.provider !== 'all' ? opts.provider : 'all',
        limit: 15,
      });
      if (seq !== searchSeqRef.current) return;
      setProviders(res.providers);
      setCandidates(res.candidates);
      if (res.query && !opts.q) {
        setQuery(res.query);
      }
    } catch (error) {
      if (seq !== searchSeqRef.current) return;
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      if (seq === searchSeqRef.current) setSearching(false);
    }
  }, [ctrl]);

  // Reset modal session state and trigger initial lookup when target opens/changes.
  useEffect(() => {
    if (!open || !target) return;
    let cancelled = false;
    setTab('search');
    setProvider('all');
    setCandidates([]);
    setExpandedPreview(null);
    setPreviews({});
    setBusyAction('');
    const initialOffset = initialMeta?.offset_ms ?? 0;
    setOffsetInput(String(initialOffset));
    setCustomOffsetInput(String(initialOffset));
    setCustomLrc(initialMeta?.source === 'custom' && initialRaw?.lrc ? initialRaw.lrc : '');
    setCustomTlrc(initialMeta?.source === 'custom' && initialRaw?.tlrc ? initialRaw.tlrc : '');

    const suggested = initialMeta?.suggested_query?.trim() ?? '';
    setQuery(suggested);
    void runSearch(suggested ? { q: suggested, provider: 'all' } : { trackRef: target.trackRef, provider: 'all' });

    if (initialMeta === undefined) {
      void ctrl.getTrackLyrics(target.trackRef)
        .then((res) => {
          if (cancelled) return;
          const nextMeta = res.meta ?? null;
          const hasLrc = res.type !== 'none' && Boolean(res.lrc?.trim());
          const nextRaw = hasLrc ? { lrc: res.lrc!, tlrc: res.tlrc ?? '' } : null;
          setMeta(nextMeta);
          setRaw(nextRaw);
          setOffsetInput(String(nextMeta?.offset_ms ?? 0));
          setCustomOffsetInput(String(nextMeta?.offset_ms ?? 0));
          if (nextMeta?.source === 'custom' && nextRaw) {
            setCustomLrc(nextRaw.lrc);
            setCustomTlrc(nextRaw.tlrc);
          }
          if (nextMeta?.suggested_query) {
            setQuery((prev) => prev || nextMeta.suggested_query!);
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
      searchSeqRef.current += 1;
    };
  }, [open, trackRef]);

  const applyMutationResult = (res: LyricsResponse | null) => {
    if (res) {
      const nextMeta = res.meta ?? null;
      const hasLrc = res.type !== 'none' && Boolean(res.lrc?.trim());
      const nextRaw = hasLrc ? { lrc: res.lrc!, tlrc: res.tlrc ?? '' } : null;
      setMeta(nextMeta);
      setRaw(nextRaw);
      setOffsetInput(String(nextMeta?.offset_ms ?? 0));
      setCustomOffsetInput(String(nextMeta?.offset_ms ?? 0));
    } else {
      setMeta(null);
      setRaw(null);
      setOffsetInput('0');
      setCustomOffsetInput('0');
    }
    onUpdated?.(res);
  };

  const handleTogglePreview = async (candidateRef: string) => {
    if (expandedPreview === candidateRef) {
      setExpandedPreview(null);
      return;
    }
    setExpandedPreview(candidateRef);
    const existing = previews[candidateRef];
    if (existing && (existing.loading || existing.lines)) return;

    setPreviews((prev) => ({ ...prev, [candidateRef]: { loading: true } }));
    try {
      const res = await ctrl.getTrackLyrics(candidateRef);
      const lines = res.type !== 'none' && res.lrc ? parseLrc(res.lrc, res.tlrc) : [];
      setPreviews((prev) => ({ ...prev, [candidateRef]: { loading: false, lines } }));
    } catch (error) {
      setPreviews((prev) => ({
        ...prev,
        [candidateRef]: { loading: false, error: error instanceof Error ? error.message : String(error) },
      }));
    }
  };

  const handleBind = async (candidate: LyricsCandidate) => {
    if (!target || busyAction) return;
    setBusyAction(`bind:${candidate.track_ref}`);
    try {
      const res = await ctrl.bindLyrics(target.trackRef, candidate.track_ref, 0);
      applyMutationResult(res);
      toast.success(t('lyricsBindSuccess'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction('');
    }
  };

  const handleRematch = async () => {
    if (!target || busyAction) return;
    setBusyAction('rematch');
    try {
      const res = await ctrl.resetLyrics(target.trackRef, true);
      applyMutationResult(res);
      if (res && res.type !== 'none' && res.lrc) {
        toast.success(t('lyricsRematchSuccess'));
      } else {
        toast.info(t('lyricsRematchMiss'));
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction('');
    }
  };

  const handleMarkNone = async () => {
    if (!target || busyAction) return;
    setBusyAction('none');
    try {
      const res = await ctrl.markNoLyrics(target.trackRef);
      applyMutationResult(res);
      toast.success(t('lyricsMarkedNone'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction('');
    }
  };

  const handleClearMapping = async () => {
    if (!target || busyAction) return;
    setBusyAction('clear');
    try {
      await ctrl.resetLyrics(target.trackRef, false);
      applyMutationResult(null);
      toast.success(t('lyricsCleared'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction('');
    }
  };

  const parseOffsetOrToast = (text: string): number | null => {
    const numeric = Number(text.trim() === '' ? '0' : text.trim());
    if (!Number.isFinite(numeric) || numeric < LYRICS_OFFSET_MS.min || numeric > LYRICS_OFFSET_MS.max) {
      toast.error(t('lyricsOffsetInvalid'));
      return null;
    }
    return Math.round(numeric);
  };

  const handleApplyOffset = async (nextMs?: number) => {
    if (!target || busyAction) return;
    const parsed = nextMs !== undefined ? clampLyricsOffsetMs(nextMs) : parseOffsetOrToast(offsetInput);
    if (parsed === null) return;
    setOffsetInput(String(parsed));
    setBusyAction('offset');
    try {
      const res = await ctrl.setLyricsOffset(target.trackRef, parsed);
      applyMutationResult(res);
      toast.success(t('lyricsOffsetApplied'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction('');
    }
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      if (utf8ByteLength(text) > MAX_CUSTOM_LRC_BYTES) {
        toast.error(t('lyricsCustomTooLarge'));
        return;
      }
      setCustomLrc(text);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSaveCustom = async () => {
    if (!target || busyAction) return;
    const trimmedLrc = customLrc.trim();
    if (!trimmedLrc || !hasValidLrcTimestamp(trimmedLrc)) {
      toast.error(t('lyricsCustomInvalid'));
      return;
    }
    if (utf8ByteLength(trimmedLrc) > MAX_CUSTOM_LRC_BYTES || utf8ByteLength(customTlrc) > MAX_CUSTOM_LRC_BYTES) {
      toast.error(t('lyricsCustomTooLarge'));
      return;
    }
    const parsedOffset = parseOffsetOrToast(customOffsetInput);
    if (parsedOffset === null) return;
    setBusyAction('custom');
    try {
      const res = await ctrl.setCustomLyrics(target.trackRef, trimmedLrc, customTlrc.trim(), parsedOffset);
      applyMutationResult(res);
      toast.success(t('lyricsCustomSaved'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction('');
    }
  };

  const canAdjustOffset = Boolean(
    (meta && (meta.source === 'auto' || meta.source === 'manual' || meta.source === 'custom')) || raw?.lrc,
  );
  const currentOffsetMs = meta?.offset_ms ?? 0;
  const providerChips = [
    { value: 'all', label: t('allProviders') },
    ...providers.map((item) => ({ value: item, label: item.toUpperCase() })),
  ];

  return (
    <ResponsiveModal open={open && target !== null} onOpenChange={(next) => { if (!next) onClose(); }}>
      <ResponsiveModalContent
        className="yuzu-lyrics-modal flex max-h-[88dvh] min-w-0 flex-col overflow-hidden sm:max-w-xl"
        closeLabel={t('shellClose')}
      >
        <ResponsiveModalHeader>
          <ResponsiveModalTitle className="flex items-center gap-2 truncate">
            <Music className="h-4 w-4 shrink-0 text-primary" />
            <span className="truncate">{t('lyricsMatchTitle')}</span>
          </ResponsiveModalTitle>
          {target && (
            <ResponsiveModalDescription className="truncate">
              {target.title}{target.artist ? ` · ${target.artist}` : ''}
            </ResponsiveModalDescription>
          )}
        </ResponsiveModalHeader>

        <ResponsiveModalBody className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 pt-2">
          {/* Current mapping status & quick actions */}
          {target && (
            <div className="flex flex-col gap-2.5 rounded-xl border border-border/60 bg-muted/35 p-3">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {meta?.source && (
                  <Badge variant={meta.source === 'none' || meta.source === 'unmatched' ? 'outline' : 'secondary'}>
                    {lyricsSourceLabel(t, meta.source)}
                  </Badge>
                )}
                {meta?.matched_provider && (
                  <Badge variant="outline" className="uppercase">
                    {meta.matched_provider}
                  </Badge>
                )}
                {currentOffsetMs !== 0 && (
                  <Badge variant="outline" className="tabular-nums">
                    <Clock className="mr-1 h-3 w-3" />
                    {formatLyricsOffsetMs(currentOffsetMs)}
                  </Badge>
                )}
                <span className="min-w-0 truncate text-muted-foreground">
                  {meta?.matched_title
                    ? `${meta.matched_title}${meta.matched_artist ? ` · ${meta.matched_artist}` : ''}`
                    : target.trackRef}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={Boolean(busyAction)}
                  onClick={() => void handleRematch()}
                >
                  {busyAction === 'rematch' ? <Spinner className="mr-1.5 h-3.5 w-3.5" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
                  {t('lyricsRematch')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={Boolean(busyAction) || meta?.source === 'none'}
                  onClick={() => void handleMarkNone()}
                >
                  {busyAction === 'none' ? <Spinner className="mr-1.5 h-3.5 w-3.5" /> : <VolumeX className="mr-1.5 h-3.5 w-3.5" />}
                  {t('lyricsMarkNone')}
                </Button>
                {meta && meta.source !== 'native' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive"
                    disabled={Boolean(busyAction)}
                    onClick={() => void handleClearMapping()}
                  >
                    {busyAction === 'clear' ? <Spinner className="mr-1.5 h-3.5 w-3.5" /> : <Trash2 className="mr-1.5 h-3.5 w-3.5" />}
                    {t('lyricsClearMapping')}
                  </Button>
                )}
              </div>
            </div>
          )}

          <Tabs
            value={tab}
            onValueChange={(value) => setTab(value as 'search' | 'offset' | 'custom')}
            swipeable={false}
            haptics={false}
            className="flex min-h-0 flex-1 flex-col gap-3"
          >
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="search" className="gap-1.5">
                <Search className="h-3.5 w-3.5" />
                <span>{t('lyricsTabSearch')}</span>
              </TabsTrigger>
              <TabsTrigger value="offset" className="gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>{t('lyricsTabOffset')}</span>
              </TabsTrigger>
              <TabsTrigger value="custom" className="gap-1.5">
                <FileText className="h-3.5 w-3.5" />
                <span>{t('lyricsTabCustom')}</span>
              </TabsTrigger>
            </TabsList>

            {/* Tab 1: Cross-provider candidate search */}
            <TabsContent value="search" className="mt-0 flex min-h-0 flex-col gap-3">
              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const trimmed = query.trim();
                  if (!trimmed && !target) return;
                  void runSearch(trimmed ? { q: trimmed, provider } : { trackRef: target?.trackRef, provider });
                }}
              >
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('lyricsSearchPlaceholder')}
                  className="min-w-0 flex-1"
                />
                <Button type="submit" size="sm" disabled={searching}>
                  {searching ? <Spinner className="h-4 w-4" /> : t('searchAction')}
                </Button>
              </form>

              {providers.length > 1 && (
                <FilterChips
                  value={provider}
                  items={providerChips}
                  onChange={(nextProvider) => {
                    setProvider(nextProvider);
                    const trimmed = query.trim();
                    void runSearch(
                      trimmed
                        ? { q: trimmed, provider: nextProvider }
                        : { trackRef: target?.trackRef, provider: nextProvider },
                    );
                  }}
                />
              )}

              {searching ? (
                <div className="flex justify-center py-8">
                  <Spinner className="h-5 w-5" />
                </div>
              ) : candidates.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon"><Search className="h-5 w-5" /></EmptyMedia>
                    <EmptyTitle>{t('lyricsSearchNoResults')}</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : (
                <div className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-xl border border-border/60 bg-card">
                  {candidates.map((candidate) => {
                    const isBound = meta?.matched_track_ref === candidate.track_ref && meta.source !== 'custom' && meta.source !== 'none';
                    const isPreviewOpen = expandedPreview === candidate.track_ref;
                    const preview = previews[candidate.track_ref];
                    const delta = formatDurationDelta(target?.durationMs, candidate.duration_ms);
                    const coverSrc = resolveCurrentCoverUrl(serverUrl, candidate);
                    const bindingThis = busyAction === `bind:${candidate.track_ref}`;

                    return (
                      <div key={candidate.track_ref} className="flex flex-col gap-2 p-2.5">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-muted">
                            <CoverImage
                              src={coverSrc}
                              alt={candidate.title}
                              className="h-full w-full object-cover"
                              iconClassName="h-4 w-4"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <p className="truncate text-sm font-medium text-foreground">{candidate.title}</p>
                              <Badge variant="outline" className="shrink-0 px-1.5 py-0 text-[10px] uppercase">
                                {candidate.provider}
                              </Badge>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                              <span className="truncate">{candidate.artist || '—'}</span>
                              {candidate.album && <span className="truncate opacity-80">· {candidate.album}</span>}
                              {candidate.duration_ms > 0 && (
                                <span className="shrink-0 tabular-nums opacity-80">
                                  · {formatDurationMs(candidate.duration_ms)}
                                </span>
                              )}
                              {delta && (
                                <span
                                  className={`shrink-0 tabular-nums ${
                                    delta.large ? 'text-amber-600 dark:text-amber-400' : 'opacity-75'
                                  }`}
                                >
                                  ({delta.label})
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-8 px-2 text-xs"
                              aria-label={isPreviewOpen ? t('lyricsCandidateHidePreview') : t('lyricsCandidatePreview')}
                              onClick={() => void handleTogglePreview(candidate.track_ref)}
                            >
                              {isPreviewOpen ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              <span className="ml-1 hidden sm:inline">
                                {isPreviewOpen ? t('lyricsCandidateHidePreview') : t('lyricsCandidatePreview')}
                              </span>
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant={isBound ? 'secondary' : 'default'}
                              className="h-8 px-2.5 text-xs"
                              disabled={Boolean(busyAction)}
                              onClick={() => void handleBind(candidate)}
                            >
                              {bindingThis ? (
                                <Spinner className="h-3.5 w-3.5" />
                              ) : isBound ? (
                                <>
                                  <Check className="mr-1 h-3.5 w-3.5" />
                                  {t('lyricsCandidateBound')}
                                </>
                              ) : (
                                t('lyricsCandidateUse')
                              )}
                            </Button>
                          </div>
                        </div>

                        {isPreviewOpen && (
                          <div className="max-h-40 overflow-y-auto rounded-lg bg-muted/50 px-3 py-2 text-xs">
                            {preview?.loading ? (
                              <div className="flex justify-center py-3">
                                <Spinner className="h-4 w-4" />
                              </div>
                            ) : preview?.error ? (
                              <p className="text-destructive">{preview.error}</p>
                            ) : !preview?.lines || preview.lines.length === 0 ? (
                              <p className="text-muted-foreground">{t('lyricsCandidatePreviewEmpty')}</p>
                            ) : (
                              <ul className="space-y-1 text-muted-foreground">
                                {preview.lines.slice(0, 40).map((line, index) => (
                                  <li key={`${line.timeMs}:${index}`} className="leading-snug">
                                    <span className="mr-2 font-mono text-[10px] opacity-65">
                                      {formatDurationMs(line.timeMs)}
                                    </span>
                                    <span className="text-foreground/90">{line.text || '♪'}</span>
                                    {line.translation && (
                                      <span className="mt-0.5 block pl-10 text-[11px] opacity-75">{line.translation}</span>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </TabsContent>

            {/* Tab 2: Server-side lyrics offset */}
            <TabsContent value="offset" className="mt-0 flex flex-col gap-3">
              {!canAdjustOffset ? (
                <div className="rounded-xl border border-border/60 bg-muted/35 p-4 text-center text-sm text-muted-foreground">
                  {t('lyricsOffsetNeedsLyrics')}
                </div>
              ) : (
                <div className="flex flex-col gap-3 rounded-xl border border-border/60 bg-card p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-foreground">{t('lyricsTabOffset')}</span>
                    <span className="font-mono text-sm font-semibold tabular-nums text-primary">
                      {formatLyricsOffsetMs(currentOffsetMs)}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">{t('lyricsOffsetHint')}</p>

                  <div className="flex flex-wrap gap-1.5">
                    {OFFSET_STEPS_MS.map((delta) => (
                      <Button
                        key={delta}
                        type="button"
                        size="sm"
                        variant="outline"
                        className="tabular-nums"
                        disabled={Boolean(busyAction)}
                        onClick={() => void handleApplyOffset(currentOffsetMs + delta)}
                      >
                        {delta > 0 ? `+${delta}ms` : `${delta}ms`}
                      </Button>
                    ))}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={Boolean(busyAction) || currentOffsetMs === 0}
                      onClick={() => void handleApplyOffset(0)}
                    >
                      {t('lyricsOffsetReset')}
                    </Button>
                  </div>

                  <form
                    className="flex items-center gap-2 pt-1"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void handleApplyOffset();
                    }}
                  >
                    <Input
                      type="number"
                      min={LYRICS_OFFSET_MS.min}
                      max={LYRICS_OFFSET_MS.max}
                      step={100}
                      value={offsetInput}
                      onChange={(event) => setOffsetInput(event.target.value)}
                      className="min-w-0 flex-1 tabular-nums"
                      aria-label={t('lyricsTabOffset')}
                    />
                    <Button type="submit" size="sm" disabled={Boolean(busyAction)}>
                      {busyAction === 'offset' && <Spinner className="mr-1.5 h-3.5 w-3.5" />}
                      {t('adminApply')}
                    </Button>
                  </form>
                </div>
              )}
            </TabsContent>

            {/* Tab 3: Custom LRC / TLRC editor + .lrc file import */}
            <TabsContent value="custom" className="mt-0 flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".lrc,.txt,text/plain"
                  className="hidden"
                  onChange={(event) => void handleImportFile(event.target.files?.[0])}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={Boolean(busyAction)}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="mr-1.5 h-3.5 w-3.5" />
                  {t('lyricsImportFile')}
                </Button>
                {raw?.lrc && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={Boolean(busyAction)}
                    onClick={() => {
                      setCustomLrc(raw.lrc);
                      setCustomTlrc(raw.tlrc);
                    }}
                  >
                    {t('lyricsFillCurrent')}
                  </Button>
                )}
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{t('lyricsCustomLrc')}</span>
                <Textarea
                  value={customLrc}
                  onChange={(event) => setCustomLrc(event.target.value)}
                  placeholder={t('lyricsCustomLrcPlaceholder')}
                  className="min-h-36 font-mono text-xs"
                  spellCheck={false}
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{t('lyricsCustomTlrc')}</span>
                <Textarea
                  value={customTlrc}
                  onChange={(event) => setCustomTlrc(event.target.value)}
                  placeholder={t('lyricsCustomTlrcPlaceholder')}
                  className="min-h-24 font-mono text-xs"
                  spellCheck={false}
                />
              </label>

              <div className="flex flex-wrap items-end justify-between gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">{t('lyricsTabOffset')} (ms)</span>
                  <Input
                    type="number"
                    min={LYRICS_OFFSET_MS.min}
                    max={LYRICS_OFFSET_MS.max}
                    step={100}
                    value={customOffsetInput}
                    onChange={(event) => setCustomOffsetInput(event.target.value)}
                    className="w-36 tabular-nums"
                  />
                </label>
                <Button
                  type="button"
                  disabled={Boolean(busyAction) || !customLrc.trim()}
                  onClick={() => void handleSaveCustom()}
                >
                  {busyAction === 'custom' && <Spinner className="mr-1.5 h-4 w-4" />}
                  {t('lyricsCustomSave')}
                </Button>
              </div>
            </TabsContent>
          </Tabs>
        </ResponsiveModalBody>
      </ResponsiveModalContent>
    </ResponsiveModal>
  );
}
