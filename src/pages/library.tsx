import {
  Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
  Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle, GroupedList, GroupedListItem, Input,
  ResponsiveModal, ResponsiveModalBody, ResponsiveModalContent, ResponsiveModalFooter,
  ResponsiveModalHeader, ResponsiveModalTitle, ResponsiveSelect, Spinner, SwipeableTabsPanels,
  Switch, Tabs, TabsContent, TabsList, TabsTrigger, Textarea, useBackLayer,
} from '@orahako/ui-primitives';
import { ArrowLeft, BookOpen, ChevronDown, ChevronUp, Disc3, Download, Heart, Pencil, Plus, Radio, RefreshCw, Search, Shuffle, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { formatDurationMs, resolveHttpUrl } from '../config';
import type { YuzuControllerActions, YuzuControllerState } from '../controller';
import type { AccountPlaylist, ArtistProfile, HistoryEntry, HotTrack, PlaylistDetail, PlaylistInfo, SearchCategory, SearchEntity, SearchTrackItem } from '../protocol/types';

export interface YuzuLibraryProps {
  t: (key: string, params?: Record<string, unknown>) => string;
  state: YuzuControllerState;
  ctrl: YuzuControllerActions;
  hydrated: boolean;
  formDrafts: Record<string, string>;
  onFormDraftChange: (key: string, value: string) => void;
}

type Mode = 'playlists' | 'hot' | 'history' | 'discover';

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const LIBRARY_MODES: readonly Mode[] = ['playlists', 'hot', 'history', 'discover'];
const MODE_KEYS: Record<Mode, string> = { playlists: 'libTabPlaylists', hot: 'libTabHot', history: 'libTabHistory', discover: 'libTabDiscover' };
const CATEGORY_KEYS: Record<SearchCategory | 'all', string> = {
  all: 'libAllCategories', song: 'libSongs', artist: 'libArtists', album: 'libAlbums', playlist: 'libPlaylists',
};
const PAGE_SIZE = 200;
const SEARCH_PAGE_SIZE = 50;

export function YuzuLibraryTab({ t, state, ctrl, hydrated, formDrafts, onFormDraftChange }: YuzuLibraryProps) {
  const draftKey = (key: string) => `${state.serverUrl}:library:${key}`;
  const draft = (key: string, fallback = '') => (formDrafts ?? {})[draftKey(key)] ?? fallback;
  const setDraft = (key: string, value: string) => onFormDraftChange(draftKey(key), value);
  const searchVersion = useRef(0);
  const [mode, setMode] = useState<Mode>('playlists');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [playlists, setPlaylists] = useState<PlaylistInfo[]>([]);
  const [detail, setDetail] = useState<PlaylistDetail | null>(null);
  const [hot, setHot] = useState<HotTrack[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [modal, setModal] = useState<'create' | 'import' | 'edit' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<PlaylistInfo | null>(null);
  const [pickerTrack, setPickerTrack] = useState<SearchTrackItem | null>(null);
  const [accountPlaylists, setAccountPlaylists] = useState<Array<{ provider: string; playlist: AccountPlaylist }>>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [tracks, setTracks] = useState<SearchTrackItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchPages, setSearchPages] = useState<Partial<Record<SearchCategory, { offset: number; more: boolean }>>>({});
  const [drillTracks, setDrillTracks] = useState<SearchTrackItem[]>([]);
  const [drillHasMore, setDrillHasMore] = useState(false);
  const [drillView, setDrillView] = useState<'tracks' | 'albums'>('tracks');
  const [entities, setEntities] = useState<SearchEntity[]>([]);
  const [artistInfo, setArtistInfo] = useState<ArtistProfile | null>(null);
  const [similar, setSimilar] = useState<SearchTrackItem[]>([]);
  const [drill, setDrill] = useState<SearchEntity | null>(null);
  const [likedRefs, setLikedRefs] = useState<ReadonlySet<string>>(new Set());
  const canManage = Boolean(state.identity?.roles.includes('media_admin'));
  const canCreate = Boolean(state.identity && state.identity.kind !== 'guest');
  const canManagePlaylist = (playlist: PlaylistInfo) => Boolean(state.identity && (canManage || playlist.created_by === state.identity.id));
  const canEditMeta = Boolean(detail && canManagePlaylist(detail.playlist));
  const providerDraft = draft('search:provider');
  const provider = state.providers.some((item) => item.id === providerDraft) ? providerDraft : state.providers[0]?.id ?? '';
  const providerInfo = state.providers.find((item) => item.id === provider);
  const supportsArtistAlbums = drill?.type === 'artist' && Boolean(providerInfo?.capabilities?.entity_albums);
  const supported: readonly SearchCategory[] = providerInfo?.capabilities?.search_categories ?? ['song'];
  const categoryDraft = draft('search:category', 'all');
  const category: SearchCategory | 'all' = categoryDraft === 'all' || supported.includes(categoryDraft as SearchCategory)
    ? categoryDraft as SearchCategory | 'all' : 'all';
  const query = draft('search:query');
  const remoteSource = providerInfo?.capabilities?.radio_sources?.find((source) => Boolean(source.arg) && source.arg !== 'track_id');
  const entitySource = (entity: SearchEntity) => remoteSource && entity.entity_id ? `${provider}:${remoteSource.spec}:${entity.entity_id}` : '';
  const closeDetail = () => setDetail(null);
  useBackLayer(closeDetail, detail !== null);
  useBackLayer(() => { searchVersion.current += 1; setSearching(false); setDrill(null); setArtistInfo(null); setSimilar([]); }, drill !== null && detail === null);

  const loadPlaylists = useCallback(async () => {
    setPlaylists(await ctrl.listPlaylists());
  }, [ctrl]);
  const loadMode = useCallback(async (next: Mode) => {
    setLoading(true);
    try {
      if (next === 'playlists') await loadPlaylists();
      if (next === 'hot') setHot(await ctrl.hotTracks(7, 40));
      if (next === 'history') setHistory(await ctrl.myHistory(60));
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setLoading(false);
    }
  }, [ctrl, loadPlaylists]);
  useEffect(() => { void loadMode(mode); }, [mode, state.serverUrl, loadMode]);
  useEffect(() => {
    setDetail(null); setModal(null); setConfirmDelete(null); setPickerTrack(null);
    searchVersion.current += 1; setSearching(false);
    setTracks([]); setEntities([]); setDrill(null); setArtistInfo(null); setSimilar([]); setSearched(false); setLikedRefs(new Set());
    setSearchPages({}); setDrillTracks([]); setDrillHasMore(false);
  }, [state.serverUrl, provider, category]);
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
  const requireRoom = () => {
    if (state.currentRoomId) return true;
    toast.error(t('libNeedRoom'));
    return false;
  };
  const refreshDetail = async (id: string) => {
    let next = await ctrl.getPlaylist(id, 0, PAGE_SIZE);
    const loaded = detail?.playlist.id === id ? detail.items.length : PAGE_SIZE;
    const items = next.items;
    while (items.length < Math.min(loaded, next.playlist.track_count)) {
      const page = await ctrl.getPlaylist(id, items.length, PAGE_SIZE);
      if (page.items.length === 0) throw new Error(t('libIncompletePlaylist'));
      items.push(...page.items);
      next = page;
    }
    setDetail({ ...next, offset: 0, items });
  };
  const openPlaylist = (playlist: PlaylistInfo) => perform(async () => {
    setDetail(await ctrl.getPlaylist(playlist.id, 0, PAGE_SIZE));
  });
  const queueTrack = (track: SearchTrackItem) => {
    if (!requireRoom()) return;
    void perform(() => ctrl.addTrack(track.track_ref), t('libQueued'));
  };
  const likeTrack = (track: SearchTrackItem) => void perform(async () => {
    await ctrl.likeTrack(track.track_ref);
    setLikedRefs((previous) => new Set([...previous, track.track_ref]));
  }, t('libLiked'));
  const queueAll = (shuffle: boolean) => {
    if (!detail || !requireRoom()) return;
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
      await loadPlaylists();
      if (detail?.playlist.id === playlist.id) await refreshDetail(playlist.id);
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
  const runSearch = async () => {
    if (!provider || !query.trim() || searching) return;
    const version = ++searchVersion.current;
    const submitted = query.trim();
    setSearchQuery(submitted); setSearchPages({}); setDrillTracks([]);
    setSearching(true); setSearched(true); setDrill(null); setArtistInfo(null); setSimilar([]); setTracks([]); setEntities([]);
    try {
      const categories = category === 'all' ? supported : [category];
      const options = { limit: SEARCH_PAGE_SIZE, offset: 0 };
      const results = await Promise.all(categories.map(async (next) => next === 'song'
        ? { category: next, tracks: await ctrl.searchTracks(submitted, provider, options), entities: [] as SearchEntity[] }
        : { category: next, tracks: [] as SearchTrackItem[], entities: await ctrl.searchCategory(provider, submitted, next, options) }));
      if (version !== searchVersion.current) return;
      setTracks(results.flatMap((result) => result.tracks));
      setEntities(results.flatMap((result) => result.entities));
      setSearchPages(Object.fromEntries(results.map((result) => {
        const count = result.tracks.length + result.entities.length;
        return [result.category, { offset: count, more: count === SEARCH_PAGE_SIZE }];
      })));
    } catch (error) {
      if (version === searchVersion.current) toast.error(errorText(error));
    } finally {
      if (version === searchVersion.current) setSearching(false);
    }
  };
  const loadMoreSearch = async (next: SearchCategory) => {
    const page = searchPages[next];
    if (!page?.more || searching) return;
    const version = searchVersion.current;
    setSearching(true);
    try {
      const options = { offset: page.offset, limit: SEARCH_PAGE_SIZE };
      const moreTracks = next === 'song' ? await ctrl.searchTracks(searchQuery, provider, options) : [];
      const moreEntities = next === 'song' ? [] : await ctrl.searchCategory(provider, searchQuery, next, options);
      if (version !== searchVersion.current) return;
      if (moreTracks.length) setTracks((current) => [...current, ...moreTracks]);
      if (moreEntities.length) setEntities((current) => [...current, ...moreEntities]);
      const count = moreTracks.length + moreEntities.length;
      setSearchPages((current) => ({ ...current, [next]: { offset: page.offset + count, more: count === SEARCH_PAGE_SIZE } }));
    } catch (error) {
      if (version === searchVersion.current) toast.error(errorText(error));
    } finally {
      if (version === searchVersion.current) setSearching(false);
    }
  };
  const openImport = (entity?: SearchEntity) => {
    if (entity?.entity_id) {
      setDraft('import:provider', provider); setDraft('import:playlistId', entity.entity_id); setDraft('import:mode', 'external');
    }
    setModal('import');
  };
  const drillEntity = async (entity: SearchEntity) => {
    if (!entity.entity_id || entity.type === 'song') return;
    if (entity.type === 'playlist' && !entitySource(entity)) {
      if (canManage) openImport(entity);
      return;
    }
    const version = ++searchVersion.current;
    setSearching(true); setDrill(entity); setDrillView('tracks'); setDrillTracks([]); setArtistInfo(null); setSimilar([]); setDrillHasMore(false);
    try {
      const next = entity.type === 'playlist' ? await ctrl.radioTracks(entitySource(entity), { limit: SEARCH_PAGE_SIZE, offset: 0 })
        : await ctrl.searchEntityTracks(provider, entity.type, entity.entity_id, { limit: SEARCH_PAGE_SIZE, offset: 0 });
      if (version !== searchVersion.current) return;
      setDrillTracks(next); setDrillHasMore(next.length === SEARCH_PAGE_SIZE);
      if (entity.type === 'artist' && entity.name) {
        const profile = await ctrl.artistProfile(entity.name, { provider, entityId: entity.entity_id });
        if (version === searchVersion.current) setArtistInfo(profile);
      }
    } catch (error) {
      if (version === searchVersion.current) toast.error(errorText(error));
    } finally {
      if (version === searchVersion.current) setSearching(false);
    }
  };
  const loadMoreDrill = async () => {
    if (!drill?.entity_id || drill.type === 'song' || searching || !drillHasMore) return;
    const version = searchVersion.current;
    setSearching(true);
    try {
      const options = { offset: drillTracks.length, limit: SEARCH_PAGE_SIZE };
      const next = drill.type === 'playlist' ? await ctrl.radioTracks(entitySource(drill), options)
        : await ctrl.searchEntityTracks(provider, drill.type, drill.entity_id, options);
      if (version !== searchVersion.current) return;
      setDrillTracks((current) => [...current, ...next]); setDrillHasMore(next.length === SEARCH_PAGE_SIZE);
    } catch (error) {
      if (version === searchVersion.current) toast.error(errorText(error));
    } finally {
      if (version === searchVersion.current) setSearching(false);
    }
  };
  const queueLoadedTracks = () => {
    if (!requireRoom()) return;
    void perform(async () => {
      const refs = drillTracks.map((track) => track.track_ref);
      for (let offset = 0; offset < refs.length; offset += 100) await ctrl.addTracks(refs.slice(offset, offset + 100));
    }, t('libQueuedCount', { count: drillTracks.length }));
  };
  const showSimilar = (track: SearchTrackItem) => {
    const prefix = `${provider}:`;
    if (!track.track_ref.startsWith(prefix)) return;
    void perform(async () => { setSimilar(await ctrl.similarTracks(provider, track.track_ref.slice(prefix.length))); });
  };
  const submitModal = () => void perform(async () => {
    if (modal === 'create') {
      const playlist = await ctrl.createPlaylist(draft('create:name').trim(), draft('create:description').trim());
      setDetail(await ctrl.getPlaylist(playlist.id, 0, PAGE_SIZE));
    } else if (modal === 'import') {
      const importMode = draft('import:mode', 'external');
      const importProviderDraft = draft('import:provider', provider);
      const importProvider = state.providers.some((item) => item.id === importProviderDraft) ? importProviderDraft : provider;
      const name = draft('import:name').trim() || undefined;
      const playlist = importMode === 'external' && draft('import:bind', 'false') === 'true'
        ? await ctrl.bindPlaylist(importProvider, draft('import:playlistId').trim(), name)
        : await ctrl.importPlaylist(importMode === 'external'
          ? { provider: importProvider, playlist_id: draft('import:playlistId').trim(), name }
          : { source: draft('import:source').trim(), name });
      setDetail(await ctrl.getPlaylist(playlist.id, 0, PAGE_SIZE));
    } else if (modal === 'edit' && detail) {
      const id = detail.playlist.id;
      const playlist = await ctrl.updatePlaylist(id, {
        ...(!detail.playlist.bound_provider ? { name: draft(`edit:${id}:name`, detail.playlist.name).trim() } : {}),
        description: draft(`edit:${id}:description`, detail.playlist.description).trim(),
        pinned: draft(`edit:${id}:pinned`, String(Boolean(detail.playlist.pinned))) === 'true',
      });
      setDetail({ ...detail, playlist });
    }
    setModal(null);
    await loadPlaylists();
  }, t('libSaved'));
  const renderTracks = (items: SearchTrackItem[]) => (
    <GroupedList inset="edge" className="min-w-0 border-0 shadow-none ring-0">
      {items.map((track, index) => {
        const trackProvider = state.providers.find((item) => track.track_ref.startsWith(`${item.id}:`));
        const canLike = Boolean(trackProvider?.owned && trackProvider.capabilities?.account_write?.includes('like'));
        return (
        <div key={`${track.track_ref}:${index}`} className="flex min-w-0 flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <p className="break-words text-[15px] font-medium text-foreground">{track.title}</p>
            <p className="break-words text-[13px] text-muted-foreground">{[track.artist, track.duration_ms ? formatDurationMs(track.duration_ms) : '', track.album].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
            <Button variant="ghost" size="icon" title={t('libQueueTrack')} aria-label={t('libQueueTrack')} onClick={() => queueTrack(track)}><Plus className="h-4 w-4" /></Button>
            {canLike && <Button variant="ghost" size="icon" title={t('like')} aria-label={t('like')} disabled={likedRefs.has(track.track_ref)} onClick={() => likeTrack(track)}><Heart className={`h-4 w-4 ${likedRefs.has(track.track_ref) ? 'fill-primary text-primary' : ''}`} /></Button>}
            <Button variant="ghost" size="icon" title={t('libSaveToPlaylist')} aria-label={t('libSaveToPlaylist')} onClick={() => setPickerTrack(track)}><BookOpen className="h-4 w-4" /></Button>
            {mode === 'discover' && providerInfo?.capabilities?.similar && <Button variant="ghost" size="icon" title={t('libSimilar')} aria-label={t('libSimilar')} onClick={() => showSimilar(track)}><Disc3 className="h-4 w-4" /></Button>}
          </div>
        </div>
        );
      })}
    </GroupedList>
  );
  const empty = (title: string, description?: string) => <Empty><EmptyHeader><EmptyMedia variant="icon"><BookOpen className="h-6 w-6" /></EmptyMedia><EmptyTitle>{title}</EmptyTitle>{description && <EmptyDescription>{description}</EmptyDescription>}</EmptyHeader></Empty>;
  const importMode = draft('import:mode', 'external');
  const modalReady = modal === 'create' ? Boolean(draft('create:name').trim()) : modal === 'edit' && detail
    ? Boolean(detail.playlist.bound_provider || draft(`edit:${detail.playlist.id}:name`, detail.playlist.name).trim())
    : importMode === 'external' ? Boolean(provider && draft('import:playlistId').trim()) : Boolean(draft('import:source').trim());
  const modalLabel = modal === 'create' ? t('libCreatePlaylist') : modal === 'import' ? t('libImportPlaylist') : t('libEditPlaylist');
  const visibleTracks = drill ? drillTracks : tracks;

  return (
    <fieldset disabled={!hydrated || busy} className="flex min-w-0 flex-col gap-3">
      {detail ? (
        <section className="flex min-w-0 flex-col gap-3">
          <Button variant="ghost" size="sm" className="w-fit" onClick={closeDetail}><ArrowLeft className="mr-1 h-4 w-4" />{t('libBack')}</Button>
          <div className="flex min-w-0 items-start gap-3">
            {detail.playlist.cover_url && <img className="h-20 w-20 shrink-0 rounded-lg object-cover" src={resolveHttpUrl(state.serverUrl, detail.playlist.cover_url)} alt="" />}
            <div className="min-w-0"><h3 className="break-words text-lg font-semibold text-foreground">{detail.playlist.name}</h3><p className="break-words text-[13px] text-muted-foreground">{detail.playlist.description || t('libNoDescription')}</p><p className="text-[13px] text-muted-foreground">{t('libTrackCount', { count: detail.playlist.track_count })}</p></div>
          </div>
          {detail.playlist.bound_provider && <Badge variant="secondary" className="w-fit max-w-full whitespace-normal break-all">{t('libBoundProvider', { provider: detail.playlist.bound_provider })}</Badge>}
          {detail.playlist.last_sync_error && <p className="break-words text-sm text-destructive">{detail.playlist.last_sync_error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={detail.playlist.track_count === 0} onClick={() => queueAll(false)}><Plus className="mr-1 h-4 w-4" />{t('libQueueAll')}</Button>
            <Button variant="outline" size="sm" disabled={detail.playlist.track_count === 0} onClick={() => queueAll(true)}><Shuffle className="mr-1 h-4 w-4" />{t('libShuffle')}</Button>
            <YuzuRadioPlayButton source={`playlist:${detail.playlist.id}`} state={state} ctrl={ctrl} t={t} disabled={detail.playlist.track_count === 0} />
            {canEditMeta && <Button variant="outline" size="sm" onClick={() => setModal('edit')}><Pencil className="mr-1 h-4 w-4" />{t('libEditPlaylist')}</Button>}
            {canManage && detail.playlist.bound_provider && <Button variant="outline" size="sm" onClick={() => void perform(async () => { await ctrl.syncPlaylist(detail.playlist.id); await refreshDetail(detail.playlist.id); await loadPlaylists(); }, t('libSynced'))}><RefreshCw className="mr-1 h-4 w-4" />{t('libSync')}</Button>}
            {canEditMeta && detail.playlist.bound_provider && <Button variant="outline" size="sm" onClick={() => void perform(async () => { await ctrl.detachPlaylist(detail.playlist.id); await refreshDetail(detail.playlist.id); await loadPlaylists(); }, t('libDetached'))}>{t('libDetach')}</Button>}
            {canEditMeta && <Button variant="destructive" size="sm" onClick={() => setConfirmDelete(detail.playlist)}><Trash2 className="mr-1 h-4 w-4" />{t('libDelete')}</Button>}
          </div>
          {canEditMeta && !detail.playlist.bound_provider && <div className="flex min-w-0 flex-col gap-2 rounded-xl bg-muted/40 p-3 sm:flex-row sm:items-center">
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm text-muted-foreground">{t('libUploadCover')}
              <Input type="file" accept="image/jpeg,image/png,image/webp" className="min-w-0 max-w-full" onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                if (file.size > 8 * 1024 * 1024) { toast.error(t('libCoverTooLarge')); return; }
                void perform(async () => { await ctrl.setPlaylistCover(detail.playlist.id, file); await refreshDetail(detail.playlist.id); }, t('libCoverUpdated'));
              }} />
            </label>
            {detail.playlist.cover_url && <Button variant="outline" size="sm" className="shrink-0" onClick={() => void perform(async () => { await ctrl.clearPlaylistCover(detail.playlist.id); await refreshDetail(detail.playlist.id); }, t('libCoverUpdated'))}>{t('libClearCover')}</Button>}
          </div>}
          {detail.items.length === 0 ? empty(t('libPlaylistEmpty'), t('libPlaylistEmptyHint')) : (
            <GroupedList inset="edge" className="min-w-0 border-0 shadow-none ring-0">
              {detail.items.map((item, index) => (
                <div key={`${item.ord}:${item.track_ref}`} className="flex min-w-0 flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1"><p className="break-words text-[15px] font-medium text-foreground">{item.ord}. {item.title}</p><p className="break-words text-[13px] text-muted-foreground">{item.artist} · {formatDurationMs(item.duration_ms)}</p></div>
                  <div className="flex shrink-0 flex-wrap justify-end gap-1">
                    {canEditMeta && !detail.playlist.bound_provider && <>
                      <Button variant="ghost" size="icon" aria-label={t('libMoveUp')} title={t('libMoveUp')} disabled={index === 0} onClick={() => void perform(async () => { await ctrl.movePlaylistItem(detail.playlist.id, item.ord, detail.items[index - 1].ord); await refreshDetail(detail.playlist.id); })}><ChevronUp className="h-4 w-4" /></Button>
                      <Button variant="ghost" size="icon" aria-label={t('libMoveDown')} title={t('libMoveDown')} disabled={index === detail.items.length - 1} onClick={() => void perform(async () => { await ctrl.movePlaylistItem(detail.playlist.id, item.ord, detail.items[index + 1].ord); await refreshDetail(detail.playlist.id); })}><ChevronDown className="h-4 w-4" /></Button>
                    </>}
                    <Button variant="ghost" size="icon" aria-label={t('libQueueTrack')} title={t('libQueueTrack')} onClick={() => queueTrack(item)}><Plus className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="icon" aria-label={t('libSaveToPlaylist')} title={t('libSaveToPlaylist')} onClick={() => setPickerTrack(item)}><BookOpen className="h-4 w-4" /></Button>
                    {canEditMeta && !detail.playlist.bound_provider && <Button variant="ghost" size="icon" aria-label={t('libRemoveTrack')} title={t('libRemoveTrack')} onClick={() => void perform(async () => { await ctrl.removePlaylistItem(detail.playlist.id, item.ord); await refreshDetail(detail.playlist.id); await loadPlaylists(); }, t('libRemoved'))}><Trash2 className="h-4 w-4" /></Button>}
                  </div>
                </div>
              ))}
            </GroupedList>
          )}
          {detail.items.length < detail.playlist.track_count && <Button variant="outline" onClick={loadMore}>{t('libLoadMore')}</Button>}
        </section>
      ) : (
        <Tabs value={mode} onValueChange={(value) => setMode(value as Mode)} swipeable={false} haptics={false} className="min-h-0 min-w-0 gap-3">
          <TabsList className="yuzu-library-tabs grid h-auto w-full grid-cols-2 gap-1 p-1 sm:grid-cols-4">
            {LIBRARY_MODES.map((value) => <TabsTrigger key={value} value={value} className="min-w-0 whitespace-normal px-2 py-2 text-[13px] leading-snug">{t(MODE_KEYS[value])}</TabsTrigger>)}
          </TabsList>
          <SwipeableTabsPanels values={LIBRARY_MODES} value={mode} onValueChange={setMode} disabled={!hydrated || busy} className="min-w-0">
            <TabsContent value="playlists" className="flex min-w-0 flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {canCreate && <Button size="sm" onClick={() => setModal('create')}><Plus className="mr-1 h-4 w-4" />{t('libCreatePlaylist')}</Button>}
                {canManage && <Button variant="outline" size="sm" onClick={() => openImport()}><Download className="mr-1 h-4 w-4" />{t('libImportPlaylist')}</Button>}
                <Button variant="ghost" size="sm" onClick={() => void loadMode('playlists')} aria-label={t('libRefresh')}><RefreshCw className="h-4 w-4" /></Button>
              </div>
              {loading ? <Spinner className="mx-auto my-6 h-5 w-5" /> : playlists.length === 0 ? empty(t('libNoPlaylists'), t('libNoPlaylistsHint')) : (
                <GroupedList inset="edge" className="min-w-0 border-0 shadow-none ring-0">
                  {playlists.map((playlist) => <GroupedListItem key={playlist.id} title={<span className="break-words">{playlist.pinned && <span className="mr-1 text-primary">●</span>}{playlist.name}</span>} description={`${playlist.description || t('libNoDescription')} · ${t('libTrackCount', { count: playlist.track_count })}`} icon={<BookOpen className="h-5 w-5" />} chevron onClick={() => void openPlaylist(playlist)} />)}
                </GroupedList>
              )}
            </TabsContent>
            <TabsContent value="hot" className="min-w-0">{loading ? <Spinner className="mx-auto my-6 h-5 w-5" /> : hot.length === 0 ? empty(t('libNoRecentPlays')) : renderTracks(hot.map((track) => ({ ...track, artist: track.artist ?? '', duration_ms: 0, album: t('libPlayCount', { count: track.play_count }) })))}</TabsContent>
            <TabsContent value="history" className="min-w-0">{loading ? <Spinner className="mx-auto my-6 h-5 w-5" /> : history.length === 0 ? empty(t('libNoHistory')) : renderTracks(history.map((entry) => ({ ...entry, artist: entry.artist ?? '', duration_ms: 0 })))}</TabsContent>
            <TabsContent value="discover" className="flex min-w-0 flex-col gap-3">
              <form className="flex min-w-0 flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void runSearch(); }}>
                <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
                  <ResponsiveSelect title={t('libProvider')} ariaLabel={t('libProvider')} value={provider} onValueChange={(value) => setDraft('search:provider', value)} items={state.providers.map((item) => ({ value: item.id, label: item.name }))} placeholder={t('libNoProvider')} />
                  <ResponsiveSelect title={t('libCategory')} ariaLabel={t('libCategory')} value={category} onValueChange={(value) => setDraft('search:category', value)} items={['all' as const, ...supported].map((value) => ({ value, label: t(CATEGORY_KEYS[value]) }))} />
                </div>
                <div className="flex min-w-0 gap-2"><Input className="min-w-0 flex-1" value={query} aria-label={t('libSearchMusic')} placeholder={t('libSearchMusic')} onChange={(event) => setDraft('search:query', event.target.value)} /><Button type="submit" className="shrink-0" disabled={!provider || !query.trim() || searching} aria-label={t('libSearchMusic')}>{searching ? <Spinner className="h-4 w-4" /> : <Search className="h-4 w-4" />}</Button></div>
              </form>
              {drill && <div className="flex min-w-0 flex-wrap items-center gap-2"><Button variant="ghost" size="sm" onClick={() => { searchVersion.current += 1; setSearching(false); setDrill(null); setArtistInfo(null); setSimilar([]); }}><ArrowLeft className="mr-1 h-4 w-4" />{t('libBackToSearch')}</Button><h3 className="min-w-0 break-words font-semibold">{drill.name}</h3>{drillTracks.length > 0 && <Button size="sm" disabled={busy} onClick={queueLoadedTracks}>{t('libQueueLoaded')}</Button>}{drill.type === 'playlist' && entitySource(drill) && <YuzuRadioPlayButton source={entitySource(drill)} state={state} ctrl={ctrl} t={t} />}{canManage && drill.type === 'playlist' && <Button variant="outline" size="sm" onClick={() => openImport(drill)}>{t('libImportPlaylist')}</Button>}</div>}
              {artistInfo && <section className="rounded-xl bg-muted/40 p-3"><h3 className="break-words font-semibold text-foreground">{artistInfo.name}</h3>{artistInfo.bio && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-muted-foreground">{artistInfo.bio}</p>}</section>}
              {!drill && entities.length > 0 && <GroupedList inset="edge" className="min-w-0 border-0 shadow-none ring-0">{entities.map((entity, index) => <div key={`${entity.type}:${entity.entity_id ?? index}`} className="flex min-w-0 flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center"><button type="button" className="min-w-0 flex-1 text-left" disabled={!entity.entity_id || (entity.type === 'playlist' && !remoteSource && !canManage)} onClick={() => void drillEntity(entity)}><p className="break-words font-medium text-foreground">{entity.name}</p><p className="break-words text-[13px] text-muted-foreground">{t(CATEGORY_KEYS[entity.type])} · {entity.detail}</p></button>{entity.type === 'playlist' && <div className="flex shrink-0 flex-wrap justify-end gap-2">{remoteSource && <YuzuRadioPlayButton source={entitySource(entity)} state={state} ctrl={ctrl} t={t} />}{canManage && <Button variant="outline" size="sm" onClick={() => openImport(entity)}>{t('libImportPlaylist')}</Button>}</div>}</div>)}</GroupedList>}
              {searching && <Spinner className="mx-auto my-3 h-5 w-5" />}
              {supportsArtistAlbums && drill && <Tabs value={drillView} onValueChange={(value) => setDrillView(value as 'tracks' | 'albums')} swipeable={false} haptics={false} className="min-h-0 min-w-0">
                <TabsList className="grid w-full min-w-0 grid-cols-2 gap-1">
                  <TabsTrigger value="tracks" className="min-w-0 whitespace-normal text-sm leading-tight">{t('libPopularTracks')}</TabsTrigger>
                  <TabsTrigger value="albums" className="min-w-0 whitespace-normal text-sm leading-tight">{t('libAlbums')}</TabsTrigger>
                </TabsList>
                <SwipeableTabsPanels values={['tracks', 'albums'] as const} value={drillView} onValueChange={setDrillView} disabled={searching || busy} className="min-h-0 min-w-0">
                  <TabsContent value="tracks" className="min-h-0 min-w-0">
                    {drillTracks.length > 0 && renderTracks(drillTracks)}
                    {drillHasMore && <Button variant="outline" disabled={searching} onClick={() => void loadMoreDrill()}>{t('libLoadMore')}</Button>}
                  </TabsContent>
                  <TabsContent value="albums" className="min-h-0 min-w-0">
                    {drillView === 'albums' && drill.entity_id && <ArtistAlbumList t={t} ctrl={ctrl} provider={provider} artistId={drill.entity_id} serverUrl={state.serverUrl} onDrill={drillEntity} />}
                  </TabsContent>
                </SwipeableTabsPanels>
              </Tabs>}
              {!supportsArtistAlbums && visibleTracks.length > 0 && renderTracks(visibleTracks)}
              {!supportsArtistAlbums && drill && drillHasMore && <Button variant="outline" disabled={searching} onClick={() => void loadMoreDrill()}>{t('libLoadMore')}</Button>}
              {!drill && <div className="flex min-w-0 flex-wrap gap-2">{supported.filter((next) => searchPages[next]?.more).map((next) => <Button key={next} variant="outline" size="sm" disabled={searching} onClick={() => void loadMoreSearch(next)}>{t('libLoadMoreCategory', { category: t(CATEGORY_KEYS[next]) })}</Button>)}</div>}
              {similar.length > 0 && <section className="flex min-w-0 flex-col gap-2"><h3 className="text-sm font-medium text-muted-foreground">{t('libSimilar')}</h3>{renderTracks(similar)}</section>}
              {searched && !searching && visibleTracks.length === 0 && (drill || entities.length === 0) && (!supportsArtistAlbums || drillView === 'tracks') && empty(t('libNoSearchResults'))}
              {!searched && <section className="flex min-w-0 flex-col gap-2"><h3 className="text-sm font-medium text-muted-foreground">{t('libRadioCharts')}</h3><GroupedList inset="edge" className="min-w-0 border-0 shadow-none ring-0">{state.radioCatalog.map((source) => <div key={source.source} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-3"><span className="min-w-0 break-words font-medium">{source.name}</span><YuzuRadioPlayButton source={source.source} state={state} ctrl={ctrl} t={t} /></div>)}</GroupedList></section>}
            </TabsContent>
          </SwipeableTabsPanels>
        </Tabs>
      )}
      <ResponsiveModal open={modal !== null} onOpenChange={(open) => !open && setModal(null)}>
        <ResponsiveModalContent className="flex max-h-[90dvh] min-w-0 flex-col overflow-hidden" closeLabel={t('cancel')}>
          <ResponsiveModalHeader><ResponsiveModalTitle>{modalLabel}</ResponsiveModalTitle></ResponsiveModalHeader>
          <ResponsiveModalBody className="min-w-0 overflow-y-auto">
            <form id="yuzu-library-editor" className="flex min-w-0 flex-col gap-3" onSubmit={(event) => { event.preventDefault(); if (modalReady) submitModal(); }}>
              <fieldset disabled={!hydrated || busy} className="flex min-w-0 flex-col gap-3">
                {modal === 'create' && <><label className="flex min-w-0 flex-col gap-1 text-sm">{t('libName')}<Input value={draft('create:name')} onChange={(event) => setDraft('create:name', event.target.value)} /></label><label className="flex min-w-0 flex-col gap-1 text-sm">{t('libDescription')}<Textarea value={draft('create:description')} onChange={(event) => setDraft('create:description', event.target.value)} /></label></>}
                {modal === 'import' && <>
                  <ResponsiveSelect nested title={t('libImportMode')} ariaLabel={t('libImportMode')} value={importMode} onValueChange={(value) => setDraft('import:mode', value)} items={[{ value: 'external', label: t('libExternalPlaylist') }, { value: 'source', label: t('libRadioSource') }]} />
                  {importMode === 'external' ? <><ResponsiveSelect nested title={t('libProvider')} ariaLabel={t('libProvider')} value={draft('import:provider', provider)} onValueChange={(value) => setDraft('import:provider', value)} items={state.providers.map((item) => ({ value: item.id, label: item.name }))} /><label className="flex min-w-0 flex-col gap-1 text-sm">{t('libRemotePlaylistId')}<Input value={draft('import:playlistId')} onChange={(event) => setDraft('import:playlistId', event.target.value)} /></label><label className="flex items-start justify-between gap-3 text-sm"><span className="min-w-0">{t('libBindRemote')}</span><Switch className="shrink-0" checked={draft('import:bind', 'false') === 'true'} onCheckedChange={(value) => setDraft('import:bind', String(value))} /></label></> : <label className="flex min-w-0 flex-col gap-1 text-sm">{t('libRadioSource')}<Input value={draft('import:source')} onChange={(event) => setDraft('import:source', event.target.value)} /></label>}
                  <label className="flex min-w-0 flex-col gap-1 text-sm">{t('libOptionalName')}<Input value={draft('import:name')} onChange={(event) => setDraft('import:name', event.target.value)} /></label>
                </>}
                {modal === 'edit' && detail && <><label className="flex min-w-0 flex-col gap-1 text-sm">{t('libName')}<Input disabled={Boolean(detail.playlist.bound_provider)} value={draft(`edit:${detail.playlist.id}:name`, detail.playlist.name)} onChange={(event) => setDraft(`edit:${detail.playlist.id}:name`, event.target.value)} /></label><label className="flex min-w-0 flex-col gap-1 text-sm">{t('libDescription')}<Textarea value={draft(`edit:${detail.playlist.id}:description`, detail.playlist.description)} onChange={(event) => setDraft(`edit:${detail.playlist.id}:description`, event.target.value)} /></label><label className="flex items-center justify-between gap-3 text-sm">{t('libPinned')}<Switch checked={draft(`edit:${detail.playlist.id}:pinned`, String(Boolean(detail.playlist.pinned))) === 'true'} onCheckedChange={(value) => setDraft(`edit:${detail.playlist.id}:pinned`, String(value))} /></label></>}
              </fieldset>
            </form>
          </ResponsiveModalBody>
          <ResponsiveModalFooter drawerClassName="flex-col"><Button variant="outline" onClick={() => setModal(null)}>{t('cancel')}</Button><Button form="yuzu-library-editor" type="submit" disabled={!hydrated || busy || !modalReady}>{busy ? <Spinner className="h-4 w-4" /> : modalLabel}</Button></ResponsiveModalFooter>
        </ResponsiveModalContent>
      </ResponsiveModal>
      <ResponsiveModal open={pickerTrack !== null} onOpenChange={(open) => !open && setPickerTrack(null)}>
        <ResponsiveModalContent className="flex max-h-[90dvh] min-w-0 flex-col overflow-hidden" closeLabel={t('cancel')}>
          <ResponsiveModalHeader><ResponsiveModalTitle>{t('libSaveToPlaylist')}</ResponsiveModalTitle></ResponsiveModalHeader>
          <ResponsiveModalBody className="min-w-0 overflow-y-auto"><fieldset disabled={!hydrated || busy} className="min-w-0">
            {playlists.filter((playlist) => !playlist.bound_provider && canManagePlaylist(playlist)).length === 0 ? <p className="py-3 text-sm text-muted-foreground">{t('libNoWritablePlaylists')}</p> : <GroupedList inset="edge" className="border-0 bg-muted/40 shadow-none ring-0">{playlists.filter((playlist) => !playlist.bound_provider && canManagePlaylist(playlist)).map((playlist) => <GroupedListItem key={playlist.id} title={playlist.name} description={t('libTrackCount', { count: playlist.track_count })} onClick={() => saveToPlaylist(playlist)} />)}</GroupedList>}
            {accountPlaylists.length > 0 && <><h3 className="my-3 text-sm font-medium">{t('libAccountPlaylists')}</h3><GroupedList inset="edge" className="border-0 bg-muted/40 shadow-none ring-0">{accountPlaylists.map(({ provider: accountProvider, playlist }) => <GroupedListItem key={`${accountProvider}:${playlist.id}`} title={playlist.name} description={accountProvider} onClick={() => pickerTrack && void perform(async () => { const prefix = `${accountProvider}:`; await ctrl.addAccountPlaylistTrack(accountProvider, playlist.id, pickerTrack.track_ref.slice(prefix.length)); setPickerTrack(null); }, t('libSavedToPlaylist'))} />)}</GroupedList></>}
          </fieldset></ResponsiveModalBody>
          <ResponsiveModalFooter><Button variant="outline" onClick={() => setPickerTrack(null)}>{t('cancel')}</Button></ResponsiveModalFooter>
        </ResponsiveModalContent>
      </ResponsiveModal>
      <Dialog open={confirmDelete !== null} onOpenChange={(open) => !open && setConfirmDelete(null)}>
        <DialogContent><DialogHeader><DialogTitle>{t('libDeletePlaylist')}</DialogTitle><DialogDescription className="break-words">{t('libDeleteHint', { name: confirmDelete?.name ?? '' })}</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => setConfirmDelete(null)}>{t('cancel')}</Button><Button variant="destructive" disabled={!hydrated || busy} onClick={() => confirmDelete && void perform(async () => { await ctrl.deletePlaylist(confirmDelete.id); setConfirmDelete(null); setDetail(null); await loadPlaylists(); }, t('libDeleted'))}>{t('libDelete')}</Button></DialogFooter></DialogContent>
      </Dialog>
    </fieldset>
  );
}

function ArtistAlbumList({ t, ctrl, provider, artistId, serverUrl, onDrill }: {
  t: YuzuLibraryProps['t'];
  ctrl: YuzuControllerActions;
  provider: string;
  artistId: string;
  serverUrl: string;
  onDrill: (entity: SearchEntity) => Promise<void>;
}) {
  const [albums, setAlbums] = useState<SearchEntity[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  useEffect(() => {
    let disposed = false;
    setAlbums(null); setHasMore(false);
    void ctrl.searchEntityAlbums(provider, artistId, { offset: 0, limit: SEARCH_PAGE_SIZE })
      .then((next) => { if (!disposed) { setAlbums(next); setHasMore(next.length === SEARCH_PAGE_SIZE); } })
      .catch((error) => { if (!disposed) { setAlbums([]); toast.error(errorText(error)); } });
    return () => { disposed = true; };
  }, [ctrl, provider, artistId]);
  const loadMore = async () => {
    if (!albums || loading || !hasMore) return;
    setLoading(true);
    try {
      const next = await ctrl.searchEntityAlbums(provider, artistId, { offset: albums.length, limit: SEARCH_PAGE_SIZE });
      setAlbums((current) => [...(current ?? []), ...next]); setHasMore(next.length === SEARCH_PAGE_SIZE);
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setLoading(false);
    }
  };
  if (albums === null) return <Spinner className="mx-auto my-3 h-5 w-5" />;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {albums.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">{t('libNoSearchResults')}</p> : <GroupedList inset="icon" className="min-w-0 border-0 shadow-none ring-0">
        {albums.map((album, index) => <GroupedListItem key={album.entity_id ?? index} title={album.name} description={album.detail} disabled={!album.entity_id} chevron icon={album.cover_url ? <img className="h-10 w-10 rounded-md object-cover" src={resolveHttpUrl(serverUrl, album.cover_url)} alt="" /> : <Disc3 className="h-5 w-5" />} onClick={() => void onDrill(album)} />)}
      </GroupedList>}
      {hasMore && <Button variant="outline" disabled={loading} onClick={() => void loadMore()}>{loading && <Spinner className="mr-2 h-4 w-4" />}{t('libLoadMore')}</Button>}
    </div>
  );
}

const RADIO_MODES = [
  { key: 'radioModeSequential', shuffle: false, once: false },
  { key: 'radioModeShuffle', shuffle: true, once: false },
  { key: 'radioModeOnce', shuffle: false, once: true },
] as const;

export function YuzuRadioPlayButton({ source, state, ctrl, t, disabled = false }: {
  source: string;
  state: YuzuControllerState;
  ctrl: YuzuControllerActions;
  t: YuzuLibraryProps['t'];
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    generation.current += 1;
    setOpen(false);
    setBusy(false);
    return () => { generation.current += 1; };
  }, [state.serverUrl, state.currentRoomId, source]);
  const chooseMode = () => {
    if (!state.currentRoomId) { toast.error(t('libNeedRoom')); return; }
    if (!state.capabilities.radio) { toast.error(t('libNeedRadioControl')); return; }
    setOpen(true);
  };
  const play = async (options: { shuffle: boolean; once: boolean }) => {
    if (busy) return;
    const request = generation.current;
    setBusy(true);
    try {
      await ctrl.startRadio(source, options);
      if (request !== generation.current) return;
      setOpen(false);
      toast.success(t('libRadioStarted'));
    } catch (error) {
      if (request === generation.current) toast.error(errorText(error));
    } finally {
      if (request === generation.current) setBusy(false);
    }
  };
  return <>
    <Button variant="outline" size="sm" disabled={disabled || busy || !source} onClick={chooseMode}><Radio className="mr-1 h-4 w-4" />{t('libPlayRadio')}</Button>
    <ResponsiveModal open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
      <ResponsiveModalContent>
        <ResponsiveModalHeader><ResponsiveModalTitle>{t('radioChooseMode')}</ResponsiveModalTitle></ResponsiveModalHeader>
        <ResponsiveModalBody className="flex flex-col gap-2">
          {RADIO_MODES.map(({ key, shuffle, once }) => <Button key={key} variant="outline" disabled={busy} onClick={() => void play({ shuffle, once })}>{busy ? <Spinner className="mr-2 h-4 w-4" /> : <Radio className="mr-2 h-4 w-4" />}{t(key)}</Button>)}
        </ResponsiveModalBody>
        <ResponsiveModalFooter><Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>{t('cancel')}</Button></ResponsiveModalFooter>
      </ResponsiveModalContent>
    </ResponsiveModal>
  </>;
}
