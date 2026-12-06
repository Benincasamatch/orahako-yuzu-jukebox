import type { DerivedComponentProps, ObservableSource, PluginAppearanceService } from '@orahako/sdk';
import { Button, Input, ResponsiveSelect, SettingsSection, Slider, Switch } from '@orahako/ui-primitives';
import { toast } from 'sonner';
import { useSyncExternalStore } from 'react';
import { useConnectionDrafts } from './use-connection-drafts';
import { DEFAULT_SERVER_URLS, normalizeHttpBase } from './config';
import type { YuzuControllerActions, YuzuControllerState } from './controller';
import type { YuzuDictionary } from './i18n';
import type { yuzuStore } from './store';

export interface YuzuSettingsInject {
  hooks: {
    state: ObservableSource<YuzuControllerState>;
    hydrated: ObservableSource<boolean>;
  };
  controller: YuzuControllerActions;
  appearance?: PluginAppearanceService;
  isNative: boolean;
  requestBatteryOptimizationExemption: () => Promise<boolean>;
}

export type YuzuSettingsProps = DerivedComponentProps<
  Record<string, never>,
  YuzuDictionary,
  undefined,
  typeof yuzuStore,
  YuzuSettingsInject
>;

const subscribeWithoutAppearance = () => () => {};
const absentAppearanceSnapshot = () => undefined;

export function YuzuSettingsCategory({
  t,
  useStore,
  actions: storeActions,
  useState: useControllerState,
  useHydrated,
  controller: ctrl,
  appearance,
  isNative,
  requestBatteryOptimizationExemption,
}: YuzuSettingsProps) {
  const settings = useStore();
  const state = useControllerState();

  const hydrated = useHydrated();
  const { serverUrl, nickname, setServerUrl, setNickname, clear } = useConnectionDrafts(settings, storeActions, hydrated);
  const theme = useSyncExternalStore(appearance?.subscribe ?? subscribeWithoutAppearance,
    appearance?.getSnapshot ?? absentAppearanceSnapshot);
  const normalizedServerUrl = normalizeHttpBase(serverUrl);
  const serverPreset = serverUrl.trim() && DEFAULT_SERVER_URLS.includes(normalizedServerUrl) ? normalizedServerUrl : 'custom';
  const serverItems = [
    ...DEFAULT_SERVER_URLS.map((url) => ({ value: url, label: new URL(url).host })),
    { value: 'custom', label: t('customServer') },
  ];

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
    <div className="flex min-w-0 flex-col gap-4">
      <SettingsSection title={t('settingsTitle')}>
        <fieldset disabled={!hydrated} className="flex min-w-0 flex-col gap-3 p-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="yuzu-settings-server" className="text-xs font-medium text-foreground">{t('serverUrl')}</label>
            <ResponsiveSelect
              id="yuzu-settings-server-preset"
              value={serverPreset}
              onValueChange={(value) => setServerUrl(value === 'custom' ? '' : value)}
              items={serverItems}
              title={t('serverUrl')}
              ariaLabel={t('serverUrl')}
              nested
              className="min-w-0"
            />
            <Input
              id="yuzu-settings-server"
              type="url"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              autoCapitalize="none"
              spellCheck={false}
              className="min-w-0"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="yuzu-settings-nickname" className="text-xs font-medium text-foreground">{t('nickname')}</label>
            <Input
              id="yuzu-settings-nickname"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              className="min-w-0"
            />
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <span className="min-w-0 break-words text-sm text-foreground">{t('autoListen')}</span>
            <Switch
              checked={settings.autoListen}
              onCheckedChange={(checked) => ctrl.setAutoListen(checked)}
              className="shrink-0"
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 break-words text-sm text-foreground">{t('showMiniPlayer')}</span>
            <Switch
              checked={settings.showMiniPlayer}
              onCheckedChange={(checked) => storeActions.setShowMiniPlayer(checked)}
              className="shrink-0"
            />
          </div>

          <div className="flex flex-col gap-1.5 pt-1">
            <span className="text-xs font-medium text-foreground">
              {t('volume')} ({Math.round(settings.volume * 100)}%)
            </span>
            <Slider
              value={[Math.round(settings.volume * 100)]}
              max={100}
              step={1}
              onValueChange={(values) => {
                if (values[0] !== undefined) {
                  ctrl.setVolume(values[0] / 100);
                }
              }}
            />
          </div>

          {appearance && theme && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm">{t('hostDarkMode')}</span>
              <Switch checked={theme.isDark} onCheckedChange={(checked) => appearance.setColorMode(checked ? 'dark' : 'light')} />
            </div>
          )}
          {isNative && (
            <Button variant="outline" onClick={() => {
              void requestBatteryOptimizationExemption().then((opened) => {
                if (!opened) toast.info(t('batteryOptimizationUnavailable'));
              }).catch((error: unknown) => toast.error(error instanceof Error ? error.message : String(error)));
            }}>{t('batteryOptimizationExemption')}</Button>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            {state.connStatus === 'online' && (
              <Button variant="outline" onClick={() => ctrl.disconnect()}>
                {t('disconnect')}
              </Button>
            )}
            <Button className="h-auto min-h-9 whitespace-normal text-center" onClick={() => void handleSave()}>{t('saveAndConnect')}</Button>
          </div>
        </fieldset>
      </SettingsSection>
    </div>
  );
}
