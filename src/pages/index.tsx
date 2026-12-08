import type { DerivedComponentProps, ObservableSource, RouteLocation } from '@orahako/sdk';
import {
  Button,
  Input,
  ResponsiveModal,
  ResponsiveModalBody,
  ResponsiveModalContent,
  ResponsiveModalDescription,
  ResponsiveModalFooter,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
  ResponsiveSelect,
  Spinner,
  Switch,
} from '@orahako/ui-primitives';
import { Copy, ExternalLink, LockKeyhole, LogIn } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { DEFAULT_SERVER_URLS, normalizeHttpBase, roomCredentialKey } from '../config';
import type { YuzuControllerActions, YuzuControllerState } from '../controller';
import type { YuzuDictionary } from '../i18n';
import type { OidcConfig, OidcDeviceAuthorization, RoomSummary } from '../protocol/types';
import { parseShellRoute, type ShellRoute } from '../shell/route';
import { JukeboxShell } from '../shell/view';
import type { yuzuStore } from '../store';
import { useConnectionDrafts } from '../use-connection-drafts';

export interface YuzuPageInject {
  hooks: {
    state: ObservableSource<YuzuControllerState>;
    hydrated: ObservableSource<boolean>;
    route: ObservableSource<RouteLocation>;
  };
  controller: YuzuControllerActions;
  onOpenAdmin: () => void;
  navigate: (next: ShellRoute) => void;
  replace: (next: ShellRoute) => void;
  back: () => void;
}

export type YuzuPageProps = DerivedComponentProps<
  Record<string, never>,
  YuzuDictionary,
  undefined,
  typeof yuzuStore,
  YuzuPageInject
>;

