import { Button, Drawer, DrawerContent, DrawerHeader, DrawerTitle, ResponsiveModal, ResponsiveModalBody, ResponsiveModalContent, ResponsiveModalHeader, ResponsiveModalTitle } from '@orahako/ui-primitives';
import { ListMusic, X } from 'lucide-react';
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
import { CompactPlayerBar, PlayerBar } from './player-bar';
import { RoomPicker } from './room-picker';
import { QueueList } from './queue-list';
import { useShellUi } from './use-shell';

export interface JukeboxShellProps extends Omit<ViewProps, 'onNeedRoom' | 'libraryIntent' | 'onLibraryIntentHandled'> {
  volume: number;
  muted: boolean;
  setVolume: (volume: number) => void;
  setMuted: (muted: boolean) => void;
  roomsOpenTick?: number;
}

/**
 * Orahako-integrated shell: relies on the host sidebar and scoped top tabs for navigation,
 * keeping the main pane un-crowded while hosting the bottom player bar and on-demand drawers.
 */
export function JukeboxShell(props: JukeboxShellProps) {
  const {
    t, state, ctrl, route, navigate, replace, back, onOpenAdmin, onOpenSettings,
    volume, muted, setVolume, setMuted, searchProvider, setSearchProvider, roomsOpenTick = 0,
  } = props;
  const ui = useShellUi({
    canControl: Boolean(state.capabilities.controller),
    canRadio: Boolean(state.capabilities.radio),
    fullscreen: state.fullscreenPlayerOpen,
    setFullscreen: ctrl.setFullscreenPlayerOpen,
  });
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
        ui.setPanel('rooms');
        return;
      }
      toast.error(error instanceof Error ? error.message : String(error));
      replace({ ...route, room: '', roomKey: '' });
    });
    // The handled key is the idempotence guard; live playback need not retrigger a join.
  }, [route.room, route.roomKey, state.connStatus]);

  const lastRoomsOpenTick = useRef(roomsOpenTick);
  useEffect(() => {
    if (roomsOpenTick !== lastRoomsOpenTick.current) {
      lastRoomsOpenTick.current = roomsOpenTick;
      ui.setPanel('rooms');
    }
  }, [roomsOpenTick, ui.setPanel]);

  useEffect(() => {
    if (!openFullscreenOnTrack.current) return;
    if (state.currentRoomId) {
      openFullscreenOnTrack.current = false;
      if (state.playback?.current) ui.setFullscreen(true);
    }
  }, [state.currentRoomId, state.playback?.current]);

  useEffect(() => {
    if (previousRoom.current && !state.currentRoomId) ui.setFullscreen(false);
    previousRoom.current = state.currentRoomId;
  }, [state.currentRoomId]);

  const openArtist = (name: string, opts?: { provider?: string; entityId?: string }) => {
    ui.setFullscreen(false);
    const provider = opts?.provider || route.provider || searchProvider || state.providers[0]?.id || '';
    if (opts?.entityId && provider) {
      navigate({ view: 'search', detail: { kind: 'entity', category: 'artist', id: opts.entityId, provider }, query: '', provider, room: '', roomKey: '' });
      return;
    }
    navigate({ view: 'search', detail: { kind: 'artist', name, provider }, query: '', provider, room: '', roomKey: '' });
  };

  const closeOverlay = useCallback(() => ui.setPanel('now-playing'), [ui.setPanel]);

  const viewProps: ViewProps = {
    t, state, ctrl, route, navigate, replace, back, onOpenAdmin, onOpenSettings,
    onNeedRoom: () => ui.setPanel('rooms'), searchProvider, setSearchProvider,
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
      className="flex w-full min-w-0 flex-col gap-5 pb-[calc(var(--mobile-bottom-nav-height,calc(4rem+var(--safe-area-inset-bottom,0px)))+4.75rem)] md:pb-0"
      data-yuzu-shell={ui.mobile ? 'mobile' : ''}
    >
      {main}

      {typeof document !== 'undefined' && createPortal(
        !ui.mobile ? (
          <>
            <PlayerBar
              t={t} state={state} ctrl={ctrl} volume={volume} muted={muted} panel={ui.panel}
              onToggleQueue={() => ui.togglePanel('queue')} onToggleRooms={() => ui.togglePanel('rooms')}
              onOpenFullscreen={() => ui.setFullscreen(true)} onChooseRoom={() => ui.setPanel('rooms')}
            />
            {ui.panel === 'queue' && (
              <DesktopQueuePopover
                t={t}
                state={state}
                ctrl={ctrl}
                onClose={closeOverlay}
                onChooseRoom={() => ui.setPanel('rooms')}
              />
            )}
          </>
        ) : (
          <CompactPlayerBar
            t={t} state={state} ctrl={ctrl} panel={ui.panel}
            onToggleQueue={() => ui.togglePanel('queue')}
            onOpenFullscreen={() => ui.setFullscreen(true)} onChooseRoom={() => ui.setPanel('rooms')}
          />
        ),
        document.body,
      )}

      {ui.mobile && (
        <Drawer open={ui.panel === 'queue'} onOpenChange={(open) => { if (!open) closeOverlay(); }}>
          <DrawerContent className="flex h-[80dvh] max-h-[85dvh] flex-col">
            <DrawerHeader className="shrink-0 pb-2"><DrawerTitle>{t('shellQueue')}</DrawerTitle></DrawerHeader>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-2 pb-[calc(var(--safe-area-inset-bottom,0px)+1rem)]">
              <QueueList t={t} state={state} ctrl={ctrl} onChooseRoom={() => ui.setPanel('rooms')} />
            </div>
          </DrawerContent>
        </Drawer>
      )}

      <ResponsiveModal open={ui.panel === 'rooms'} onOpenChange={(open) => { if (!open) closeOverlay(); }}>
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
        onClose={() => ui.setFullscreen(false)}
        t={t}
        state={state}
        ctrl={ctrl}
        coverSrc={coverSrc}
        muted={muted}
        onOpenArtist={openArtist}
        onOpenQueue={() => ui.setPanel('queue')}
      />
    </div>
  );
}

function DesktopQueuePopover({ t, state, ctrl, onClose, onChooseRoom }: Pick<ViewProps, 't' | 'state' | 'ctrl'> & {
  onClose: () => void;
  onChooseRoom: () => void;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-queue-toggle]')) return;
      if (target instanceof Node && !panelRef.current?.contains(target)) onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer, true);
    };
  }, [onClose]);

  return (
    <div ref={panelRef} className="yuzu-queue-drawer" role="region" aria-label={t('shellQueue')}>
      <header className="flex flex-none items-center gap-2 border-b border-border px-4 py-3">
        <ListMusic className="h-4 w-4 shrink-0 text-muted-foreground" />
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{t('shellQueue')}</p>
        <span className="flex-none text-[11px] tabular-nums text-muted-foreground">
          {t('queueCount', { count: state.queue.length })}
        </span>
        <Button size="icon-sm" variant="ghost" aria-label={t('queueClose')} title={t('queueClose')} onClick={onClose}>
          <X />
        </Button>
      </header>
      <QueueList t={t} state={state} ctrl={ctrl} onChooseRoom={onChooseRoom} scrollRef={scrollRef} />
      {state.listeners.length > 0 && (
        <footer className="flex-none border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
          {t('listenersCount', { count: String(state.listeners.length) })}
        </footer>
      )}
    </div>
  );
}
