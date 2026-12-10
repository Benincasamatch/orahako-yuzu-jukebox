import { Drawer, DrawerContent, DrawerHeader, DrawerTitle, ResponsiveModal, ResponsiveModalBody, ResponsiveModalContent, ResponsiveModalHeader, ResponsiveModalTitle, useBackLayer, useIsMobile } from '@orahako/ui-primitives';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { resolveCurrentCoverUrl } from '../config';
import type { YuzuError } from '../protocol/types';
import { CollectionView } from '../views/collection';
import { HomeView } from '../views/home';
import { LibraryView } from '../views/library';
import type { ViewProps } from '../views/props';
import { SearchView } from '../views/search';
import { Fullscreen } from './fullscreen';
import { JukeboxPlayerBar, type RightPanel } from './player-bar';
import { RoomPicker } from './room-picker';
import { QueueList } from './queue-list';

export interface JukeboxShellProps extends Omit<ViewProps, 'onNeedRoom' | 'libraryIntent' | 'onLibraryIntentHandled'> {
  volume: number;
  muted: boolean;
  dockMounted: boolean;
  panel: RightPanel;
  setPanel: (next: RightPanel) => void;
}

export function JukeboxShell(props: JukeboxShellProps) {
  const {
    t, state, ctrl, route, navigate, replace, back, onOpenAdmin, onOpenSettings,
    volume, muted, searchProvider, setSearchProvider, dockMounted, panel, setPanel,
  } = props;
  const mobile = useIsMobile();
  const closeOverlay = useCallback(() => setPanel('now-playing'), [setPanel]);
  const closeFullscreen = () => ctrl.setFullscreenPlayerOpen(false);
  useBackLayer(closeOverlay, mobile && panel !== 'now-playing');
  useBackLayer(closeFullscreen, mobile && state.fullscreenPlayerOpen);

  const [pendingRoom, setPendingRoom] = useState<{ id: string; password?: string } | null>(null);
  const clearPendingRoom = useCallback(() => setPendingRoom(null), []);
  const handledRoom = useRef('');
  const previousRoom = useRef(state.currentRoomId);
  const openFullscreenOnTrack = useRef(false);
  const current = state.playback?.current ?? null;
  const coverSrc = resolveCurrentCoverUrl(state.serverUrl, current);

  // A direct-room link is consumed exactly once. Password failures keep the room id only
  // long enough for the room picker to request credentials; both parameters are scrubbed.
  useEffect(() => {
    const key = `${route.room}\n${route.roomKey}`;
    if (!route.room || handledRoom.current === key) return;
    handledRoom.current = key;
    const password = route.roomKey || undefined;
    const joining = state.connStatus === 'online'
      ? ctrl.joinRoom(route.room, password)
      : ctrl.connectAndJoin({ roomId: route.room, password });
    void joining.then(() => {
      replace({ ...route, room: '', roomKey: '' });
      openFullscreenOnTrack.current = true;
    }).catch((error: unknown) => {
      if ((error as YuzuError)?.code === 'forbidden') {
        setPendingRoom({ id: route.room });
        replace({ ...route, room: '', roomKey: '' });
        setPanel('rooms');
        return;
      }
      toast.error(error instanceof Error ? error.message : String(error));
      replace({ ...route, room: '', roomKey: '' });
    });
    // The handled key is the idempotence guard; live playback need not retrigger a join.
  }, [route.room, route.roomKey, state.connStatus]);

  useEffect(() => {
    if (!openFullscreenOnTrack.current) return;
    if (state.currentRoomId) {
      openFullscreenOnTrack.current = false;
      if (state.playback?.current) ctrl.setFullscreenPlayerOpen(true);
    }
  }, [state.currentRoomId, state.playback?.current]);

  useEffect(() => {
    if (previousRoom.current && !state.currentRoomId) ctrl.setFullscreenPlayerOpen(false);
    previousRoom.current = state.currentRoomId;
  }, [state.currentRoomId]);

  const openArtist = (name: string, opts?: { provider?: string; entityId?: string }) => {
    closeFullscreen();
    const provider = opts?.provider || route.provider || searchProvider || state.providers[0]?.id || '';
    if (opts?.entityId && provider) {
      navigate({ view: 'search', detail: { kind: 'entity', category: 'artist', id: opts.entityId, provider }, query: '', provider, room: '', roomKey: '' });
      return;
    }
    navigate({ view: 'search', detail: { kind: 'artist', name, provider }, query: '', provider, room: '', roomKey: '' });
  };

  const viewProps: ViewProps = {
    t, state, ctrl, route, navigate, replace, back, onOpenAdmin, onOpenSettings,
    onNeedRoom: () => setPanel('rooms'), searchProvider, setSearchProvider,
  };
  const main = route.detail?.kind === 'source'
    ? <CollectionView {...viewProps} />
    : route.view === 'home'
      ? <HomeView {...viewProps} />
      : route.view === 'search'
        ? <SearchView {...viewProps} />
        : <LibraryView {...viewProps} />;

  return (
    <div
      className="flex w-full min-w-0 flex-col gap-5"
      data-yuzu-shell={mobile ? 'mobile' : ''}
      data-yuzu-floating-bar={!dockMounted ? '' : undefined}
    >
      {main}

      {!dockMounted && !state.fullscreenPlayerOpen && typeof document !== 'undefined' && createPortal(
        <JukeboxPlayerBar
          t={t} state={state} ctrl={ctrl} volume={volume} muted={muted}
          mobile={mobile} floating panel={panel} setPanel={setPanel}
        />,
        document.body,
      )}

      {mobile && (
        <Drawer open={panel === 'queue'} onOpenChange={(open) => { if (!open) closeOverlay(); }}>
          <DrawerContent className="flex h-[80dvh] max-h-[85dvh] flex-col">
            <DrawerHeader className="shrink-0 pb-2"><DrawerTitle>{t('shellQueue')}</DrawerTitle></DrawerHeader>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-2 pb-[calc(var(--safe-area-inset-bottom,0px)+1rem)]">
              <QueueList t={t} state={state} ctrl={ctrl} onChooseRoom={() => setPanel('rooms')} />
            </div>
          </DrawerContent>
        </Drawer>
      )}

      <ResponsiveModal open={panel === 'rooms'} onOpenChange={(open) => { if (!open) closeOverlay(); }}>
        <ResponsiveModalContent className="flex max-h-[85dvh] min-w-0 flex-col overflow-hidden sm:max-w-lg" closeLabel={t('shellClose')}>
          <ResponsiveModalHeader><ResponsiveModalTitle>{t('shellRooms')}</ResponsiveModalTitle></ResponsiveModalHeader>
          <ResponsiveModalBody className="min-w-0 flex-1 overflow-y-auto p-0">
            <RoomPicker
              t={t} state={state} ctrl={ctrl} onOpenSettings={onOpenSettings}
              onOpenAdmin={() => { closeOverlay(); onOpenAdmin(); }}
              initialRoom={pendingRoom} onInitialRoomHandled={clearPendingRoom}
            />
          </ResponsiveModalBody>
        </ResponsiveModalContent>
      </ResponsiveModal>

      <Fullscreen
        open={state.fullscreenPlayerOpen}
        onClose={closeFullscreen}
        t={t}
        state={state}
        ctrl={ctrl}
        coverSrc={coverSrc}
        muted={muted}
        onOpenArtist={openArtist}
        onOpenQueue={() => setPanel('queue')}
      />
    </div>
  );
}