/** Route adapter plus connection settings; all on-page interaction belongs to JukeboxShell. */
export function YuzuJukeboxPage({
  t,
  useStore,
  actions: storeActions,
  useState: useControllerState,
  useHydrated,
  useRoute,
  controller: ctrl,
  onOpenAdmin,
  navigate,
  replace,
  back,
}: YuzuPageProps) {
  const settings = useStore();
  const state = useControllerState();
  const hydrated = useHydrated();
  const route = parseShellRoute(useRoute().params);
  const connectionDrafts = useConnectionDrafts(settings, storeActions, hydrated);
  const draftServerUrl = connectionDrafts.serverUrl;
  const draftNickname = connectionDrafts.nickname;
  const setDraftServerUrl = connectionDrafts.setServerUrl;
  const setDraftNickname = connectionDrafts.setNickname;
  const selectedRoomId = state.currentRoomId || settings.lastRoomId;
  const passwordDraftKey = roomCredentialKey(draftServerUrl, selectedRoomId);
  const [passwordDraft, setPasswordDraft] = useState<{ key: string; value: string } | null>(null);
  const draftPassword = passwordDraft?.key === passwordDraftKey ? passwordDraft.value : ctrl.getRoomPassword(selectedRoomId, draftServerUrl);
  const setDraftPassword = (value: string) => setPasswordDraft({ key: passwordDraftKey, value });

  const [passwordRoom, setPasswordRoom] = useState<RoomSummary | null>(null);
  const roomPasswordKey = roomCredentialKey(state.serverUrl, passwordRoom?.id ?? '');
  const [joinPasswordDraft, setJoinPasswordDraft] = useState<{ key: string; value: string } | null>(null);
  const roomPasswordDraft = joinPasswordDraft?.key === roomPasswordKey ? joinPasswordDraft.value : (passwordRoom ? ctrl.getRoomPassword(passwordRoom.id) : '');
  const setRoomPasswordDraft = (value: string) => setJoinPasswordDraft({ key: roomPasswordKey, value });
  const [passwordSubmitting, setPasswordSubmitting] = useState(false);

  const [oidcConfig, setOidcConfig] = useState<OidcConfig | null>(null);
  const [oidcDevice, setOidcDevice] = useState<OidcDeviceAuthorization | null>(null);
  const [oidcLoading, setOidcLoading] = useState(false);
  const oidcAbort = useRef<AbortController | null>(null);
  useEffect(() => {
    let active = true;
    setOidcConfig(null);
    setOidcDevice(null);
    setOidcLoading(false);
    setPasswordDraft(null);
    setPasswordRoom(null);
    setJoinPasswordDraft(null);
    if (state.settingsModalOpen) {
      void ctrl.getOidcConfig().then((config) => { if (active) setOidcConfig(config); }).catch((error) => { if (active) toast.error(error instanceof Error ? error.message : String(error)); });
    }
    return () => {
      active = false;
      oidcAbort.current?.abort();
      oidcAbort.current = null;
    };
  }, [ctrl, state.serverUrl, state.settingsModalOpen]);

  const cancelOidc = () => {
    oidcAbort.current?.abort();
    oidcAbort.current = null;
    setOidcDevice(null);
    setOidcLoading(false);
  };
  const startOidc = async () => {
    if (!oidcConfig || oidcLoading) return;
    const abort = new AbortController();
    oidcAbort.current = abort;
    setOidcLoading(true);
    try {
      const authorization = await ctrl.startOidcDeviceFlow(oidcConfig);
      if (abort.signal.aborted) return;
      setOidcDevice(authorization);
      await ctrl.completeOidcDeviceFlow(authorization, { signal: abort.signal });
      if (abort.signal.aborted) return;
      setOidcDevice(null);
      toast.success(t('memberLoginSuccess'));
      await ctrl.refreshRooms();
    } catch (error) {
      if (!abort.signal.aborted) {
        setOidcDevice(null);
        toast.error(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (oidcAbort.current === abort) {
        oidcAbort.current = null;
        setOidcLoading(false);
      }
    }
  };

  const isController = Boolean(state.capabilities.controller);
  const roomProtected = (room: RoomSummary) => room.guest_access?.mode === 'static_password' || room.guest_access?.mode === 'rotating_code';
  const bypassRoomPassword = (room: RoomSummary) => Boolean(state.identity && (state.identity.roles.includes('room_admin') || (room.id === state.currentRoomId && isController) || room.guest_access?.trusted_roles?.some((role) => state.identity?.roles.includes(role))));

  const handleSaveAndConnect = async () => {
    try {
      await ctrl.connectAndJoin({
        serverUrl: draftServerUrl,
        nickname: draftNickname,
        roomId: normalizeHttpBase(draftServerUrl) === state.serverUrl ? selectedRoomId || undefined : undefined,
        password: draftPassword || undefined,
      });
      connectionDrafts.clear();
      setPasswordDraft(null);
      ctrl.setSettingsModalOpen(false);
      await ctrl.refreshRooms();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const handleJoinRoom = async (roomId: string, password?: string) => {
    try {
      await ctrl.joinRoom(roomId, password || undefined);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const handlePasswordJoin = async () => {
    if (!passwordRoom) return;
    setPasswordSubmitting(true);
    try {
      await ctrl.joinRoom(passwordRoom.id, roomPasswordDraft || undefined);
      setPasswordRoom(null);
      setJoinPasswordDraft(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setPasswordSubmitting(false);
    }
  };

  return (
    <>
      <JukeboxShell
        t={t}
        state={state}
        ctrl={ctrl}
        route={route}
        navigate={navigate}
        replace={replace}
        back={back}
        onOpenAdmin={onOpenAdmin}
        onOpenSettings={() => ctrl.setSettingsModalOpen(true)}
        volume={settings.volume}
        muted={settings.muted}
        setVolume={ctrl.setVolume}
        setMuted={ctrl.setMuted}
        searchProvider={settings.searchProvider}
        setSearchProvider={storeActions.setSearchProvider}
      />

      <ResponsiveModal
        open={state.settingsModalOpen}
        onOpenChange={(open) => { if (!open) cancelOidc(); ctrl.setSettingsModalOpen(open); }}
      >
        <ResponsiveModalContent>
          <ResponsiveModalHeader>
            <ResponsiveModalTitle>{t('settingsTitle')}</ResponsiveModalTitle>
            <ResponsiveModalDescription>{t('guestLoginHint')}</ResponsiveModalDescription>
          </ResponsiveModalHeader>
          <ResponsiveModalBody className="flex flex-col gap-4">
            <fieldset disabled={!hydrated} className="contents">
              <div className="flex flex-col gap-1.5">
                <label className="text-[13px] font-medium text-foreground">{t('serverUrl')}</label>
                <ResponsiveSelect
                  value={DEFAULT_SERVER_URLS.some((url) => url === normalizeHttpBase(draftServerUrl)) ? normalizeHttpBase(draftServerUrl) : 'custom'}
                  onValueChange={(value) => setDraftServerUrl(value === 'custom' ? '' : value)}
                  items={[...DEFAULT_SERVER_URLS.map((url) => ({ value: url, label: new URL(url).hostname })), { value: 'custom', label: t('customServer') }]}
                  ariaLabel={t('serverUrl')}
                />
                <Input type="url" name="jukebox-server" autoComplete="url" value={draftServerUrl} onChange={(event) => setDraftServerUrl(event.target.value)} placeholder="https://jukebox.yuna.welain.com" />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-[13px] font-medium text-foreground">{t('nickname')}</label>
                <Input name="jukebox-nickname" autoComplete="nickname" value={draftNickname} onChange={(event) => setDraftNickname(event.target.value)} placeholder="Orahako" />
              </div>
              {oidcConfig && (!state.identity || state.identity.kind === 'guest') && (
                <section className="flex flex-col gap-3 rounded-xl bg-muted/40 p-3">
                  <Button variant="outline" disabled={oidcLoading || normalizeHttpBase(draftServerUrl) !== state.serverUrl} onClick={() => void startOidc()}>{oidcLoading ? <Spinner className="mr-2 h-4 w-4" /> : <LogIn className="mr-2 h-4 w-4" />}{t('memberOidcLogin')}</Button>
                  {normalizeHttpBase(draftServerUrl) !== state.serverUrl && <p className="text-sm text-muted-foreground">{t('memberOidcConnectFirst')}</p>}
                  {oidcDevice && <>
                    <p className="text-sm text-muted-foreground">{t('memberOidcHint')}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm">{t('memberOidcUserCode')}</span><strong className="break-all font-mono tracking-wider">{oidcDevice.user_code}</strong></div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => window.open(oidcDevice.verification_uri_complete || oidcDevice.verification_uri, '_blank', 'noopener,noreferrer')}><ExternalLink className="mr-1 h-4 w-4" />{t('memberOidcOpenBrowser')}</Button>
                      <Button variant="outline" size="sm" onClick={() => { const clipboard = navigator.clipboard; if (!clipboard) { toast.error(t('clipboardUnavailable')); return; } void clipboard.writeText(oidcDevice.verification_uri_complete || oidcDevice.verification_uri).then(() => toast.success(t('memberOidcCopied'))).catch((error) => toast.error(error instanceof Error ? error.message : String(error))); }}><Copy className="mr-1 h-4 w-4" />{t('memberOidcCopyLink')}</Button>
                    </div>
                  </>}
                  {oidcLoading && <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm text-muted-foreground">{t('memberOidcWaiting')}</span><Button variant="ghost" size="sm" onClick={cancelOidc}>{t('cancel')}</Button></div>}
                </section>
              )}
              <div className="flex flex-col gap-1.5">
                <label className="text-[13px] font-medium text-foreground">{t('roomPassword')}</label>
                <Input type="password" name="jukebox-room-password" autoComplete="current-password" value={draftPassword} onChange={(event) => setDraftPassword(event.target.value)} />
              </div>
              <div className="flex items-center justify-between"><span className="text-sm text-foreground">{t('autoListen')}</span><Switch checked={settings.autoListen} onCheckedChange={(checked) => ctrl.setAutoListen(checked)} /></div>
              <div className="flex items-center justify-between"><span className="text-sm text-foreground">{t('showMiniPlayer')}</span><Switch checked={settings.showMiniPlayer} onCheckedChange={(checked) => storeActions.setShowMiniPlayer(checked)} /></div>
              {state.rooms.length > 0 && (
                <div className="flex flex-col gap-2">
                  <span className="text-xs font-medium text-muted-foreground">{t('roomLabel')}</span>
                  <div className="flex flex-col gap-1.5">
                    {state.rooms.map((room: RoomSummary) => (
                      <Button
                        key={room.id}
                        variant={room.id === state.currentRoomId ? 'default' : 'outline'}
                        className="justify-between"
                        onClick={() => {
                          if (roomProtected(room) && !bypassRoomPassword(room)) {
                            setPasswordRoom(room);
                            setJoinPasswordDraft(null);
                            ctrl.setSettingsModalOpen(false);
                            return;
                          }
                          void handleJoinRoom(room.id);
                          ctrl.setSettingsModalOpen(false);
                        }}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">{roomProtected(room) && <LockKeyhole className="h-3.5 w-3.5 shrink-0" />}<span className="truncate">{room.name}</span></span>
                        {room.listener_count !== undefined && <span className="ml-2 text-xs opacity-75">{t('listenersCount', { count: String(room.listener_count) })}</span>}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </fieldset>
          </ResponsiveModalBody>
          {state.identity && <div className="px-4 pb-3"><Button variant="outline" disabled={oidcLoading} onClick={() => { cancelOidc(); void ctrl.logout().then(() => ctrl.setSettingsModalOpen(false)).catch((error) => toast.error(error instanceof Error ? error.message : String(error))); }}>{t('logout')}</Button></div>}
          <ResponsiveModalFooter>
            {state.connStatus === 'online' && <Button variant="outline" onClick={() => ctrl.disconnect()}>{t('disconnect')}</Button>}
            <Button disabled={!hydrated || oidcLoading} onClick={() => void handleSaveAndConnect()}>{t('saveAndConnect')}</Button>
          </ResponsiveModalFooter>
        </ResponsiveModalContent>
      </ResponsiveModal>

      <ResponsiveModal open={passwordRoom !== null} onOpenChange={(open) => { if (!open) { setPasswordRoom(null); setJoinPasswordDraft(null); } }}>
        <ResponsiveModalContent>
          <ResponsiveModalHeader>
            <ResponsiveModalTitle>{t('roomPasswordTitle')}</ResponsiveModalTitle>
            <ResponsiveModalDescription>{passwordRoom?.name} · {t('roomPasswordHint')}</ResponsiveModalDescription>
          </ResponsiveModalHeader>
          <ResponsiveModalBody>
            <Input type="password" name="jukebox-room-password" autoComplete="current-password" disabled={!hydrated} autoFocus value={roomPasswordDraft} onChange={(event) => setRoomPasswordDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && roomPasswordDraft && !passwordSubmitting) void handlePasswordJoin(); }} />
          </ResponsiveModalBody>
          <ResponsiveModalFooter>
            <Button variant="outline" onClick={() => { setPasswordRoom(null); setJoinPasswordDraft(null); }}>{t('cancel')}</Button>
            <Button disabled={!hydrated || !roomPasswordDraft || passwordSubmitting} onClick={() => void handlePasswordJoin()}>{t('joinRoom')}</Button>
          </ResponsiveModalFooter>
        </ResponsiveModalContent>
      </ResponsiveModal>
    </>
  );
}
