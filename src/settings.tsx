import type { DerivedComponentProps, ObservableSource } from '@orahako/sdk';
import {
  Button,
  GroupedList,
  GroupedListItem,
  Input,
  SettingsSection,
  Spinner,
  Switch,
} from '@orahako/ui-primitives';
import { Copy, ExternalLink, LogIn, LogOut, Shield, Smartphone } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { normalizeHttpBase } from './config';
import type { YuzuControllerActions, YuzuControllerState } from './controller';
import type { YuzuDictionary } from './i18n';
import { PlaybackOffsetControl } from './playback-offset-control';
import type { OidcConfig, OidcDeviceAuthorization } from './protocol/types';
import { ServerUrlField } from './server-url-field';
import type { yuzuStore } from './store';
import { useConnectionDrafts } from './use-connection-drafts';
import { VolumeControl } from './volume-control';

export interface YuzuSettingsInject {
  hooks: {
    state: ObservableSource<YuzuControllerState>;
    hydrated: ObservableSource<boolean>;
  };
  controller: YuzuControllerActions;
  isNative: boolean;
  onOpenAdmin: () => void;
  requestBatteryOptimizationExemption: () => Promise<boolean>;
}

export type YuzuSettingsProps = DerivedComponentProps<
  Record<string, never>,
  YuzuDictionary,
  undefined,
  typeof yuzuStore,
  YuzuSettingsInject
>;

