import { useEffect, useState } from 'react';
import type { YuzuPluginSettingsState, YuzuStoreHandle } from './store';

type DraftActions = Pick<YuzuStoreHandle['actions'], 'setFormDraft' | 'clearFormDraft'>;

export function useConnectionDrafts(settings: YuzuPluginSettingsState, actions: DraftActions, hydrated: boolean) {
  const savedServer = settings.formDrafts?.['connection.serverUrl'] ?? settings.serverUrl;
  const savedNickname = settings.formDrafts?.['connection.nickname'] ?? settings.nickname;
  const [serverUrl, setServerUrl] = useState(savedServer);
  const [nickname, setNickname] = useState(savedNickname);
  useEffect(() => { setServerUrl(savedServer); }, [savedServer, hydrated]);
  useEffect(() => { setNickname(savedNickname); }, [savedNickname, hydrated]);
  useEffect(() => {
    if (!hydrated || (serverUrl === savedServer && nickname === savedNickname)) return;
    const timer = setTimeout(() => {
      actions.setFormDraft('connection.serverUrl', serverUrl);
      actions.setFormDraft('connection.nickname', nickname);
    }, 400);
    return () => clearTimeout(timer);
  }, [actions, hydrated, serverUrl, nickname, savedServer, savedNickname]);
  const clear = () => {
    actions.clearFormDraft('connection.serverUrl');
    actions.clearFormDraft('connection.nickname');
  };
  return { serverUrl, nickname, setServerUrl, setNickname, clear };
}