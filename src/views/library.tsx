import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  ResponsiveModal,
  ResponsiveModalBody,
  ResponsiveModalContent,
  ResponsiveModalFooter,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
  ResponsiveSelect,
  Spinner,
  Switch,
  Textarea,
} from '@orahako/ui-primitives';
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Download,
  Heart,
  ImagePlus,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Shuffle,
  Trash2,
  Unlink,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { formatDurationMs, resolveHttpUrl, resolveTrackCoverUrl } from '../config';
import { TrackRow } from '../components/track-row';
import type { AccountPlaylist, PlaylistDetail, PlaylistInfo, SearchTrackItem } from '../protocol/types';
import { EnqueueFab } from './enqueue-fab';
import type { ViewProps } from './props';
import { YuzuRadioPlayButton } from './radio-button';
import { useEnqueue } from './use-enqueue';

const PAGE_SIZE = 200;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function LibraryView(props: ViewProps) {
  const { t, state, ctrl, route, navigate, back, onNeedRoom } = props;
  const detailId = route.detail?.kind === 'playlist' ? route.detail.id : '';
  const [playlists, setPlaylists] = useState<PlaylistInfo[]>([]);
  const [detail, setDetail] = useState<PlaylistDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<'create' | 'import' | 'edit' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<PlaylistInfo | null>(null);
  const [pickerTrack, setPickerTrack] = useState<SearchTrackItem | null>(null);
  const [accountPlaylists, setAccountPlaylists] = useState<Array<{ provider: string; playlist: AccountPlaylist }>>([]);
  const [nameDraft, setNameDraft] = useState('');
  const [descriptionDraft, setDescriptionDraft] = useState('');
  const [pinnedDraft, setPinnedDraft] = useState(false);
  const [importMode, setImportMode] = useState<'external' | 'source'>('external');
  const [importProvider, setImportProvider] = useState('');
  const [importPlaylistId, setImportPlaylistId] = useState('');
  const [importSource, setImportSource] = useState('');
  const [importBind, setImportBind] = useState(false);
  const [importName, setImportName] = useState('');
  const [likedRefs, setLikedRefs] = useState<ReadonlySet<string>>(new Set());
  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const enqueue = useEnqueue({ ctrl, canAdd: Boolean(state.currentRoomId), onNeedRoom });
  const canManage = Boolean(state.identity?.roles.includes('media_admin'));
  const canCreate = Boolean(state.identity && state.identity.kind !== 'guest');
  const canManagePlaylist = (playlist: PlaylistInfo) => Boolean(state.identity && (canManage || playlist.created_by === state.identity.id));
  const canEditMeta = Boolean(detail && canManagePlaylist(detail.playlist));
  const online = state.connStatus === 'online';

  useEffect(() => {
    if (!online) {
      setPlaylists([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void ctrl.listPlaylists()
      .then((rows) => { if (!cancelled) setPlaylists(rows); })
      .catch((error) => { if (!cancelled) toast.error(errorText(error)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [ctrl, online, state.serverUrl, detailId]);

  const refreshDetail = async (id: string, keepCount: number) => {
    const first = await ctrl.getPlaylist(id, 0, PAGE_SIZE);
    const items = [...first.items];
    const target = Math.min(keepCount, first.playlist.track_count);
    while (items.length < target) {
      const page = await ctrl.getPlaylist(id, items.length, PAGE_SIZE);
      if (page.items.length === 0) throw new Error(t('libIncompletePlaylist'));
      items.push(...page.items);
    }
    setDetail({ ...first, offset: 0, items });
  };

  useEffect(() => {
    if (!detailId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void ctrl.getPlaylist(detailId, 0, PAGE_SIZE)
      .then((next) => { if (!cancelled) setDetail(next); })
      .catch((error) => {
        if (!cancelled) {
          toast.error(errorText(error));
          setDetail(null);
        }
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [ctrl, detailId, state.serverUrl]);

  useEffect(() => {
    if (!pickerTrack) return;
    let disposed = false;
    const writable = state.providers.filter((item) => pickerTrack.track_ref.startsWith(`${item.id}:`) && item.owned && item.capabilities?.account_write?.includes('playlist_add'));
    setAccountPlaylists([]);
    void Promise.all(writable.map(async (item) => ({ provider: item.id, playlists: await ctrl.listAccountPlaylists(item.id) })))
      .then((groups) => {
        if (!disposed) setAccountPlaylists(groups.flatMap((group) => group.playlists.map((playlist) => ({ provider: group.provider, playlist }))));
      })
      .catch((error) => { if (!disposed) toast.error(errorText(error)); });
    return () => { disposed = true; };
  }, [pickerTrack, ctrl, state.providers]);

  useEffect(() => {
    const refs = detail?.items.map((item) => item.track_ref) ?? [];
    enqueue.setRows(refs);
  }, [enqueue.setRows, detail?.items.map((item) => item.track_ref).join('\u0000')]);

  const perform = async (work: () => Promise<void>, success?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
      if (success) toast.success(success);
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const likeTrack = (track: { track_ref: string }) => void perform(async () => {
    await ctrl.likeTrack(track.track_ref);
    setLikedRefs((previous) => new Set([...previous, track.track_ref]));
  }, t('libLiked'));

  const queueAll = (shuffle: boolean) => {
    if (!detail) return;
    const id = detail.playlist.id;
    void perform(async () => {
      const refs: string[] = [];
      for (let offset = 0; ; ) {
        const page = await ctrl.getPlaylist(id, offset, PAGE_SIZE);
        refs.push(...page.items.map((item) => item.track_ref));
        offset += page.items.length;
        if (offset >= page.playlist.track_count) break;
        if (page.items.length === 0) throw new Error(t('libIncompletePlaylist'));
      }
      if (shuffle) {
        for (let index = refs.length - 1; index > 0; index -= 1) {
          const target = Math.floor(Math.random() * (index + 1));
          [refs[index], refs[target]] = [refs[target], refs[index]];
        }
      }
      for (let index = 0; index < refs.length; index += 100) await ctrl.addTracks(refs.slice(index, index + 100));
      toast.success(t('libQueuedCount', { count: refs.length }));
    });
  };

  const saveToPlaylist = (playlist: PlaylistInfo) => {
    if (!pickerTrack) return;
    void perform(async () => {
      await ctrl.addPlaylistItems(playlist.id, [pickerTrack.track_ref]);
      setPickerTrack(null);
      const rows = await ctrl.listPlaylists();
      setPlaylists(rows);
      if (detail?.playlist.id === playlist.id) await refreshDetail(playlist.id, detail.items.length);
    }, t('libSavedToPlaylist'));
  };

  const saveToAccountPlaylist = (accountProvider: string, playlist: AccountPlaylist) => {
    if (!pickerTrack) return;
    void perform(async () => {
      const prefix = `${accountProvider}:`;
      await ctrl.addAccountPlaylistTrack(accountProvider, playlist.id, pickerTrack.track_ref.slice(prefix.length));
      setPickerTrack(null);
    }, t('libSavedToPlaylist'));
  };

  const loadMore = () => {
    if (!detail) return;
    const current = detail;
    void perform(async () => {
      const page = await ctrl.getPlaylist(current.playlist.id, current.items.length, PAGE_SIZE);
      setDetail({ ...page, offset: 0, items: [...current.items, ...page.items] });
    });
  };

  const openCreate = () => {
    setNameDraft('');
    setDescriptionDraft('');
    setModal('create');
  };

  const openImport = () => {
    setImportMode('external');
    setImportProvider(state.providers[0]?.id ?? '');
    setImportPlaylistId('');
    setImportSource('');
    setImportBind(false);
    setImportName('');
    setModal('import');
  };

  const openEdit = () => {
    if (!detail) return;
    setNameDraft(detail.playlist.name);
    setDescriptionDraft(detail.playlist.description);
    setPinnedDraft(Boolean(detail.playlist.pinned));
    setModal('edit');
  };

  useEffect(() => {
    if (!props.libraryIntent) return;
    if (props.libraryIntent === 'create') openCreate();
    else openImport();
    props.onLibraryIntentHandled?.();
  }, [props.libraryIntent, props.onLibraryIntentHandled]);

  const modalReady = modal === 'create'
    ? Boolean(nameDraft.trim())
    : modal === 'edit' && detail
      ? Boolean(detail.playlist.bound_provider || nameDraft.trim())
      : importMode === 'external'
        ? Boolean(importProvider && importPlaylistId.trim())
        : Boolean(importSource.trim());

  const submitModal = () => void perform(async () => {
    if (modal === 'create') {
      const playlist = await ctrl.createPlaylist(nameDraft.trim(), descriptionDraft.trim());
      navigate({ ...route, view: 'library', detail: { kind: 'playlist', id: playlist.id } });
    } else if (modal === 'import') {
      const name = importName.trim() || undefined;
      const playlist = importMode === 'external' && importBind
        ? await ctrl.bindPlaylist(importProvider, importPlaylistId.trim(), name)
        : await ctrl.importPlaylist(importMode === 'external'
          ? { provider: importProvider, playlist_id: importPlaylistId.trim(), name }
          : { source: importSource.trim(), name });
      navigate({ ...route, view: 'library', detail: { kind: 'playlist', id: playlist.id } });
    } else if (modal === 'edit' && detail) {
      const playlist = await ctrl.updatePlaylist(detail.playlist.id, {
        ...(!detail.playlist.bound_provider ? { name: nameDraft.trim() } : {}),
        description: descriptionDraft.trim(),
        pinned: pinnedDraft,
      });
      setDetail({ ...detail, playlist });
    }
    setModal(null);
    const rows = await ctrl.listPlaylists();
    setPlaylists(rows);
  }, t('libSaved'));

  const empty = (title: string, description?: string) => (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon"><BookOpen className="h-6 w-6" /></EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {description && <EmptyDescription>{description}</EmptyDescription>}
      </EmptyHeader>
    </Empty>
  );

  if (detailId) {
    if (!detail || detail.playlist.id !== detailId) {
      return (
        <div className="flex min-w-0 flex-col gap-3">
          <Button variant="ghost" size="sm" className="w-fit" onClick={back}>
            <ArrowLeft className="mr-1 h-4 w-4" />{t('shellBack')}
          </Button>
          {(loading || !detail) && <Spinner className="mx-auto my-6 h-5 w-5" />}
          {!loading && !detail && <p className="text-sm text-muted-foreground">{t('libNoPlaylistsHint')}</p>}
        </div>
      );
    }
    const rows = detail.items.map((item) => item.track_ref);
    const hasMoreActions = canEditMeta || (canManage && Boolean(detail.playlist.bound_provider));
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <Button variant="ghost" size="sm" className="-ml-2" onClick={back}>
            <ArrowLeft className="mr-1 h-4 w-4" />{t('shellBack')}
          </Button>
          {hasMoreActions && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" className="rounded-full" aria-label={t('libEditPlaylist')}>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canEditMeta && (
                  <DropdownMenuItem onSelect={openEdit}>
                    <Pencil className="mr-2 h-4 w-4" />{t('libEditPlaylist')}
                  </DropdownMenuItem>
                )}
                {canEditMeta && !detail.playlist.bound_provider && (
                  <DropdownMenuItem onSelect={() => coverInputRef.current?.click()}>
                    <ImagePlus className="mr-2 h-4 w-4" />{t('libUploadCover')}
                  </DropdownMenuItem>
                )}
                {canEditMeta && !detail.playlist.bound_provider && detail.playlist.cover_url && (
                  <DropdownMenuItem onSelect={() => void perform(async () => { await ctrl.clearPlaylistCover(detail.playlist.id); await refreshDetail(detail.playlist.id, detail.items.length); }, t('libCoverUpdated'))}>
                    <Trash2 className="mr-2 h-4 w-4" />{t('libClearCover')}
                  </DropdownMenuItem>
                )}
                {canManage && detail.playlist.bound_provider && (
                  <DropdownMenuItem onSelect={() => void perform(async () => { await ctrl.syncPlaylist(detail.playlist.id); await refreshDetail(detail.playlist.id, detail.items.length); setPlaylists(await ctrl.listPlaylists()); }, t('libSynced'))}>
                    <RefreshCw className="mr-2 h-4 w-4" />{t('libSync')}
                  </DropdownMenuItem>
                )}
                {canEditMeta && detail.playlist.bound_provider && (
                  <DropdownMenuItem onSelect={() => void perform(async () => { await ctrl.detachPlaylist(detail.playlist.id); await refreshDetail(detail.playlist.id, detail.items.length); setPlaylists(await ctrl.listPlaylists()); }, t('libDetached'))}>
                    <Unlink className="mr-2 h-4 w-4" />{t('libDetach')}
                  </DropdownMenuItem>
                )}
                {canEditMeta && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setConfirmDelete(detail.playlist)}>
                      <Trash2 className="mr-2 h-4 w-4" />{t('libDelete')}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {/* Hidden file input triggered from the overflow menu */}
        {canEditMeta && !detail.playlist.bound_provider && (
          <input
            ref={coverInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              if (file.size > 8 * 1024 * 1024) { toast.error(t('libCoverTooLarge')); return; }
              void perform(async () => { await ctrl.setPlaylistCover(detail.playlist.id, file); await refreshDetail(detail.playlist.id, detail.items.length); }, t('libCoverUpdated'));
            }}
          />
        )}

        {/* Playlist hero */}
        <div className="flex min-w-0 items-center gap-4">
          <div className="h-24 w-24 shrink-0 overflow-hidden rounded-2xl bg-muted shadow-md ring-1 ring-border/40 sm:h-28 sm:w-28">
            {detail.playlist.cover_url
              ? <img className="h-full w-full object-cover" src={resolveHttpUrl(state.serverUrl, detail.playlist.cover_url)} alt="" />
              : <div className="flex h-full w-full items-center justify-center text-muted-foreground/70"><BookOpen className="h-8 w-8" /></div>}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-lg font-semibold leading-snug text-foreground sm:text-xl">{detail.playlist.name}</h2>
            {detail.playlist.description && (
              <p className="mt-1 line-clamp-2 break-words text-[13px] text-muted-foreground">{detail.playlist.description}</p>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              {t('libTrackCount', { count: detail.playlist.track_count })}
              {detail.playlist.bound_provider ? ` · ${detail.playlist.bound_provider}` : ''}
            </p>
          </div>
        </div>

        {detail.playlist.last_sync_error && <p className="break-words text-sm text-destructive">{detail.playlist.last_sync_error}</p>}

        {/* Primary playback actions */}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" className="rounded-full px-4" disabled={detail.playlist.track_count === 0 || busy} onClick={() => queueAll(false)}>
            <Plus className="mr-1.5 h-4 w-4" />{t('libQueueAll')}
          </Button>
          <Button variant="secondary" size="sm" className="rounded-full px-4" disabled={detail.playlist.track_count === 0 || busy} onClick={() => queueAll(true)}>
            <Shuffle className="mr-1.5 h-4 w-4" />{t('libShuffle')}
          </Button>
          <YuzuRadioPlayButton source={`playlist:${detail.playlist.id}`} state={state} ctrl={ctrl} t={t} onNeedRoom={onNeedRoom} disabled={detail.playlist.track_count === 0} />
        </div>

        {detail.items.length === 0 ? empty(t('libPlaylistEmpty'), t('libPlaylistEmptyHint')) : (
          <div
            role="listbox"
            aria-multiselectable
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
                event.preventDefault();
                enqueue.selectAll(rows);
              }
              if (event.key === 'Escape') enqueue.clear();
            }}
            className="overflow-hidden rounded-2xl bg-card shadow-xs ring-1 ring-border/50"
          >
            {detail.items.map((item, index) => {
              const trackProvider = state.providers.find((provider) => item.track_ref.startsWith(`${provider.id}:`));
              const canLike = Boolean(trackProvider?.owned && trackProvider.capabilities?.account_write?.includes('like'));
              const canReorder = canEditMeta && !detail.playlist.bound_provider;
              return (
                <TrackRow
                  key={`${item.ord}:${item.track_ref}`}
                  index={item.ord}
                  cover={resolveTrackCoverUrl(state.serverUrl, item.track_ref)}
                  title={item.title}
                  artist={item.artist}
                  durationMs={item.duration_ms}
                  selected={enqueue.selected.has(item.track_ref)}
                  onSelect={(event) => enqueue.onSelect(item.track_ref, event)}
                  onOpen={() => enqueue.enqueue(item.track_ref)}
                  onAdd={() => enqueue.enqueue(item.track_ref)}
                  labels={{ add: t('libQueueTrack') }}
                  trailing={(
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="rounded-full"
                          aria-label={t('libEditPlaylist')}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
                        {canLike && (
                          <DropdownMenuItem disabled={likedRefs.has(item.track_ref)} onSelect={() => likeTrack(item)}>
                            <Heart className={`mr-2 h-4 w-4 ${likedRefs.has(item.track_ref) ? 'fill-current text-primary' : ''}`} />
                            {likedRefs.has(item.track_ref) ? t('libLiked') : t('like')}
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onSelect={() => setPickerTrack(item)}>
                          <BookOpen className="mr-2 h-4 w-4" />{t('libSaveToPlaylist')}
                        </DropdownMenuItem>
                        {canReorder && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              disabled={index === 0}
                              onSelect={() => void perform(async () => { await ctrl.movePlaylistItem(detail.playlist.id, item.ord, detail.items[index - 1].ord); await refreshDetail(detail.playlist.id, detail.items.length); })}
                            >
                              <ChevronUp className="mr-2 h-4 w-4" />{t('libMoveUp')}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={index === detail.items.length - 1}
                              onSelect={() => void perform(async () => { await ctrl.movePlaylistItem(detail.playlist.id, item.ord, detail.items[index + 1].ord); await refreshDetail(detail.playlist.id, detail.items.length); })}
                            >
                              <ChevronDown className="mr-2 h-4 w-4" />{t('libMoveDown')}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              className="text-destructive focus:text-destructive"
                              onSelect={() => void perform(async () => { await ctrl.removePlaylistItem(detail.playlist.id, item.ord); await refreshDetail(detail.playlist.id, detail.items.length - 1); setPlaylists(await ctrl.listPlaylists()); }, t('libRemoved'))}
                            >
                              <Trash2 className="mr-2 h-4 w-4" />{t('libRemoveTrack')}
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                />
              );
            })}
          </div>
        )}
        {detail.items.length < detail.playlist.track_count && <Button variant="outline" disabled={busy} onClick={loadMore}>{t('libLoadMore')}</Button>}

        <EnqueueFab
          count={enqueue.selected.size}
          label={t('shellAddToQueueCount', { count: enqueue.selected.size })}
          pending={enqueue.pending}
          onClick={() => void enqueue.submit()}
        />

        <ResponsiveModal open={modal !== null} onOpenChange={(open) => { if (!open) setModal(null); }}>
          <ResponsiveModalContent className="flex max-h-[90dvh] min-w-0 flex-col overflow-hidden" closeLabel={t('cancel')}>
            <ResponsiveModalHeader><ResponsiveModalTitle>{modal === 'edit' ? t('libEditPlaylist') : t('libImportPlaylist')}</ResponsiveModalTitle></ResponsiveModalHeader>
            <ResponsiveModalBody className="min-w-0 overflow-y-auto">
              <form
                id="yuzu-library-editor"
                className="flex min-w-0 flex-col gap-3"
                onSubmit={(event) => { event.preventDefault(); if (modalReady && !busy) submitModal(); }}
              >
                <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
                  {modal === 'import' && (
                    <>
                      <ResponsiveSelect nested title={t('libImportMode')} ariaLabel={t('libImportMode')} value={importMode} onValueChange={(value) => setImportMode(value as 'external' | 'source')} items={[{ value: 'external', label: t('libExternalPlaylist') }, { value: 'source', label: t('libRadioSource') }]} />
                      {importMode === 'external' ? (
                        <>
                          <ResponsiveSelect nested title={t('libProvider')} ariaLabel={t('libProvider')} value={importProvider} onValueChange={setImportProvider} items={state.providers.map((item) => ({ value: item.id, label: item.name }))} />
                          <label className="flex min-w-0 flex-col gap-1 text-sm">{t('libRemotePlaylistId')}<Input value={importPlaylistId} onChange={(event) => setImportPlaylistId(event.target.value)} /></label>
                          <label className="flex items-start justify-between gap-3 text-sm"><span className="min-w-0">{t('libBindRemote')}</span><Switch className="shrink-0" checked={importBind} onCheckedChange={setImportBind} /></label>
                        </>
                      ) : (
                        <label className="flex min-w-0 flex-col gap-1 text-sm">{t('libRadioSource')}<Input value={importSource} onChange={(event) => setImportSource(event.target.value)} /></label>
                      )}
                      <label className="flex min-w-0 flex-col gap-1 text-sm">{t('libOptionalName')}<Input value={importName} onChange={(event) => setImportName(event.target.value)} /></label>
                    </>
                  )}
                  {modal === 'edit' && detail && (
                    <>
                      <label className="flex min-w-0 flex-col gap-1 text-sm">{t('libName')}<Input disabled={Boolean(detail.playlist.bound_provider)} value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} /></label>
                      <label className="flex min-w-0 flex-col gap-1 text-sm">{t('libDescription')}<Textarea value={descriptionDraft} onChange={(event) => setDescriptionDraft(event.target.value)} /></label>
                      <label className="flex items-center justify-between gap-3 text-sm">{t('libPinned')}<Switch checked={pinnedDraft} onCheckedChange={setPinnedDraft} /></label>
                    </>
                  )}
                </fieldset>
              </form>
            </ResponsiveModalBody>
            <ResponsiveModalFooter><Button variant="outline" onClick={() => setModal(null)}>{t('cancel')}</Button><Button form="yuzu-library-editor" type="submit" disabled={busy || !modalReady}>{busy ? <Spinner className="h-4 w-4" /> : t('libEditPlaylist')}</Button></ResponsiveModalFooter>
          </ResponsiveModalContent>
        </ResponsiveModal>

        <ResponsiveModal open={pickerTrack !== null} onOpenChange={(open) => { if (!open) setPickerTrack(null); }}>
          <ResponsiveModalContent className="flex max-h-[90dvh] min-w-0 flex-col overflow-hidden" closeLabel={t('cancel')}>
            <ResponsiveModalHeader><ResponsiveModalTitle>{t('libSaveToPlaylist')}</ResponsiveModalTitle></ResponsiveModalHeader>
            <ResponsiveModalBody className="min-w-0 overflow-y-auto">
              <fieldset disabled={busy} className="min-w-0">
                {playlists.filter((playlist) => !playlist.bound_provider && canManagePlaylist(playlist)).length === 0
                  ? <p className="py-3 text-sm text-muted-foreground">{t('libNoWritablePlaylists')}</p>
                  : (
                    <div className="flex flex-col">
                      {playlists.filter((playlist) => !playlist.bound_provider && canManagePlaylist(playlist)).map((playlist) => (
                        <button key={playlist.id} type="button" onClick={() => saveToPlaylist(playlist)} className="flex min-w-0 flex-col items-start border-b border-border/50 px-2 py-2 text-left last:border-b-0 hover:bg-muted/40">
                          <span className="max-w-full break-words font-medium text-foreground">{playlist.name}</span>
                          <span className="text-[13px] text-muted-foreground">{t('libTrackCount', { count: playlist.track_count })}</span>
                        </button>
                      ))}
                    </div>
                  )}
                {accountPlaylists.length > 0 && (
                  <>
                    <h3 className="my-3 text-sm font-medium">{t('libAccountPlaylists')}</h3>
                    <div className="flex flex-col">
                      {accountPlaylists.map(({ provider: accountProvider, playlist }) => (
                        <button key={`${accountProvider}:${playlist.id}`} type="button" onClick={() => saveToAccountPlaylist(accountProvider, playlist)} className="flex min-w-0 flex-col items-start border-b border-border/50 px-2 py-2 text-left last:border-b-0 hover:bg-muted/40">
                          <span className="max-w-full break-words font-medium text-foreground">{playlist.name}</span>
                          <span className="text-[13px] text-muted-foreground">{accountProvider}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </fieldset>
            </ResponsiveModalBody>
            <ResponsiveModalFooter><Button variant="outline" onClick={() => setPickerTrack(null)}>{t('cancel')}</Button></ResponsiveModalFooter>
          </ResponsiveModalContent>
        </ResponsiveModal>

        <Dialog open={confirmDelete !== null} onOpenChange={(open) => { if (!open) setConfirmDelete(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t('libDeletePlaylist')}</DialogTitle>
              <DialogDescription className="break-words">{t('libDeleteHint', { name: confirmDelete?.name ?? '' })}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirmDelete(null)}>{t('cancel')}</Button>
              <Button
                variant="destructive"
                disabled={busy}
                onClick={() => confirmDelete && void perform(async () => {
                  await ctrl.deletePlaylist(confirmDelete.id);
                  setConfirmDelete(null);
                  navigate({ ...route, view: 'library', detail: null });
                  setPlaylists(await ctrl.listPlaylists());
                }, t('libDeleted'))}
              >
                {t('libDelete')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {(canCreate || canManage) && (
        <div className="flex flex-wrap items-center gap-2">
          {canCreate && <Button size="sm" className="rounded-full" onClick={openCreate}><Plus className="mr-1 h-4 w-4" />{t('libCreatePlaylist')}</Button>}
          {canManage && <Button variant="secondary" size="sm" className="rounded-full" onClick={openImport}><Download className="mr-1 h-4 w-4" />{t('libImportPlaylist')}</Button>}
        </div>
      )}
      {loading && playlists.length === 0 ? <Spinner className="mx-auto my-6 h-5 w-5" /> : playlists.length === 0 ? empty(t('libNoPlaylists'), t('libNoPlaylistsHint')) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(9.5rem,11.25rem))]">
          {playlists.map((playlist) => (
            <button
              key={playlist.id}
              type="button"
              onClick={() => navigate({ ...route, view: 'library', detail: { kind: 'playlist', id: playlist.id } })}
              className="group flex min-w-0 flex-col gap-1.5 text-left"
            >
              <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-muted shadow-xs ring-1 ring-border/40">
                {playlist.cover_url
                  ? <img className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105" src={resolveHttpUrl(state.serverUrl, playlist.cover_url)} alt="" loading="lazy" />
                  : <div className="flex h-full w-full items-center justify-center text-muted-foreground/70"><BookOpen className="h-7 w-7" /></div>}
                {playlist.pinned && (
                  <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-primary shadow-sm ring-2 ring-background" aria-hidden />
                )}
              </div>
              <div className="min-w-0 px-0.5">
                <p className="truncate text-[13px] font-medium leading-snug text-foreground">{playlist.name}</p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {t('libTrackCount', { count: playlist.track_count })}
                  {playlist.bound_provider ? ` · ${playlist.bound_provider}` : ''}
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      <ResponsiveModal open={modal !== null} onOpenChange={(open) => { if (!open) setModal(null); }}>
        <ResponsiveModalContent className="flex max-h-[90dvh] min-w-0 flex-col overflow-hidden" closeLabel={t('cancel')}>
          <ResponsiveModalHeader><ResponsiveModalTitle>{modal === 'create' ? t('libCreatePlaylist') : t('libImportPlaylist')}</ResponsiveModalTitle></ResponsiveModalHeader>
          <ResponsiveModalBody className="min-w-0 overflow-y-auto">
            <form
              id="yuzu-library-editor"
              className="flex min-w-0 flex-col gap-3"
              onSubmit={(event) => { event.preventDefault(); if (modalReady && !busy) submitModal(); }}
            >
              <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
                {modal === 'create' && (
                  <>
                    <label className="flex min-w-0 flex-col gap-1 text-sm">{t('libName')}<Input value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} /></label>
                    <label className="flex min-w-0 flex-col gap-1 text-sm">{t('libDescription')}<Textarea value={descriptionDraft} onChange={(event) => setDescriptionDraft(event.target.value)} /></label>
                  </>
                )}
                {modal === 'import' && (
                  <>
                    <ResponsiveSelect nested title={t('libImportMode')} ariaLabel={t('libImportMode')} value={importMode} onValueChange={(value) => setImportMode(value as 'external' | 'source')} items={[{ value: 'external', label: t('libExternalPlaylist') }, { value: 'source', label: t('libRadioSource') }]} />
                    {importMode === 'external' ? (
                      <>
                        <ResponsiveSelect nested title={t('libProvider')} ariaLabel={t('libProvider')} value={importProvider} onValueChange={setImportProvider} items={state.providers.map((item) => ({ value: item.id, label: item.name }))} />
                        <label className="flex min-w-0 flex-col gap-1 text-sm">{t('libRemotePlaylistId')}<Input value={importPlaylistId} onChange={(event) => setImportPlaylistId(event.target.value)} /></label>
                        <label className="flex items-start justify-between gap-3 text-sm"><span className="min-w-0">{t('libBindRemote')}</span><Switch className="shrink-0" checked={importBind} onCheckedChange={setImportBind} /></label>
                      </>
                    ) : (
                      <label className="flex min-w-0 flex-col gap-1 text-sm">{t('libRadioSource')}<Input value={importSource} onChange={(event) => setImportSource(event.target.value)} /></label>
                    )}
                    <label className="flex min-w-0 flex-col gap-1 text-sm">{t('libOptionalName')}<Input value={importName} onChange={(event) => setImportName(event.target.value)} /></label>
                  </>
                )}
              </fieldset>
            </form>
          </ResponsiveModalBody>
          <ResponsiveModalFooter><Button variant="outline" onClick={() => setModal(null)}>{t('cancel')}</Button><Button form="yuzu-library-editor" type="submit" disabled={busy || !modalReady}>{busy ? <Spinner className="h-4 w-4" /> : modal === 'create' ? t('libCreatePlaylist') : t('libImportPlaylist')}</Button></ResponsiveModalFooter>
        </ResponsiveModalContent>
      </ResponsiveModal>
    </div>
  );
}
