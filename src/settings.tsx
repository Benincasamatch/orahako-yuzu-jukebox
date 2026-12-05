import type { DerivedComponentProps, ObservableSource } from '@orahako/sdk';
import { Button, Input, SettingsSection, Slider, Switch } from '@orahako/ui-primitives';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { YuzuControllerActions, YuzuControllerState } from './controller';
import type { YuzuDictionary } from './i18n';
import type { yuzuStore } from './store';

export interface YuzuSettingsInject {
  hooks: {
    state: ObservableSource<YuzuControllerState>;
  };
  controller: YuzuControllerActions;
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
  controller: ctrl,
}: YuzuSettingsProps) {
  const settings = useStore();
  const state = useControllerState();

  const [serverUrl, setServerUrl] = useState(settings.serverUrl);
  const [nickname, setNickname] = useState(settings.nickname);

  useEffect(() => {
    setServerUrl(settings.serverUrl);
    setNickname(settings.nickname);
  }, [settings.serverUrl, settings.nickname]);

  const handleSave = async () => {
    try {
      await ctrl.connectAndJoin({
        serverUrl,
        nickname,
        roomId: state.currentRoomId || settings.lastRoomId || undefined,
      });
      toast.success(t('statusOnline'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <SettingsSection title={t('settingsTitle')}>
        <div className="flex flex-col gap-3 p-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-foreground">{t('serverUrl')}</label>
            <Input value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-foreground">{t('nickname')}</label>
            <Input value={nickname} onChange={(e) => setNickname(e.target.value)} />
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-sm text-foreground">{t('autoListen')}</span>
            <Switch
              checked={settings.autoListen}
              onCheckedChange={(checked) => ctrl.setAutoListen(checked)}
            />
          </div>

          <div className="flex items-center justify-between">
            <span className="text-sm text-foreground">{t('showMiniPlayer')}</span>
            <Switch
              checked={settings.showMiniPlayer}
              onCheckedChange={(checked) => storeActions.setShowMiniPlayer(checked)}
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

          <div className="flex justify-end gap-2 pt-2">
            {state.connStatus === 'online' && (
              <Button variant="outline" onClick={() => ctrl.disconnect()}>
                {t('disconnect')}
              </Button>
            )}
            <Button onClick={() => void handleSave()}>{t('saveAndConnect')}</Button>
          </div>
        </div>
      </SettingsSection>
    </div>
  );
}
