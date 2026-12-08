import { Badge, Button, Input, ResponsiveModal, ResponsiveModalBody, ResponsiveModalContent, ResponsiveModalFooter, ResponsiveModalHeader, ResponsiveModalTitle, Spinner } from '@orahako/ui-primitives';
import { ArrowRight, LockKeyhole, LogOut, Pause, Play, SkipForward, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { formatDurationMs, roomCredentialKey } from '../config';
import type { YuzuError, RoomSummary } from '../protocol/types';
import type { ViewProps } from '../views/props';
import { Slider } from '../slider';
import { VolumeControl } from '../volume-control';

interface RoomPickerProps extends Pick<ViewProps, 't' | 'state' | 'ctrl'> {
  onOpenSettings: () => void;
  /** A direct-link room that still needs a password, surfaced by the shell. */
  initialRoom?: { id: string; password?: string } | null;
  onInitialRoomHandled?: () => void;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorCode(error: unknown): string {
  return typeof (error as YuzuError)?.code === 'string' ? String((error as YuzuError).code) : '';
}

function roomProtected(room: RoomSummary): boolean {
  return room.guest_access?.mode === 'static_password' || room.guest_access?.mode === 'rotating_code';
}

export function RoomPicker({ t, state, ctrl, onOpenSettings, initialRoom, onInitialRoomHandled }: RoomPickerProps) {
  const [pendingRoom, setPendingRoom] = useState<RoomSummary | null>(null);
  const [passwordDraft, setPasswordDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [directId, setDirectId] = useState('');
  const [directPassword, setDirectPassword] = useState('');
  const [positionMs, setPositionMs] = useState(() => ctrl.getDisplayPositionMs());
  const [seekDraft, setSeekDraft] = useState<number | null>(null);
  const [roomVolume, setRoomVolume] = useState<number | null | undefined>(undefined);
  const [volumeError, setVolumeError] = useState('');
  const [volumeSaving, setVolumeSaving] = useState(false);

  const canControl = Boolean(state.capabilities.controller);
  const current = state.playback?.current ?? null;
  const durationMs = current?.duration_ms ?? 0;
  const currentRoom = state.rooms.find((room) => room.id === state.currentRoomId);
  const providerId = current?.track_ref.split(':')[0] ?? '';
  const providerName = state.providers.find((provider) => provider.id === providerId)?.name ?? '';

  const bypassRoomPassword = (room: RoomSummary) => Boolean(
    state.identity && (
      state.identity.roles.includes('room_admin')
      || (room.id === state.currentRoomId && canControl)
      || room.guest_access?.trusted_roles?.some((role) => state.identity?.roles.includes(role))
    ),
  );

  useEffect(() => {
    if (!state.playback?.playing) return;
    const timer = setInterval(() => setPositionMs(ctrl.getDisplayPositionMs()), 500);
    return () => clearInterval(timer);
  }, [ctrl, state.playback]);
  useEffect(() => { setSeekDraft(null); }, [current?.entry_id, state.currentRoomId]);

  useEffect(() => {
    if (!initialRoom) return;
    setPendingRoom({ id: initialRoom.id, name: initialRoom.id });
    setPasswordDraft(initialRoom.password ?? ctrl.getRoomPassword(initialRoom.id));
    onInitialRoomHandled?.();
  }, [initialRoom, ctrl, onInitialRoomHandled]);

  useEffect(() => {
    if (!canControl || !state.currentRoomId) {
      setRoomVolume(undefined);
      return;
    }
    let cancelled = false;
    setRoomVolume(undefined);
    setVolumeError('');
    void ctrl.roomOutput(state.currentRoomId)
      .then((output) => { if (!cancelled) setRoomVolume(output.volume); })
      .catch((error) => { if (!cancelled) setVolumeError(errorText(error)); });
    return () => { cancelled = true; };
  }, [ctrl, canControl, state.currentRoomId]);

  const saveVolume = (value: number) => {
    if (volumeSaving || !state.currentRoomId) return;
    setVolumeSaving(true);
    const clamp = Math.max(0, Math.min(100, Math.round(value)));
    void ctrl.setRoomOutput(state.currentRoomId, clamp)
      .then(() => setRoomVolume(clamp))
      .catch((error) => { toast.error(errorText(error)); setVolumeError(errorText(error)); })
      .finally(() => setVolumeSaving(false));
  };

  const join = (room: RoomSummary, password?: string) => {
    if (submitting) return;
    setSubmitting(true);
    void ctrl.joinRoom(room.id, password || undefined)
      .then(() => {
        setPendingRoom(null);
        setPasswordDraft('');
      })
      .catch((error) => {
        const code = errorCode(error);
        if (code === 'forbidden') {
          // Drop the stored credential so the next attempt cannot silently replay it.
          ctrl.getRoomPassword(room.id);
          setPendingRoom(room);
          setPasswordDraft('');
          toast.error(errorText(error));
          return;
        }
        toast.error(errorText(error));
        if (code === 'not_found') void ctrl.refreshRooms().catch(() => {});
        setPendingRoom(null);
      })
      .finally(() => setSubmitting(false));
  };

  const chooseRoom = (room: RoomSummary) => {
    if (room.id === state.currentRoomId) return;
    if (roomProtected(room) && !bypassRoomPassword(room)) {
      setPendingRoom(room);
      setPasswordDraft(ctrl.getRoomPassword(room.id));
      return;
    }
    join(room);
  };

  const submitPassword = () => {
    if (!pendingRoom || !passwordDraft || submitting) return;
    join(pendingRoom, passwordDraft);
  };

  const displayed = Math.max(0, Math.min(seekDraft ?? positionMs, durationMs));

  if (state.connStatus !== 'online') {
    return (
      <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 px-6 text-center">
        <Users className="h-6 w-6 text-muted-foreground" />
        <p className="text-[13px] text-muted-foreground">{state.connStatus === 'connecting' ? t('statusConnecting') : t('statusOffline')}</p>
        <Button size="sm" onClick={onOpenSettings}>{t('shellConnectServer')}</Button>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-3" data-yuzu-room-picker="">
      <section className="rounded-xl border border-border p-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-[14px] font-semibold text-foreground">{currentRoom?.name || state.currentRoomName || t('noRoomSelected')}</p>
          <Badge variant={state.connStatus === 'online' ? 'default' : 'secondary'}>{t('statusOnline')}</Badge>
        </div>
        <p className="mt-1 truncate text-[11px] text-muted-foreground">
          {t('listenersCount', { count: String(state.listeners.length) })}
          {providerName ? ` · ${providerName}` : ''}
        </p>

        {current && (
          <div className="mt-2 flex flex-col gap-1">
            <p className="truncate text-[12px] font-medium text-foreground">{current.title}</p>
            <p className="truncate text-[11px] text-muted-foreground">{current.artist}</p>
            <Slider
              value={[displayed]}
              max={Math.max(durationMs, 1)}
              step={1000}
              disabled={!canControl || durationMs <= 0}
              aria-label={t('playbackPosition')}
              onValueChange={(values) => { if (values[0] !== undefined) setSeekDraft(values[0]); }}
              onValueCommit={(values) => {
                setSeekDraft(null);
                if (values[0] !== undefined && canControl) void ctrl.seekRoom(values[0]).catch((error) => toast.error(errorText(error)));
              }}
              onPointerCancel={() => setSeekDraft(null)}
              onBlur={() => setSeekDraft(null)}
            />
            <div className="flex justify-between text-[10px] tabular-nums text-muted-foreground">
              <span>{formatDurationMs(displayed)}</span>
              <span>{formatDurationMs(durationMs)}</span>
            </div>
          </div>
        )}

        {canControl && current && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" onClick={() => void (state.playback?.playing ? ctrl.pauseRoom() : ctrl.resumeRoom()).catch((error) => toast.error(errorText(error)))}>
              {state.playback?.playing ? <><Pause className="mr-1 h-3.5 w-3.5" />{t('roomPause')}</> : <><Play className="mr-1 h-3.5 w-3.5" />{t('roomResume')}</>}
            </Button>
            <Button size="sm" variant="outline" onClick={() => void ctrl.skipRoom().catch((error) => toast.error(errorText(error)))}>
              <SkipForward className="mr-1 h-3.5 w-3.5" />{t('roomSkip')}
            </Button>
          </div>
        )}

        {canControl && state.currentRoomId && (
          <div className="mt-2 flex flex-col gap-1">
            <p className="text-[11px] text-muted-foreground">{t('shellRoomOutput')}</p>
            {volumeError ? <p className="break-words text-[11px] text-destructive">{volumeError}</p> : roomVolume === undefined ? <Spinner className="h-4 w-4" /> : roomVolume === null ? (
              <Button size="sm" variant="outline" disabled={volumeSaving} onClick={() => saveVolume(50)}>{t('roomOutputSet')}</Button>
            ) : (
              <VolumeControl value={roomVolume / 100} onChange={(value) => saveVolume(value * 100)} label={t('shellRoomOutput')} disabled={volumeSaving} />
            )}
          </div>
        )}
      </section>

      <section className="flex min-w-0 flex-col gap-1">
        <p className="px-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t('shellRooms')}</p>
        {state.rooms.length === 0 ? <p className="px-1 py-2 text-[12px] text-muted-foreground">{t('noRoomSelected')}</p> : state.rooms.map((room) => (
          <button
            key={room.id}
            type="button"
            disabled={room.id === state.currentRoomId}
            onClick={() => chooseRoom(room)}
            className="flex min-w-0 items-center gap-2 rounded-lg border border-border px-2 py-1.5 text-left hover:bg-muted/50 disabled:opacity-60"
          >
            {roomProtected(room) && <LockKeyhole className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
            <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{room.name}</span>
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {room.id === state.currentRoomId ? t('shellCurrent') : room.listener_count !== undefined ? t('listenersCount', { count: String(room.listener_count) }) : ''}
            </span>
          </button>
        ))}
      </section>

      <section className="flex min-w-0 flex-col gap-1.5">
        <p className="px-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t('shellRoomId')}</p>
        <div className="flex min-w-0 gap-1.5">
          <Input className="min-w-0 flex-1" value={directId} onChange={(event) => setDirectId(event.target.value)} placeholder={t('shellRoomId')} aria-label={t('shellRoomId')} />
          <Input type="password" className="min-w-0 flex-[0.8]" value={directPassword} onChange={(event) => setDirectPassword(event.target.value)} placeholder={t('roomPassword')} aria-label={t('roomPassword')} />
          <Button
            size="sm"
            className="shrink-0"
            disabled={!directId.trim() || submitting}
            onClick={() => {
              const id = directId.trim();
              if (!id) return;
              const saved = ctrl.getRoomPassword(id);
              const password = directPassword || saved;
              if (!password) {
                setPendingRoom({ id, name: id });
                setPasswordDraft('');
                return;
              }
              join({ id, name: id }, password);
            }}
          >
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </section>

      {state.currentRoomId && (
        <Button variant="outline" size="sm" onClick={() => void ctrl.leaveRoom().catch((error) => toast.error(errorText(error)))}>
          <LogOut className="mr-1 h-3.5 w-3.5" />{t('leaveRoom')}
        </Button>
      )}

      <ResponsiveModal open={pendingRoom !== null} onOpenChange={(open) => { if (!open) { setPendingRoom(null); setPasswordDraft(''); } }}>
        <ResponsiveModalContent>
          <ResponsiveModalHeader>
            <ResponsiveModalTitle>{t('roomPasswordTitle')}</ResponsiveModalTitle>
          </ResponsiveModalHeader>
          <ResponsiveModalBody className="flex flex-col gap-2">
            <p className="text-sm text-muted-foreground">{pendingRoom?.name} · {t('roomPasswordHint')}</p>
            <Input
              type="password"
              name="jukebox-room-password"
              autoComplete="current-password"
              autoFocus
              value={passwordDraft}
              onChange={(event) => setPasswordDraft(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') submitPassword(); }}
            />
          </ResponsiveModalBody>
          <ResponsiveModalFooter>
            <Button variant="outline" onClick={() => { setPendingRoom(null); setPasswordDraft(''); }}>{t('cancel')}</Button>
            <Button disabled={!passwordDraft || submitting} onClick={submitPassword}>{t('joinRoom')}</Button>
          </ResponsiveModalFooter>
        </ResponsiveModalContent>
      </ResponsiveModal>
    </div>
  );
}
