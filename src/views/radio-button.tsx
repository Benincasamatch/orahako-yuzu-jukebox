import type { Translator } from '@orahako/sdk';
import {
  Button,
  ResponsiveModal,
  ResponsiveModalBody,
  ResponsiveModalContent,
  ResponsiveModalFooter,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
  Spinner,
} from '@orahako/ui-primitives';
import { Radio } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { YuzuControllerActions, YuzuControllerState } from '../controller';
import type { YuzuDictionary } from '../i18n';

const RADIO_MODES = [
  { key: 'radioModeSequential', shuffle: false, once: false },
  { key: 'radioModeShuffle', shuffle: true, once: false },
  { key: 'radioModeOnce', shuffle: false, once: true },
] as const;

export function YuzuRadioPlayButton({ source, state, ctrl, t, disabled = false, onNeedRoom }: {
  source: string;
  state: YuzuControllerState;
  ctrl: YuzuControllerActions;
  t: Translator<YuzuDictionary>;
  disabled?: boolean;
  onNeedRoom?: () => void;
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
    if (!state.currentRoomId) {
      if (onNeedRoom) onNeedRoom();
      else toast.error(t('libNeedRoom'));
      return;
    }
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
      if (request === generation.current) toast.error(error instanceof Error ? error.message : String(error));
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
