import {
  Badge,
  Button,
  Empty,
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
} from '@orahako/ui-primitives';
import { ArrowLeft, BookOpen, Disc3, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { formatDurationMs, resolveHttpUrl } from '../config';
import { TrackRow } from '../components/track-row';
import type {
  ArtistProfile,
  PlaylistInfo,
  SearchCategory,
  SearchEntity,
  SearchTrackItem,
} from '../protocol/types';
import { EnqueueFab } from './enqueue-fab';
import type { ViewProps } from './props';
import { useEnqueue } from './use-enqueue';
import { YuzuRadioPlayButton } from './radio-button';

const SEARCH_PAGE_SIZE = 50;
const CATEGORY_KEYS: Record<string, Parameters<ViewProps['t']>[0]> = {
  all: 'libAllCategories',
  song: 'libSongs',
  artist: 'libArtists',
  album: 'libAlbums',
  playlist: 'libPlaylists',
};

type Bucket = {
  tracks: SearchTrackItem[];
  entities: SearchEntity[];
  offset: number;
  hasMore: boolean;
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function SearchView(props: ViewProps) {
  const { t, state, ctrl, route, replace, back, navigate, onNeedRoom, setSearchProvider } = props;
  const [queryDraft, setQueryDraft] = useState(route.query);
  const [providerDraft, setProviderState] = useState(props.searchProvider);
  const [category, setCategory] = useState<SearchCategory | 'all'>('all');
  const [buckets, setBuckets] = useState<Partial<Record<SearchCategory, Bucket>>>({});
  const [searching, setSearching] = useState(false);
  const [drillTracks, setDrillTracks] = useState<SearchTrackItem[]>([]);
  const [drillHasMore, setDrillHasMore] = useState(false);
  const [profile, setProfile] = useState<ArtistProfile | null>(null);
  const [albums, setAlbums] = useState<SearchEntity[]>([]);
  const [albumsHasMore, setAlbumsHasMore] = useState(false);
  const [similar, setSimilar] = useState<SearchTrackItem[]>([]);
  const [importTarget, setImportTarget] = useState<SearchEntity | null>(null);
  const [importName, setImportName] = useState('');
  const [importBind, setImportBind] = useState(true);
  const [importing, setImporting] = useState(false);
  const version = useRef(0);
  const enqueue = useEnqueue({ ctrl, canAdd: Boolean(state.currentRoomId), onNeedRoom });

  useEffect(() => { setQueryDraft(route.query); }, [route.query]);

  const provider = route.provider || providerDraft || state.providers[0]?.id || '';
  const providerInfo = state.providers.find((item) => item.id === provider);
  const supported: readonly SearchCategory[] = providerInfo?.capabilities?.search_categories ?? ['song'];
  const supportedKey = supported.join('\u0000');
  const remoteSource = providerInfo?.capabilities?.radio_sources?.find((source) => Boolean(source.arg) && source.arg !== 'track_id');
  const canManage = Boolean(state.identity?.roles.includes('media_admin'));
  const entitySource = (entity: SearchEntity) => remoteSource && entity.entity_id ? `${provider}:${remoteSource.spec}:${entity.entity_id}` : '';
  const detail = route.detail;
  const entityDetail = detail?.kind === 'entity' ? detail : null;
  const artistDetail = detail?.kind === 'artist' ? detail : null;

  useEffect(() => {
    setCategory((current) => (current === 'all' || supported.includes(current) ? current : 'all'));
  }, [supportedKey]);

  const changeProvider = (next: string) => {
    setProviderState(next);
    setSearchProvider(next);
    if (route.query) replace({ ...route, view: 'search', detail: null, query: route.query, provider: next });
  };

  const submit = () => {
    const query = queryDraft.trim();
    if (!query || !provider) return;
    replace({ ...route, view: 'search', detail: null, query, provider });
  };

  useEffect(() => {
    const query = route.query;
    const request = ++version.current;
    if (!query || !provider) {
      setBuckets({});
      setSearching(false);
      return;
    }
    const categories = category === 'all' ? supported : [category];
    setSearching(true);
    void Promise.all(categories.map(async (next) => (next === 'song'
      ? { category: next, tracks: await ctrl.searchTracks(query, provider, { offset: 0, limit: SEARCH_PAGE_SIZE }), entities: [] as SearchEntity[] }
      : { category: next, tracks: [] as SearchTrackItem[], entities: await ctrl.searchCategory(provider, query, next, { offset: 0, limit: SEARCH_PAGE_SIZE }) })))
      .then((results) => {
        if (request !== version.current) return;
        const next: Partial<Record<SearchCategory, Bucket>> = {};
        for (const result of results) {
          const count = result.tracks.length + result.entities.length;
          next[result.category] = { tracks: result.tracks, entities: result.entities, offset: count, hasMore: count === SEARCH_PAGE_SIZE };
        }
        setBuckets(next);
      })
      .catch((error) => {
        if (request === version.current) toast.error(errorText(error));
      })
      .finally(() => {
        if (request === version.current) setSearching(false);
      });
  }, [ctrl, provider, route.query, category, supportedKey]);

  useEffect(() => {
    if (!entityDetail && !artistDetail) {
      setDrillTracks([]);
      setDrillHasMore(false);
      setProfile(null);
      setAlbums([]);
      setAlbumsHasMore(false);
      setSimilar([]);
      return;
    }
    const request = ++version.current;
    let cancelled = false;
    setDrillTracks([]);
    setDrillHasMore(false);
    setProfile(null);
    setAlbums([]);
    setAlbumsHasMore(false);
    setSimilar([]);
    const load = async () => {
      if (artistDetail) {
        const nextProfile = await ctrl.artistProfile(artistDetail.name, { provider });
        if (cancelled || request !== version.current) return;
        setProfile(nextProfile);
        if (!nextProfile.entity_id) return;
        const tracks = await ctrl.searchEntityTracks(provider, 'artist', nextProfile.entity_id, { offset: 0, limit: SEARCH_PAGE_SIZE });
        if (cancelled || request !== version.current) return;
        setDrillTracks(tracks);
        setDrillHasMore(tracks.length === SEARCH_PAGE_SIZE);
        if (providerInfo?.capabilities?.entity_albums) {
          const nextAlbums = await ctrl.searchEntityAlbums(provider, nextProfile.entity_id, { offset: 0, limit: SEARCH_PAGE_SIZE });
          if (cancelled || request !== version.current) return;
          setAlbums(nextAlbums);
          setAlbumsHasMore(nextAlbums.length === SEARCH_PAGE_SIZE);
        }
        return;
      }
      if (!entityDetail?.id) return;
      if (entityDetail.category === 'playlist') {
        const source = remoteSource ? `${provider}:${remoteSource.spec}:${entityDetail.id}` : '';
        if (!source) return;
        const tracks = await ctrl.radioTracks(source, { offset: 0, limit: SEARCH_PAGE_SIZE });
        if (cancelled || request !== version.current) return;
        setDrillTracks(tracks);
        setDrillHasMore(tracks.length === SEARCH_PAGE_SIZE);
        return;
      }
      if (entityDetail.category !== 'album' && entityDetail.category !== 'artist') return;
      const tracks = await ctrl.searchEntityTracks(provider, entityDetail.category, entityDetail.id, { offset: 0, limit: SEARCH_PAGE_SIZE });
      if (cancelled || request !== version.current) return;
      setDrillTracks(tracks);
      setDrillHasMore(tracks.length === SEARCH_PAGE_SIZE);
    };
    setSearching(true);
    void load()
      .catch((error) => { if (!cancelled) toast.error(errorText(error)); })
      .finally(() => { if (!cancelled) setSearching(false); });
    return () => {
      cancelled = true;
      version.current += 1;
    };
  }, [ctrl, provider, entityDetail?.category, entityDetail?.id, artistDetail?.name, providerInfo?.capabilities?.entity_albums]);

  const bucketEntries = Object.entries(buckets) as Array<[SearchCategory, Bucket]>;
  const visibleTracks = entityDetail || artistDetail
    ? drillTracks
    : category === 'all'
      ? bucketEntries.flatMap(([, bucket]) => bucket.tracks)
      : buckets[category]?.tracks ?? [];
  const visibleEntities = category === 'all'
    ? bucketEntries.flatMap(([, bucket]) => bucket.entities)
    : buckets[category]?.entities ?? [];
  const seenEntities = new Set<string>();
  const entities = visibleEntities.filter((entity) => {
    const key = `${entity.type}:${entity.entity_id ?? entity.name ?? ''}`;
    if (seenEntities.has(key)) return false;
    seenEntities.add(key);
    return true;
  });
  const topEntity = entityDetail || artistDetail ? null : entities[0];
  const topTrack = topEntity ? null : visibleTracks[0];
  const drilled = Boolean(entityDetail || artistDetail);
  const refs = visibleTracks.map((track) => track.track_ref);

  useEffect(() => {
    enqueue.setRows(refs);
  }, [enqueue.setRows, refs.join('\u0000')]);

  const loadMoreCategory = async (next: SearchCategory) => {
    const bucket = buckets[next];
    if (!bucket?.hasMore || searching) return;
    const request = version.current;
    setSearching(true);
    try {
      const options = { offset: bucket.offset, limit: SEARCH_PAGE_SIZE };
      const moreTracks = next === 'song' ? await ctrl.searchTracks(route.query, provider, options) : [];
      const moreEntities = next === 'song' ? [] : await ctrl.searchCategory(provider, route.query, next, options);
      if (request !== version.current) return;
      const count = moreTracks.length + moreEntities.length;
      setBuckets((current) => ({
        ...current,
        [next]: {
          tracks: moreTracks.length ? [...bucket.tracks, ...moreTracks] : bucket.tracks,
          entities: moreEntities.length ? [...bucket.entities, ...moreEntities] : bucket.entities,
          offset: bucket.offset + count,
          hasMore: count === SEARCH_PAGE_SIZE,
        },
      }));
    } catch (error) {
      if (request === version.current) toast.error(errorText(error));
    } finally {
      if (request === version.current) setSearching(false);
    }
  };

  const loadMoreDrill = async () => {
    if (searching || !drillHasMore) return;
    const request = version.current;
    setSearching(true);
    try {
      const options = { offset: drillTracks.length, limit: SEARCH_PAGE_SIZE };
      let next: SearchTrackItem[] = [];
      if (entityDetail?.category === 'playlist' && remoteSource) {
        next = await ctrl.radioTracks(`${provider}:${remoteSource.spec}:${entityDetail.id}`, options);
      } else if (entityDetail && (entityDetail.category === 'album' || entityDetail.category === 'artist')) {
        next = await ctrl.searchEntityTracks(provider, entityDetail.category, entityDetail.id, options);
      } else if (artistDetail && profile?.entity_id) {
        next = await ctrl.searchEntityTracks(provider, 'artist', profile.entity_id, options);
      }
      if (request !== version.current) return;
      setDrillTracks((current) => [...current, ...next]);
      setDrillHasMore(next.length === SEARCH_PAGE_SIZE);
    } catch (error) {
      if (request === version.current) toast.error(errorText(error));
    } finally {
      if (request === version.current) setSearching(false);
    }
  };

  const loadMoreAlbums = async () => {
    if (!profile?.entity_id || searching || !albumsHasMore) return;
    setSearching(true);
    try {
      const next = await ctrl.searchEntityAlbums(provider, profile.entity_id, { offset: albums.length, limit: SEARCH_PAGE_SIZE });
      setAlbums((current) => [...current, ...next]);
      setAlbumsHasMore(next.length === SEARCH_PAGE_SIZE);
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setSearching(false);
    }
  };

  const openEntity = (entity: SearchEntity) => {
    if (!entity.entity_id) return;
    if (entity.type === 'artist') {
      navigate({ ...route, view: 'search', detail: { kind: 'artist', name: entity.name ?? '', provider } });
      return;
    }
    if (entity.type === 'playlist' && !remoteSource) {
      if (canManage) {
        setImportName(entity.name ?? '');
        setImportTarget(entity);
      }
      return;
    }
    if (entity.type === 'album' || entity.type === 'playlist') {
      navigate({ ...route, view: 'search', detail: { kind: 'entity', category: entity.type, id: entity.entity_id, provider } });
    }
  };

  const openSimilar = async (track: SearchTrackItem) => {
    const prefix = `${provider}:`;
    if (!track.track_ref.startsWith(prefix)) return;
    try {
      setSimilar(await ctrl.similarTracks(provider, track.track_ref.slice(prefix.length)));
    } catch (error) {
      toast.error(errorText(error));
    }
  };

  const submitImport = async () => {
    if (!importTarget?.entity_id || importing) return;
    setImporting(true);
    try {
      const name = importName.trim() || undefined;
      const playlist: PlaylistInfo = importBind
        ? await ctrl.bindPlaylist(provider, importTarget.entity_id, name)
        : await ctrl.importPlaylist({ provider, playlist_id: importTarget.entity_id, name });
      setImportTarget(null);
      navigate({ ...route, view: 'library', detail: { kind: 'playlist', id: playlist.id } });
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setImporting(false);
    }
  };

  const renderTrackRow = (track: SearchTrackItem, index: number) => (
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
      trailing={providerInfo?.capabilities?.similar ? (
        <Button variant="ghost" size="icon-sm" aria-label={t('libSimilar')} title={t('libSimilar')} onClick={() => void openSimilar(track)}>
          <Disc3 className="h-3.5 w-3.5" />
        </Button>
      ) : undefined}
    />
  );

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
      <form
        className="flex min-w-0 flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <ResponsiveSelect
          title={t('shellSearchProvider')}
          ariaLabel={t('shellSearchProvider')}
          value={provider}
          onValueChange={changeProvider}
          items={state.providers.map((item) => ({ value: item.id, label: item.name }))}
          placeholder={t('libNoProvider')}
        />
        <Input
          className="min-w-0 flex-1"
          value={queryDraft}
          aria-label={t('searchPlaceholder')}
          placeholder={t('searchPlaceholder')}
          onChange={(event) => setQueryDraft(event.target.value)}
        />
        <Button type="submit" className="shrink-0" disabled={!provider || !queryDraft.trim() || searching}>
          {searching ? <Spinner className="h-4 w-4" /> : <Search className="h-4 w-4" />}
          <span className="ml-1.5">{t('searchAction')}</span>
        </Button>
      </form>

      {!drilled && route.query && (
        <div className="flex flex-wrap gap-1.5">
          {(['all', ...supported] as const).map((value) => (
            <Button key={value} size="sm" variant={category === value ? 'default' : 'outline'} onClick={() => setCategory(value)}>
              {t(CATEGORY_KEYS[value])}
            </Button>
          ))}
        </div>
      )}

      {drilled && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={back}>
            <ArrowLeft className="mr-1 h-4 w-4" />
            {t('shellBack')}
          </Button>
          <h2 className="min-w-0 break-words text-base font-semibold text-foreground">
            {artistDetail ? profile?.name ?? artistDetail.name : entities[0]?.name ?? entityDetail?.id}
          </h2>
          {profile?.bio && !entityDetail && <p className="w-full whitespace-pre-wrap break-words text-[13px] text-muted-foreground">{profile.bio}</p>}
          {drillTracks.length > 0 && entityDetail?.category === 'playlist' && remoteSource && (
            <YuzuRadioForEntity source={`${provider}:${remoteSource.spec}:${entityDetail.id}`} props={props} />
          )}
        </div>
      )}

      {!drilled && route.query && topEntity && (
        <section className="flex min-w-0 flex-col gap-2">
          <h3 className="text-sm font-medium text-muted-foreground">{t('shellTopResult')}</h3>
          <button
            type="button"
            onClick={() => openEntity(topEntity)}
            className="flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card p-3 text-left hover:bg-muted/40"
          >
            {topEntity.cover_url
              ? <img className="h-14 w-14 shrink-0 rounded-lg object-cover" src={resolveHttpUrl(state.serverUrl, topEntity.cover_url)} alt="" />
              : <span className="grid h-14 w-14 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><Disc3 className="h-6 w-6" /></span>}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold text-foreground">{topEntity.name}</span>
              <span className="block truncate text-[13px] text-muted-foreground">{t(CATEGORY_KEYS[topEntity.type])}{topEntity.detail ? ` · ${topEntity.detail}` : ''}</span>
            </span>
          </button>
        </section>
      )}
      {!drilled && route.query && !topEntity && topTrack && (
        <section className="flex min-w-0 flex-col gap-2">
          <h3 className="text-sm font-medium text-muted-foreground">{t('shellTopResult')}</h3>
          <TrackRow
            cover={topTrack.cover_url ? resolveHttpUrl(state.serverUrl, topTrack.cover_url) : undefined}
            title={topTrack.title}
            artist={topTrack.artist}
            durationMs={topTrack.duration_ms}
            onOpen={() => enqueue.enqueue(topTrack.track_ref)}
            onAdd={() => enqueue.enqueue(topTrack.track_ref)}
            labels={{ add: t('shellAddToQueue') }}
          />
        </section>
      )}

      {!drilled && entities.length > 0 && (
        <section className="flex min-w-0 flex-col gap-1.5">
          {entities.map((entity, index) => {
            const blocked = !entity.entity_id || (entity.type === 'playlist' && !remoteSource && !canManage);
            return (
              <button
                key={`${entity.type}:${entity.entity_id ?? index}`}
                type="button"
                disabled={blocked}
                onClick={() => openEntity(entity)}
                className="flex min-w-0 items-center gap-2.5 rounded-lg border-b border-border/50 px-2 py-2 text-left last:border-b-0 hover:bg-muted/40 disabled:opacity-60"
              >
                {entity.cover_url
                  ? <img className="h-9 w-9 shrink-0 rounded-md object-cover" src={resolveHttpUrl(state.serverUrl, entity.cover_url)} alt="" />
                  : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"><BookOpen className="h-4 w-4" /></span>}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium text-foreground">{entity.name}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">{t(CATEGORY_KEYS[entity.type])}{entity.detail ? ` · ${entity.detail}` : ''}</span>
                </span>
                {entity.type === 'playlist' && !remoteSource && canManage && (
                  <Badge variant="outline">{t('libImportPlaylist')}</Badge>
                )}
              </button>
            );
          })}
        </section>
      )}

      {visibleTracks.length > 0 && (
        <div role="listbox" aria-multiselectable className="overflow-hidden rounded-xl border border-border">
          {visibleTracks.map(renderTrackRow)}
        </div>
      )}

      {searching && <Spinner className="mx-auto my-3 h-5 w-5" />}

      {drilled && drillHasMore && (
        <Button variant="outline" disabled={searching} onClick={() => void loadMoreDrill()}>{t('shellLoadMore')}</Button>
      )}
      {!drilled && category !== 'all' && buckets[category]?.hasMore && (
        <Button variant="outline" disabled={searching} onClick={() => void loadMoreCategory(category)}>{t('shellLoadMore')}</Button>
      )}
      {!drilled && category === 'all' && (
        <div className="flex flex-wrap gap-2">
          {supported.filter((next) => buckets[next]?.hasMore).map((next) => (
            <Button key={next} variant="outline" size="sm" disabled={searching} onClick={() => void loadMoreCategory(next)}>
              {t('libLoadMoreCategory', { category: t(CATEGORY_KEYS[next]) })}
            </Button>
          ))}
        </div>
      )}

      {artistDetail && albums.length > 0 && (
        <section className="flex min-w-0 flex-col gap-1.5">
          <h3 className="text-sm font-medium text-muted-foreground">{t('libAlbums')}</h3>
          {albums.map((album, index) => (
            <button
              key={album.entity_id ?? index}
              type="button"
              disabled={!album.entity_id}
              onClick={() => openEntity(album)}
              className="flex min-w-0 items-center gap-2.5 rounded-lg border-b border-border/50 px-2 py-2 text-left last:border-b-0 hover:bg-muted/40 disabled:opacity-60"
            >
              {album.cover_url
                ? <img className="h-9 w-9 shrink-0 rounded-md object-cover" src={resolveHttpUrl(state.serverUrl, album.cover_url)} alt="" />
                : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"><Disc3 className="h-4 w-4" /></span>}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium text-foreground">{album.name}</span>
                <span className="block truncate text-[12px] text-muted-foreground">{album.detail}</span>
              </span>
            </button>
          ))}
          {albumsHasMore && <Button variant="outline" disabled={searching} onClick={() => void loadMoreAlbums()}>{t('shellLoadMore')}</Button>}
        </section>
      )}

      {similar.length > 0 && (
        <section className="flex min-w-0 flex-col gap-2">
          <h3 className="text-sm font-medium text-muted-foreground">{t('libSimilar')}</h3>
          <div role="listbox" aria-multiselectable className="overflow-hidden rounded-xl border border-border">
            {similar.map(renderTrackRow)}
          </div>
        </section>
      )}

      {route.query && !searching && !drilled && visibleTracks.length === 0 && entities.length === 0 && (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon"><Search className="h-6 w-6" /></EmptyMedia>
            <EmptyTitle>{t('libNoSearchResults')}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}

      {!route.query && (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon"><Search className="h-6 w-6" /></EmptyMedia>
            <EmptyTitle>{t('searchEmpty')}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}

      <EnqueueFab
        count={enqueue.selected.size}
        label={t('shellAddToQueueCount', { count: enqueue.selected.size })}
        pending={enqueue.pending}
        onClick={() => void enqueue.submit()}
      />

      <ResponsiveModal open={importTarget !== null} onOpenChange={(open) => { if (!open && !importing) setImportTarget(null); }}>
        <ResponsiveModalContent>
          <ResponsiveModalHeader>
            <ResponsiveModalTitle>{t('libImportPlaylist')}</ResponsiveModalTitle>
          </ResponsiveModalHeader>
          <ResponsiveModalBody className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-sm">
              {t('libOptionalName')}
              <Input value={importName} onChange={(event) => setImportName(event.target.value)} />
            </label>
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>{t('libBindRemote')}</span>
              <Switch checked={importBind} onCheckedChange={setImportBind} />
            </label>
          </ResponsiveModalBody>
          <ResponsiveModalFooter>
            <Button variant="outline" disabled={importing} onClick={() => setImportTarget(null)}>{t('cancel')}</Button>
            <Button disabled={importing} onClick={() => void submitImport()}>
              {importing && <Spinner className="mr-2 h-4 w-4" />}
              {t('libImportPlaylist')}
            </Button>
          </ResponsiveModalFooter>
        </ResponsiveModalContent>
      </ResponsiveModal>
    </div>
  );
}

function YuzuRadioForEntity({ source, props }: { source: string; props: ViewProps }) {
  return (
    <YuzuRadioPlayButton
      source={source}
      state={props.state}
      ctrl={props.ctrl}
      t={props.t}
      onNeedRoom={props.onNeedRoom}
    />
  );
}