export function YuzuSettingsCategory({
  t,
  useStore,
  actions: storeActions,
  useState: useControllerState,
  useHydrated,
  controller: ctrl,
  isNative,
  onOpenAdmin,
  requestBatteryOptimizationExemption,
}: YuzuSettingsProps) {
  const settings = useStore();
  const state = useControllerState();
  const hydrated = useHydrated();
  const canAdmin = Boolean(state.identity?.roles.some((role) => role === 'room_admin' || role === 'media_admin'));
  const { serverUrl, nickname, setServerUrl, setNickname, clear } = useConnectionDrafts(settings, storeActions, hydrated);
  const normalizedServerUrl = normalizeHttpBase(serverUrl);

  const [oidcConfig, setOidcConfig] = useState<OidcConfig | null>(null);
  const [oidcDevice, setOidcDevice] = useState<OidcDeviceAuthorization | null>(null);
  const [oidcLoading, setOidcLoading] = useState(false);
  const oidcAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    setOidcConfig(null);
    setOidcDevice(null);
    setOidcLoading(false);
    void ctrl.getOidcConfig()
      .then((config) => { if (active) setOidcConfig(config); })
      .catch(() => {});
    return () => {
      active = false;
      oidcAbort.current?.abort();
      oidcAbort.current = null;
    };
  }, [ctrl, state.serverUrl]);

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

  const handleSave = async () => {
    try {
      await ctrl.connectAndJoin({
        serverUrl,
        nickname,
        roomId: normalizedServerUrl === settings.serverUrl
          ? state.currentRoomId || settings.lastRoomId || undefined
          : undefined,
      });
      clear();
      toast.success(t('statusOnline'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-5 pb-6">
      {/* Connection & Account section */}
      <SettingsSection title={t('settingsTitle')}>
        <fieldset disabled={!hydrated} className="flex min-w-0 flex-col gap-3.5 rounded-2xl bg-card p-4 shadow-xs ring-1 ring-border/50">
          <ServerUrlField
            t={t}
            serverUrl={serverUrl}
            customServers={settings.customServers}
            onChange={setServerUrl}
            onRemoveCustomServer={storeActions.removeCustomServer}
            inputId="yuzu-settings-server"
            nestedSelect
            inputClassName="min-w-0"
          />

          <div className="flex flex-col gap-1.5">
            <label htmlFor="yuzu-settings-nickname" className="text-xs font-medium text-muted-foreground">{t('nickname')}</label>
            <Input
              id="yuzu-settings-nickname"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              className="min-w-0"
            />
          </div>

          {/* Member OIDC login */}
          {oidcConfig && (!state.identity || state.identity.kind === 'guest') && (
            <div className="flex flex-col gap-2.5 rounded-xl bg-muted/40 p-3">
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                disabled={oidcLoading || normalizedServerUrl !== state.serverUrl}
                onClick={() => void startOidc()}
              >
                {oidcLoading ? <Spinner className="mr-2 h-4 w-4" /> : <LogIn className="mr-2 h-4 w-4" />}
                {t('memberOidcLogin')}
              </Button>
              {normalizedServerUrl !== state.serverUrl && (
                <p className="text-xs text-muted-foreground">{t('memberOidcConnectFirst')}</p>
              )}
              {oidcDevice && (
                <>
                  <p className="text-xs text-muted-foreground">{t('memberOidcHint')}</p>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background/70 px-3 py-2">
                    <span className="text-xs text-muted-foreground">{t('memberOidcUserCode')}</span>
                    <strong className="break-all font-mono text-sm tracking-wider">{oidcDevice.user_code}</strong>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => window.open(oidcDevice.verification_uri_complete || oidcDevice.verification_uri, '_blank', 'noopener,noreferrer')}>
                      <ExternalLink className="mr-1 h-3.5 w-3.5" />{t('memberOidcOpenBrowser')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const clipboard = navigator.clipboard;
                        if (!clipboard) { toast.error(t('clipboardUnavailable')); return; }
                        void clipboard.writeText(oidcDevice.verification_uri_complete || oidcDevice.verification_uri)
                          .then(() => toast.success(t('memberOidcCopied')))
                          .catch((error) => toast.error(error instanceof Error ? error.message : String(error)));
                      }}
                    >
                      <Copy className="mr-1 h-3.5 w-3.5" />{t('memberOidcCopyLink')}
                    </Button>
                  </div>
                </>
              )}
              {oidcLoading && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">{t('memberOidcWaiting')}</span>
                  <Button variant="ghost" size="sm" onClick={cancelOidc}>{t('cancel')}</Button>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {state.identity && (
              <Button
                variant="ghost"
                size="sm"
                className="mr-auto text-muted-foreground"
                disabled={oidcLoading}
                onClick={() => {
                  cancelOidc();
                  void ctrl.logout().catch((error) => toast.error(error instanceof Error ? error.message : String(error)));
                }}
              >
                <LogOut className="mr-1.5 h-3.5 w-3.5" />{t('logout')}
              </Button>
            )}
            {state.connStatus === 'online' && (
              <Button variant="outline" size="sm" onClick={() => ctrl.disconnect()}>
                {t('disconnect')}
              </Button>
            )}
            <Button size="sm" onClick={() => void handleSave()}>
              {t('saveAndConnect')}
            </Button>
          </div>
        </fieldset>
      </SettingsSection>

      {/* Playback & Sync section */}
      <SettingsSection title={t('playbackSettings')}>
        <fieldset disabled={!hydrated} className="flex min-w-0 flex-col gap-3">
          <GroupedList inset="edge">
            <GroupedListItem
              title={t('autoListen')}
              trailing={(
                <Switch
                  checked={settings.autoListen}
                  onCheckedChange={(checked) => ctrl.setAutoListen(checked)}
                />
              )}
            />
            <GroupedListItem
              title={t('showMiniPlayer')}
              trailing={(
                <Switch
                  checked={settings.showMiniPlayer}
                  onCheckedChange={(checked) => storeActions.setShowMiniPlayer(checked)}
                />
              )}
            />
            {canAdmin && (
              <GroupedListItem
                icon={<Shield className="h-4 w-4 text-muted-foreground" />}
                title={t('adminTitle')}
                chevron
                onClick={onOpenAdmin}
              />
            )}
            {isNative && (
              <GroupedListItem
                icon={<Smartphone className="h-4 w-4 text-muted-foreground" />}
                title={t('batteryOptimizationExemption')}
                chevron
                onClick={() => {
                  void requestBatteryOptimizationExemption().then((opened) => {
                    if (!opened) toast.info(t('batteryOptimizationUnavailable'));
                  }).catch((error: unknown) => toast.error(error instanceof Error ? error.message : String(error)));
                }}
              />
            )}
          </GroupedList>

          {/* Local volume is useful on Web/Desktop PWA; mobile uses hardware volume keys */}
          {!isNative && (
            <div className="flex flex-col gap-2 rounded-2xl bg-card p-4 shadow-xs ring-1 ring-border/50">
              <span className="text-xs font-medium text-foreground">{t('volume')}</span>
              <VolumeControl
                value={settings.volume}
                onChange={(next) => ctrl.setVolume(next)}
                label={t('volume')}
                className="w-full"
                sliderClassName="flex-1"
              />
            </div>
          )}

          <div className="flex flex-col gap-2 rounded-2xl bg-card p-4 shadow-xs ring-1 ring-border/50">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-foreground">{t('playbackOffset')}</span>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                disabled={settings.playbackOffsetMs === 0}
                onClick={() => ctrl.setPlaybackOffsetMs(0)}
              >
                {t('playbackOffsetReset')}
              </Button>
            </div>
            <PlaybackOffsetControl
              value={settings.playbackOffsetMs}
              onChange={(next) => ctrl.setPlaybackOffsetMs(next)}
              label={t('playbackOffset')}
            />
            <p className="text-xs text-muted-foreground">{t('playbackOffsetHint')}</p>
          </div>
        </fieldset>
      </SettingsSection>
    </div>
  );
}
