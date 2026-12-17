import type { DerivedComponentProps, ObservableSource } from '@orahako/sdk';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Input,
  ResponsiveModal,
  ResponsiveModalBody,
  ResponsiveModalContent,
  ResponsiveModalDescription,
  ResponsiveModalFooter,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FilterChips,
  GroupedList,
  GroupedListItem,
  ResponsiveSelect,
  SwipeableTabsPanels,
  Spinner,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@orahako/ui-primitives';
import { Copy, ExternalLink, History, KeyRound, LogOut, MoreHorizontal, Music, Plus, RefreshCw, Search, Settings2, Trash2, Users } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { toast } from 'sonner';
import { toDataURL } from 'qrcode';
import { LyricsMatchModal, lyricsSourceLabel, type LyricsEditTarget } from './components/lyrics-match-modal';
import { sanitizeFormDraft } from './form-drafts';
import type { YuzuControllerActions, YuzuControllerState } from './controller';
import type { YuzuDictionary } from './i18n';
import { formatLyricsOffsetMs } from './player/lyrics';
import type {
  CacheOverview,
  CreateRoomInput,
  ExternalBindingCode,
  HistoryEntry,
  IntegrationInfo,
  IntegrationScopeBindingInfo,
  IntegrationSubjectLinkInfo,
  LocalMediaInfo,
  LyricsMappingSummary,
  OidcConfig,
  OidcDeviceAuthorization,
  PlayerInfo,
  PlayerCommandOp,
  PlaylistInfo,
  PrincipalInfo,
  ProviderInfo,
  QrLoginPollResult,
  RoomAccessCode,
  RoomAccessMode,
  RoomOutput,
  RoomPlayerInfo,
  RoomPolicy,
  RoomSummary,
  StatsEntry,
  UpdateRoomInput,
} from './protocol/types';
import type { yuzuStore } from './store';

export interface YuzuAdminInject {
  hooks: {
    state: ObservableSource<YuzuControllerState>;
    hydrated: ObservableSource<boolean>;
  };
  controller: YuzuControllerActions;
}

type AdminT = DerivedComponentProps<
  Record<string, never>,
  YuzuDictionary,
  undefined,
  typeof yuzuStore,
  YuzuAdminInject
>['t'];

export type YuzuAdminProps = DerivedComponentProps<
  Record<string, never>,
  YuzuDictionary,
  undefined,
  typeof yuzuStore,
  YuzuAdminInject
>;

interface AdminDraftPersistence {
  serverUrl: string;
  formDrafts: Record<string, string>;
  setFormDraft: (key: string, value: string) => void;
  clearFormDraft: (key: string) => void;
}

const AdminDraftContext = createContext<AdminDraftPersistence | null>(null);

function useAdminDraft<T>(key: string, fallback: T): [T, Dispatch<SetStateAction<T>>, () => void] {
  const persistence = useContext(AdminDraftContext)!;
  const persistenceRef = useRef(persistence);
  persistenceRef.current = persistence;
  const storageKey = `${persistence.serverUrl}:admin:${key}`;
  const raw = persistence.formDrafts[storageKey];
  const stored = useMemo(() => {
    if (raw === undefined) return undefined;
    try {
      const sanitized = sanitizeFormDraft(storageKey, raw);
      return sanitized === undefined ? undefined : JSON.parse(sanitized) as unknown;
    } catch {
      return undefined;
    }
  }, [raw, storageKey]);
  let initial: T = fallback;
  if (typeof stored === typeof fallback && stored !== null) {
    if (typeof fallback === 'object' && fallback !== null && !Array.isArray(stored)) {
      const fields = Object.entries(fallback).filter(([field, value]) => typeof (stored as Record<string, unknown>)[field] === typeof value);
      initial = { ...fallback, ...Object.fromEntries(fields.map(([field]) => [field, (stored as Record<string, unknown>)[field]])) };
    } else if (typeof fallback !== 'object') initial = stored as T;
  }
  const [draft, setDraft] = useState<{ key: string; value: T } | null>(null);
  const value = draft?.key === storageKey ? draft.value : initial;
  const valueRef = useRef(value);
  valueRef.current = value;
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<{ key: string; value: string } | null>(null);
  useEffect(() => () => {
    window.clearTimeout(timer.current);
    if (pending.current) persistenceRef.current.setFormDraft(pending.current.key, pending.current.value);
    pending.current = null;
    timer.current = undefined;
  }, [storageKey]);
  const setValue: Dispatch<SetStateAction<T>> = (next) => {
    const resolved = typeof next === 'function' ? (next as (previous: T) => T)(valueRef.current) : next;
    valueRef.current = resolved;
    setDraft({ key: storageKey, value: resolved });
    const encoded = sanitizeFormDraft(storageKey, JSON.stringify(resolved));
    if (encoded === undefined || encoded === pending.current?.value) return;
    window.clearTimeout(timer.current);
    if (encoded === raw) {
      pending.current = null;
      timer.current = undefined;
      return;
    }
    pending.current = { key: storageKey, value: encoded };
    timer.current = window.setTimeout(() => {
      if (pending.current) persistenceRef.current.setFormDraft(pending.current.key, pending.current.value);
      pending.current = null;
      timer.current = undefined;
    }, 500);
  };
  const clear = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    pending.current = null;
    setDraft(null);
    persistence.clearFormDraft(storageKey);
  };
  return [value, setValue, clear];
}

function CopySecretButton({ t, value }: { t: AdminT; value: string }) {
  return <Button variant="outline" size="sm" onClick={() => {
    const clipboard = navigator.clipboard;
    if (!clipboard) {
      toast.error(t('clipboardUnavailable'));
      return;
    }
    void clipboard.writeText(value).then(() => toast.success(t('adminCopied'))).catch((error) => toast.error(error instanceof Error ? error.message : String(error)));
  }}><Copy className="mr-1.5 h-4 w-4" />{t('adminCopy')}</Button>;
}

function ConfirmActionButton({ t, label, action, rotate = false, children }: {
  t: AdminT;
  label: string;
  action: () => Promise<void>;
  rotate?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await action();
      setOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  return <>
    <Button variant="outline" size="sm" className={rotate ? undefined : 'text-destructive'} aria-label={rotate ? t('adminRotateKey') : t('adminDelete')} onClick={() => setOpen(true)}>{children}</Button>
    <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
      <DialogContent><DialogHeader><DialogTitle>{rotate ? t('adminRotateConfirm') : t('adminDeleteConfirm')}</DialogTitle><DialogDescription>{label} · {rotate ? t('adminRotateHint') : t('adminDangerHint')}</DialogDescription></DialogHeader>
        <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>{t('cancel')}</Button><Button variant="destructive" disabled={busy} onClick={() => void submit()}>{busy && <Spinner className="mr-2 h-4 w-4" />}{t('adminConfirm')}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

function ProvidersPanel({ t, ctrl }: { t: AdminT; ctrl: YuzuControllerActions }) {
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setProviders(await ctrl.listProviders());
      setError('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setLoading(false);
    }
  }, [ctrl]);
  useEffect(() => { void refresh(); }, [refresh]);
  return <Card className="border-border bg-card"><CardContent className="flex flex-col gap-3 p-3">
    <div className="flex items-center justify-between gap-2"><p className="text-[15px] font-semibold">{t('adminProviders')}</p><Button variant="outline" size="sm" disabled={loading} aria-label={t('adminRefresh')} onClick={() => void refresh()}>{loading ? <Spinner className="h-4 w-4" /> : <RefreshCw className="h-4 w-4" />}</Button></div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!loading && !error && providers.length === 0 && <p className="text-sm text-muted-foreground">{t('adminProvidersEmpty')}</p>}
    {providers.map((provider) => <ProviderCredentialEditor key={provider.id} t={t} ctrl={ctrl} provider={provider} refresh={refresh} />)}
  </CardContent></Card>;
}

function ProviderCredentialEditor({ t, ctrl, provider, refresh }: {
  t: AdminT; ctrl: YuzuControllerActions; provider: ProviderInfo; refresh: () => Promise<void>;
}) {
  const [mode, setMode] = useState<'credential' | 'qr' | null>(null);
  const [payload, setPayload] = useState('');
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState<{ key: string; image: string; result: QrLoginPollResult } | null>(null);
  const [error, setError] = useState('');
  const generation = useRef(0);
  useEffect(() => () => { generation.current += 1; }, []);
  const qrComplete = qr?.result.status === 'ok' || qr?.result.status === 'expired';
  useEffect(() => {
    if (!qr?.key || qrComplete) return;
    let active = true;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const result = await ctrl.qrLoginPoll(provider.id, qr.key);
        if (!active) return;
        setQr((current) => current ? { ...current, result } : null);
        if (result.status === 'ok') {
          toast.success(t('adminCredentialSaved'));
          await refresh();
        } else if (result.status !== 'expired') timer = window.setTimeout(() => void poll(), 2000);
      } catch (failure) {
        if (active) setError(failure instanceof Error ? failure.message : String(failure));
      }
    };
    timer = window.setTimeout(() => void poll(), 2000);
    return () => { active = false; window.clearTimeout(timer); };
  }, [qr?.key, qrComplete, ctrl, provider.id, refresh, t]);
  const close = () => {
    generation.current += 1;
    setMode(null);
    setPayload('');
    setQr(null);
    setError('');
    setBusy(false);
  };
  const save = async () => {
    if (!payload.trim()) return;
    setBusy(true);
    setError('');
    try {
      await ctrl.setCredential(provider.id, payload.trim());
      close();
      toast.success(t('adminCredentialSaved'));
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  };
  const startQr = async () => {
    const current = ++generation.current;
    setMode('qr');
    setQr(null);
    setError('');
    setBusy(true);
    try {
      const start = await ctrl.qrLoginStart(provider.id);
      const image = await toDataURL(start.qr_content, { width: 264, margin: 2, color: { dark: '#000000', light: '#ffffff' } });
      if (generation.current !== current) return;
      setQr({ key: start.key, image, result: { status: 'waiting', message: '' } });
    } catch (failure) {
      if (generation.current === current) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (generation.current === current) setBusy(false);
    }
  };
  const status = provider.credential_status === 'ok' ? t('adminCredentialOk') : provider.credential_status === 'invalid' ? t('adminCredentialInvalid') : provider.credential_status === 'none' ? t('adminCredentialNone') : t('adminCredentialUnset');
  const qrStatus = qr?.result.status === 'scanned' ? t('adminQrScanned') : qr?.result.status === 'ok' ? t('adminQrOk') : qr?.result.status === 'expired' ? t('adminQrExpired') : t('adminQrWaiting');
  return <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 p-3">
    <div className="min-w-0"><p className="font-medium">{provider.name ?? provider.id}</p><p className="text-xs text-muted-foreground">{provider.id} · {status}{provider.account?.name ? ` · ${provider.account.name}` : ''}</p></div>
    {provider.credential_status !== 'none' && <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={() => { setError(''); setMode('credential'); }}>{t('adminSetCredential')}</Button><Button variant="outline" size="sm" onClick={() => void startQr()}>{t('adminQrLogin')}</Button></div>}
    <ResponsiveModal open={mode !== null} onOpenChange={(open) => { if (!open) close(); }}><ResponsiveModalContent><ResponsiveModalHeader><ResponsiveModalTitle>{provider.name ?? provider.id} · {mode === 'qr' ? t('adminQrLogin') : t('adminSetCredential')}</ResponsiveModalTitle><ResponsiveModalDescription>{mode === 'qr' ? t('adminQrHint') : t('adminCredentialHint')}</ResponsiveModalDescription></ResponsiveModalHeader>
      {mode === 'credential' ? <form id={`provider-credential-${provider.id}`} className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void save(); }}><label className="flex flex-col gap-1.5"><span className="text-xs font-medium text-muted-foreground">{t('adminCredentialPayload')}</span><textarea className="min-h-32 rounded-lg border border-border bg-background p-3 font-mono text-sm" value={payload} onChange={(event) => setPayload(event.target.value)} autoComplete="off" spellCheck={false} /></label></form> : <div className="flex flex-col items-center gap-3">{busy && <Spinner className="h-6 w-6" />}{qr && <><img src={qr.image} width={264} height={264} alt={t('adminQrLogin')} className="max-w-full rounded-lg" /><p role="status" className="text-sm">{qrStatus}</p>{qr.result.message && <p className="text-sm text-muted-foreground">{qr.result.message}</p>}</>}</div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <ResponsiveModalFooter><Button variant="outline" onClick={close}>{t('adminClose')}</Button>{mode === 'credential' ? <Button type="submit" form={`provider-credential-${provider.id}`} disabled={busy || !payload.trim()}>{busy && <Spinner className="mr-2 h-4 w-4" />}{t('adminSave')}</Button> : <Button disabled={busy} onClick={() => void startQr()}>{t('adminQrRestart')}</Button>}</ResponsiveModalFooter>
    </ResponsiveModalContent></ResponsiveModal>
  </div>;
}

function PlayerTelemetry({ t, ctrl, player, refresh }: { t: AdminT; ctrl: YuzuControllerActions; player: PlayerInfo; refresh: () => Promise<void> }) {
  const [volume, setVolume, clearVolume] = useAdminDraft(`player:${player.id}:remote-volume`, String(player.volume ?? 0));
  const [busy, setBusy] = useState(false);
  const command = async (op: PlayerCommandOp, value: number | boolean) => {
    setBusy(true);
    try {
      await ctrl.playerCommand(player.id, op, value);
      if (op === 'set_volume') clearVolume();
      toast.success(t('adminCommandSent'));
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  const parsedVolume = Number(volume);
  const canVolume = player.online && player.caps.includes('volume');
  const canMute = player.online && player.caps.includes('mute');
  return <div className="flex flex-col gap-2 rounded-lg bg-muted/40 p-2">
    <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs"><dt className="text-muted-foreground">{t('adminDevice')}</dt><dd className="break-all">{player.device || '—'}</dd><dt className="text-muted-foreground">{t('adminVersion')}</dt><dd>{player.version || '—'}</dd><dt className="text-muted-foreground">{t('adminCapabilities')}</dt><dd>{player.caps.join(', ') || '—'}</dd><dt className="text-muted-foreground">{t('adminLastSeen')}</dt><dd>{player.last_seen_at ? formatTime(player.last_seen_at) : '—'}</dd><dt className="text-muted-foreground">{t('adminConnectedAt')}</dt><dd>{player.connected_at ? formatTime(player.connected_at) : '—'}</dd><dt className="text-muted-foreground">{t('adminCurrentVolume')}</dt><dd>{player.volume ?? '—'}</dd><dt className="text-muted-foreground">{t('adminMuted')}</dt><dd>{player.muted === undefined ? '—' : player.muted ? t('adminEnabled') : t('adminDisabled')}</dd></dl>
    <div className="flex flex-wrap items-center gap-2"><label className="flex items-center gap-2 text-xs"><span>{t('adminRemoteVolume')}</span><Input className="w-20" type="number" min={0} max={100} step={1} disabled={!canVolume || busy} value={volume} onChange={(event) => setVolume(event.target.value)} /></label><Button variant="outline" size="sm" disabled={!canVolume || busy || !volume.trim() || !Number.isInteger(parsedVolume) || parsedVolume < 0 || parsedVolume > 100} onClick={() => void command('set_volume', parsedVolume)}>{t('adminApply')}</Button><Button variant="outline" size="sm" disabled={!canMute || busy} onClick={() => void command('set_mute', player.muted !== true)}>{player.muted ? t('adminUnmute') : t('adminMute')}</Button></div>
  </div>;
}

function ExternalBindingModal({ t, ctrl, open, onOpenChange }: {
  t: AdminT;
  ctrl: YuzuControllerActions;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [code, setCode] = useState<ExternalBindingCode | null>(null);
  const [busy, setBusy] = useState(false);
  const issue = async () => {
    setBusy(true);
    try { setCode(await ctrl.issueExternalBindingCode()); } catch (error) { toast.error(error instanceof Error ? error.message : String(error)); } finally { setBusy(false); }
  };
  return (
    <ResponsiveModal open={open} onOpenChange={onOpenChange}>
      <ResponsiveModalContent>
        <ResponsiveModalHeader>
          <ResponsiveModalTitle>{t('adminExternalBinding')}</ResponsiveModalTitle>
          <ResponsiveModalDescription>{t('adminExternalBindingHint')}</ResponsiveModalDescription>
        </ResponsiveModalHeader>
        <ResponsiveModalBody className="flex flex-col gap-3">
          {code && (
            <div className="flex flex-col gap-2 rounded-xl bg-muted/50 p-3.5 text-center">
              <p className="break-all font-mono text-2xl font-semibold tracking-widest text-foreground">{code.code}</p>
              <p className="text-xs text-muted-foreground">{t('adminCodeExpires', { time: formatTime(code.expires_at) })}</p>
              <div className="flex justify-center pt-1">
                <CopySecretButton t={t} value={code.code} />
              </div>
            </div>
          )}
        </ResponsiveModalBody>
        <ResponsiveModalFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('adminClose')}</Button>
          <Button disabled={busy} onClick={() => void issue()}>
            {busy && <Spinner className="mr-2 h-4 w-4" />}
            {t('adminIssueBindingCode')}
          </Button>
        </ResponsiveModalFooter>
      </ResponsiveModalContent>
    </ResponsiveModal>
  );
}

function CredentialNameEditor({ t, name, label, draftKey, save }: {
  t: YuzuAdminProps['t'];
  name: string;
  label: string;
  draftKey: string;
  save: (value: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [value, setValue, clearValue] = useAdminDraft(draftKey, name);
  const formId = `credential-name-${draftKey}`;
  const submit = async () => {
    if (saving || !value.trim()) return;
    setSaving(true);
    try {
      await save(value.trim());
      clearValue();
      setOpen(false);
      toast.success(t('adminSaveSuccess'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>{t('adminEdit')}</Button>
      <ResponsiveModal open={open} onOpenChange={setOpen}>
        <ResponsiveModalContent className="flex max-h-[90dvh] min-w-0 flex-col overflow-hidden">
          <ResponsiveModalHeader><ResponsiveModalTitle>{t('adminEdit')} · {label}</ResponsiveModalTitle></ResponsiveModalHeader>
          <ResponsiveModalBody className="min-h-0 overflow-y-auto">
            <form id={formId} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
              <label className="flex min-w-0 flex-col gap-2 text-sm text-muted-foreground">{label}
                <Input required value={value} disabled={saving} onChange={(event) => setValue(event.target.value)} />
              </label>
            </form>
          </ResponsiveModalBody>
          <ResponsiveModalFooter>
            <Button variant="outline" disabled={saving} onClick={() => setOpen(false)}>{t('adminCancel')}</Button>
            <Button type="submit" form={formId} disabled={saving || !value.trim()}>{saving && <Spinner className="mr-2 h-4 w-4" />}{t('adminSave')}</Button>
          </ResponsiveModalFooter>
        </ResponsiveModalContent>
      </ResponsiveModal>
    </>
  );
}

const DEFAULT_POLICY: RoomPolicy = {
  max_queue: 50,
  member_player_volume: false,
  radio_control: 'controller',
};

function accessModeOf(room: RoomSummary): RoomAccessMode {
  const mode = room.guest_access?.mode;
  if (mode === 'static_password' || mode === 'rotating_code') return mode;
  return 'open';
}

function policyOf(room?: RoomSummary | null): RoomPolicy {
  return { ...DEFAULT_POLICY, ...(room?.policy ?? {}) };
}

function splitRoles(value: string): string[] {
  return value
    .split(/[,，\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function formatTime(value: number): string {
  if (!value) return '—';
  return new Date(value).toLocaleString();
}

interface RoomDraft {
  id: string;
  name: string;
  accessMode: RoomAccessMode;
  guestPassword: string;
  codePeriod: string;
  trustedRoles: string;
  maxQueue: string;
  guestLimit: string;
  memberLimit: string;
  roomAdminLimit: string;
  mediaAdminLimit: string;
  memberVolume: boolean;
  radioControl: 'controller' | 'requester';
}

function draftFrom(room?: RoomSummary | null): RoomDraft {
  const policy = policyOf(room);
  return {
    id: room?.id ?? '',
    name: room?.name ?? '',
    accessMode: room ? accessModeOf(room) : 'open',
    guestPassword: '',
    codePeriod: String(room?.guest_access?.code_period_seconds ?? 300),
    trustedRoles: (room?.guest_access?.trusted_roles ?? []).join(', '),
    maxQueue: policy.max_queue === undefined ? '' : String(policy.max_queue),
    guestLimit: policy.queue_limits?.guest === undefined ? '' : String(policy.queue_limits.guest),
    memberLimit: policy.queue_limits?.member === undefined ? '' : String(policy.queue_limits.member),
    roomAdminLimit: policy.queue_limits?.room_admin === undefined ? '' : String(policy.queue_limits.room_admin),
    mediaAdminLimit: policy.queue_limits?.media_admin === undefined ? '' : String(policy.queue_limits.media_admin),
    memberVolume: policy.member_player_volume === true,
    radioControl: policy.radio_control === 'requester' ? 'requester' : 'controller',
  };
}

function optionalCount(value: string): number | undefined {
  if (value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : undefined;
}

function buildInput(draft: RoomDraft, editing: boolean): CreateRoomInput & UpdateRoomInput {
  const policy: RoomPolicy = {
    ...DEFAULT_POLICY,
    max_queue: optionalCount(draft.maxQueue),
    queue_limits: Object.fromEntries([
      ['guest', draft.guestLimit], ['member', draft.memberLimit],
      ['room_admin', draft.roomAdminLimit], ['media_admin', draft.mediaAdminLimit],
    ].filter(([, value]) => value.trim() !== '').map(([role, value]) => [role, optionalCount(value) ?? 0])),
    member_player_volume: draft.memberVolume,
    radio_control: draft.radioControl,
  };

  return {
    ...(editing || !draft.id.trim() ? {} : { id: draft.id.trim() }),
    name: draft.name.trim(),
    guest_access_mode: draft.accessMode,
    ...(draft.accessMode === 'static_password' && draft.guestPassword
      ? { guest_password: draft.guestPassword }
      : {}),
    ...(draft.accessMode === 'rotating_code'
      ? { guest_code_period_seconds: Number(draft.codePeriod) || 300 }
      : {}),
    trusted_roles: splitRoles(draft.trustedRoles),
    policy,
  };
}

function RoomEditor({
  t,
  room,
  ctrl,
  onClose,
  onSaved,
}: {
  t: AdminT;
  room: RoomSummary | null;
  ctrl: YuzuControllerActions;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const editing = room !== null;
  const [draft, setDraft, clearDraft] = useAdminDraft<RoomDraft>(`room:${room?.id ?? 'new'}`, draftFrom(room));
  const [saving, setSaving] = useState(false);

  const patch = (next: Partial<RoomDraft>) => setDraft((prev) => ({ ...prev, ...next }));

  const submit = async () => {
    if (!draft.name.trim()) {
      toast.error(t('adminRoomName'));
      return;
    }
    setSaving(true);
    try {
      const input = buildInput(draft, editing);
      if (editing && room) {
        const currentPolicy = policyOf(room);
        const queueLimits = { ...currentPolicy.queue_limits, ...input.policy?.queue_limits };
        for (const [role, value] of [['guest', draft.guestLimit], ['member', draft.memberLimit], ['room_admin', draft.roomAdminLimit], ['media_admin', draft.mediaAdminLimit]]) {
          if (value.trim() === '') delete queueLimits[role];
        }
        input.policy = { ...currentPolicy, ...input.policy, queue_limits: queueLimits };
        await ctrl.updateRoom(room.id, input);
        toast.success(t('adminUpdateSuccess'));
      } else {
        await ctrl.createRoom(input);
        toast.success(t('adminCreateSuccess'));
      }
      clearDraft();
      await onSaved();
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ResponsiveModal open onOpenChange={(open) => !open && onClose()}>
      <ResponsiveModalContent className="flex max-h-[90dvh] min-w-0 flex-col overflow-hidden">
        <ResponsiveModalHeader>
          <ResponsiveModalTitle>{editing ? t('adminEditRoom') : t('adminNewRoom')}</ResponsiveModalTitle>
          <ResponsiveModalDescription>{t('adminRoomHint')}</ResponsiveModalDescription>
        </ResponsiveModalHeader>
        <ResponsiveModalBody className="flex min-w-0 flex-col gap-3.5 overflow-y-auto">
          <div className="flex flex-col gap-1.5">
            <label className="text-[13px] font-medium text-foreground">{t('adminRoomName')}</label>
            <Input value={draft.name} onChange={(e) => patch({ name: e.target.value })} />
          </div>

          {!editing && (
            <div className="flex flex-col gap-1.5">
              <label className="text-[13px] font-medium text-foreground">{t('adminRoomId')}</label>
              <Input
                value={draft.id}
                onChange={(e) => patch({ id: e.target.value })}
                placeholder={t('adminRoomIdHint')}
              />
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label className="text-[13px] font-medium text-foreground">{t('adminAccessMode')}</label>
            <ResponsiveSelect
              nested
              title={t('adminAccessMode')}
              ariaLabel={t('adminAccessMode')}
              value={draft.accessMode}
              onValueChange={(value) => patch({ accessMode: value as RoomAccessMode })}
              items={[
                { value: 'open', label: t('adminModeOpen') },
                { value: 'static_password', label: t('adminModePassword') },
                { value: 'rotating_code', label: t('adminModeRotating') },
              ]}
            />
          </div>

          {draft.accessMode === 'static_password' && (
            <div className="flex flex-col gap-1.5">
              <label className="text-[13px] font-medium text-foreground">{t('adminGuestPassword')}</label>
              <Input
                type="password"
                value={draft.guestPassword}
                onChange={(e) => patch({ guestPassword: e.target.value })}
                placeholder={editing ? t('adminPasswordKeep') : ''}
              />
            </div>
          )}

          {draft.accessMode === 'rotating_code' && (
            <div className="flex flex-col gap-1.5">
              <label className="text-[13px] font-medium text-foreground">{t('adminCodePeriod')}</label>
              <Input
                inputMode="numeric"
                value={draft.codePeriod}
                onChange={(e) => patch({ codePeriod: e.target.value })}
              />
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label className="text-[13px] font-medium text-foreground">{t('adminTrustedRoles')}</label>
            <Input
              value={draft.trustedRoles}
              onChange={(e) => patch({ trustedRoles: e.target.value })}
              placeholder="member, room_admin"
            />
            <p className="text-xs text-muted-foreground">{t('adminTrustedRolesHint')}</p>
          </div>

          <div className="rounded-xl bg-muted/40 p-3">
            <p className="mb-3 text-[13px] font-semibold text-foreground">{t('adminPolicy')}</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{t('adminMaxQueue')}</span>
                <Input
                  inputMode="numeric"
                  value={draft.maxQueue}
                  onChange={(e) => patch({ maxQueue: e.target.value })}
                />
              </label>
              {([
                ['guestLimit', 'adminRoleGuest'], ['memberLimit', 'adminRoleMember'],
                ['roomAdminLimit', 'adminRoleRoomAdmin'], ['mediaAdminLimit', 'adminRoleMediaAdmin'],
              ] as const).map(([field, label]) => <label key={field} className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{t(label)}</span>
                <Input inputMode="numeric" value={draft[field]} onChange={(e) => patch({ [field]: e.target.value })} />
              </label>)}
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{t('adminRadioControl')}</span>
                <ResponsiveSelect
                  nested
                  title={t('adminRadioControl')}
                  ariaLabel={t('adminRadioControl')}
                  value={draft.radioControl}
                  onValueChange={(value) => patch({ radioControl: value as 'controller' | 'requester' })}
                  items={[
                    { value: 'controller', label: t('adminRadioController') },
                    { value: 'requester', label: t('adminRadioRequester') },
                  ]}
                />
              </label>
            </div>
            <div className="mt-3 flex items-start justify-between gap-3">
              <span className="min-w-0 text-[13px] text-foreground">{t('adminMemberVolume')}</span>
              <Switch className="shrink-0"
                checked={draft.memberVolume}
                onCheckedChange={(checked) => patch({ memberVolume: checked })}
              />
            </div>
          </div>
        </ResponsiveModalBody>
        <ResponsiveModalFooter className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t('cancel')}
          </Button>
          <Button onClick={() => void submit()} disabled={saving}>
            {saving ? <Spinner className="mr-2 h-4 w-4" /> : null}
            {editing ? t('adminSave') : t('adminCreate')}
          </Button>
        </ResponsiveModalFooter>
      </ResponsiveModalContent>
    </ResponsiveModal>
  );
}

function HistoryPanel({
  t,
  room,
  ctrl,
  onClose,
}: {
  t: AdminT;
  room: RoomSummary;
  ctrl: YuzuControllerActions;
  onClose: () => void;
}) {
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [stats, setStats] = useState<StatsEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [nextHistory, nextStats] = await Promise.all([
          ctrl.roomHistory(room.id),
          ctrl.roomStats(room.id),
        ]);
        if (!active) return;
        setHistory(nextHistory);
        setStats(nextStats);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [ctrl, room.id]);

  return (
    <ResponsiveModal open onOpenChange={(open) => !open && onClose()}>
      <ResponsiveModalContent className="flex max-h-[90dvh] min-w-0 flex-col overflow-hidden">
        <ResponsiveModalHeader>
          <ResponsiveModalTitle>{room.name}</ResponsiveModalTitle>
          <ResponsiveModalDescription>{t('adminHistoryHint')}</ResponsiveModalDescription>
        </ResponsiveModalHeader>
        <ResponsiveModalBody className="min-w-0 overflow-y-auto">
          {loading ? (
            <div className="flex justify-center py-6">
              <Spinner className="h-5 w-5" />
            </div>
          ) : (
            <Tabs defaultValue="history" haptics={false} className="min-h-0 min-w-0">
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="history">{t('adminHistory')}</TabsTrigger>
                <TabsTrigger value="stats">{t('adminStats')}</TabsTrigger>
              </TabsList>
              <TabsContent value="history" className="flex flex-col gap-2 pt-3">
                {history.length === 0 ? (
                  <p className="py-4 text-center text-sm text-muted-foreground">
                    {t('adminHistoryEmpty')}
                  </p>
                ) : (
                  history.map((item, index) => (
                    <div key={`${item.track_ref}-${index}`} className="min-w-0 rounded-lg bg-muted/40 p-3">
                      <p className="truncate text-sm font-medium text-foreground">{item.title}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {item.artist || '—'} · {item.requested_by} · {formatTime(item.started_at)}
                      </p>
                    </div>
                  ))
                )}
              </TabsContent>
              <TabsContent value="stats" className="flex flex-col gap-2 pt-3">
                {stats.length === 0 ? (
                  <p className="py-4 text-center text-sm text-muted-foreground">
                    {t('adminStatsEmpty')}
                  </p>
                ) : (
                  stats.map((item) => (
                    <div
                      key={item.track_ref}
                      className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/40 p-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">{item.title}</p>
                        <p className="truncate text-xs text-muted-foreground">{item.artist || '—'}</p>
                      </div>
                      <Badge variant="secondary">
                        {t('adminPlayCount', { count: String(item.play_count) })}
                      </Badge>
                    </div>
                  ))
                )}
              </TabsContent>
            </Tabs>
          )}
        </ResponsiveModalBody>
      </ResponsiveModalContent>
    </ResponsiveModal>
  );
}

function GrantsPanel({
  t,
  room,
  ctrl,
  onClose,
}: {
  t: AdminT;
  room: RoomSummary;
  ctrl: YuzuControllerActions;
  onClose: () => void;
}) {
  const [grants, setGrants] = useState<string[]>([]);
  const [principals, setPrincipals] = useState<PrincipalInfo[]>([]);
  const [query, setQuery] = useAdminDraft(`grants:${room.id}:query`, '');
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);

  const load = useCallback(
    async (searchQuery: string) => {
      try {
        const [nextGrants, nextPrincipals] = await Promise.all([
          ctrl.listRoomGrants(room.id),
          ctrl.listPrincipals(searchQuery),
        ]);
        setGrants(nextGrants.map((grant) => grant.principal_id));
        setPrincipals(nextPrincipals);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      } finally {
        setLoading(false);
      }
    },
    [ctrl, room.id],
  );

  useEffect(() => {
    void load('');
  }, [load]);

  const search = async () => {
    setSearching(true);
    try {
      setPrincipals(await ctrl.listPrincipals(query));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSearching(false);
    }
  };

  const grant = async (principalId: string) => {
    try {
      await ctrl.grantRoomController(room.id, principalId);
      setGrants((prev) => (prev.includes(principalId) ? prev : [...prev, principalId]));
      toast.success(t('adminGrantSuccess'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const revoke = async (principalId: string) => {
    try {
      await ctrl.revokeRoomController(room.id, principalId);
      setGrants((prev) => prev.filter((id) => id !== principalId));
      toast.success(t('adminRevokeSuccess'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const nameOf = (id: string): string =>
    principals.find((principal) => principal.id === id)?.name ?? id;

  return (
    <ResponsiveModal open onOpenChange={(open) => !open && onClose()}>
      <ResponsiveModalContent className="flex max-h-[90dvh] min-w-0 flex-col overflow-hidden">
        <ResponsiveModalHeader>
          <ResponsiveModalTitle>{t('adminGrants')}</ResponsiveModalTitle>
          <ResponsiveModalDescription>{room.name}</ResponsiveModalDescription>
        </ResponsiveModalHeader>
        <ResponsiveModalBody className="flex min-w-0 flex-col gap-3 overflow-y-auto">
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('adminPrincipalSearch')}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void search();
              }}
            />
            <Button variant="outline" onClick={() => void search()} disabled={searching}>
              {searching ? <Spinner className="h-4 w-4" /> : t('searchAction')}
            </Button>
          </div>

          {loading ? (
            <div className="flex justify-center py-4">
              <Spinner className="h-5 w-5" />
            </div>
          ) : (
            <>
              <GroupedList inset="edge" className="border-0 bg-muted/40 shadow-none ring-0">
                <p className="text-xs font-medium text-muted-foreground">{t('adminGranted')}</p>
                {grants.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('adminNoGrants')}</p>
                ) : (
                  grants.map((principalId) => (
                    <div
                      key={principalId}
                      className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 p-2.5"
                    >
                      <span className="min-w-0 truncate text-sm text-foreground">
                        {nameOf(principalId)}
                      </span>
                      <Button variant="outline" size="sm" onClick={() => void revoke(principalId)}>
                        {t('adminRevoke')}
                      </Button>
                    </div>
                  ))
                )}
              </GroupedList>

              <GroupedList inset="edge" className="border-0 bg-muted/40 shadow-none ring-0">
                <p className="text-xs font-medium text-muted-foreground">{t('adminPrincipals')}</p>
                {principals.map((principal) => (
                  <div
                    key={principal.id}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 p-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm text-foreground">{principal.name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {principal.kind} · {principal.roles.join(', ')}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant={grants.includes(principal.id) ? 'outline' : 'default'}
                      disabled={grants.includes(principal.id)}
                      onClick={() => void grant(principal.id)}
                    >
                      {t('adminGrant')}
                    </Button>
                  </div>
                ))}
              </GroupedList>
            </>
          )}
        </ResponsiveModalBody>
      </ResponsiveModalContent>
    </ResponsiveModal>
  );
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = value;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function MediaPanel({ t, ctrl, serverUrl }: { t: AdminT; ctrl: YuzuControllerActions; serverUrl: string }) {
  const [items, setItems] = useState<LocalMediaInfo[]>([]);
  const [cache, setCache] = useState<CacheOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [lyricsTarget, setLyricsTarget] = useState<LyricsEditTarget | null>(null);
  const [title, setTitle, clearTitle] = useAdminDraft('media:title', '');
  const [artist, setArtist, clearArtist] = useAdminDraft('media:artist', '');
  const [days, setDays] = useAdminDraft('media:days', '7');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [media, overview] = await Promise.all([ctrl.listMedia(), ctrl.cacheOverview()]);
      setItems(media);
      setCache(overview);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [ctrl]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      await ctrl.uploadMedia(file, { title: title.trim() || undefined, artist: artist.trim() || undefined });
      clearTitle();
      clearArtist();
      if (fileRef.current) fileRef.current.value = '';
      toast.success(t('adminUploadSuccess'));
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setUploading(false);
    }
  };

  const remove = async (ref: string) => {
    try {
      await ctrl.deleteMedia(ref);
      toast.success(t('adminMediaDeleted'));
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const prune = async () => {
    const parsed = Number(days);
    try {
      const result = await ctrl.pruneCache(Number.isFinite(parsed) && parsed >= 0 ? parsed : 7);
      toast.success(t('adminCachePruned', { count: String(result.evicted), size: formatBytes(result.freed_bytes) }));
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <ProvidersPanel t={t} ctrl={ctrl} />
      <Card className="border-border bg-card">
        <CardContent className="flex flex-col gap-3 p-3">
          <p className="text-[15px] font-semibold text-foreground">{t('adminUpload')}</p>
          <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('adminMediaTitle')} />
            <Input value={artist} onChange={(e) => setArtist(e.target.value)} placeholder={t('adminMediaArtist')} />
          </div>
          <Input className="min-w-0 max-w-full"
            ref={fileRef}
            type="file"
            accept="audio/*"
            disabled={uploading}
            onChange={(e) => void upload(e.target.files?.[0])}
          />
          {uploading && (
            <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <Spinner className="h-4 w-4" />
              {t('adminUploading')}
            </p>
          )}
        </CardContent>
      </Card>

      {cache && (
        <Card className="border-border bg-card">
          <CardContent className="flex flex-wrap items-center justify-between gap-2 p-3">
            <div>
              <p className="text-[15px] font-semibold text-foreground">{t('adminCache')}</p>
              <p className="text-[13px] text-muted-foreground">
                {formatBytes(cache.total_bytes)} / {formatBytes(cache.max_bytes)}
              </p>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Input
                className="w-20"
                inputMode="numeric"
                value={days}
                onChange={(e) => setDays(e.target.value)}
                aria-label={t('adminPruneDays')}
              />
              <Button variant="outline" size="sm" onClick={() => void prune()}>
                {t('adminPrune')}
              </Button>
            </div>
          </CardContent>
          <div className="flex max-h-80 flex-col gap-2 overflow-y-auto px-3 pb-3">
            {cache.entries.length === 0 && <p className="text-sm text-muted-foreground">{t('adminCacheEmpty')}</p>}
            {cache.entries.map((entry) => <div key={entry.track_ref} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 p-2"><div className="min-w-0 flex-1"><p className="break-all text-sm font-medium">{entry.track_ref}</p><p className="text-xs text-muted-foreground">{formatBytes(entry.size_bytes)} · {entry.bitrate_kbps} kbps · {t('adminCacheLastAccess', { time: formatTime(entry.last_accessed_at) })}</p></div><ConfirmActionButton t={t} label={entry.track_ref} action={async () => { await ctrl.evictCache(entry.track_ref); toast.success(t('adminCacheEvicted')); await refresh(); }}><Trash2 className="h-4 w-4" />{t('adminEvict')}</ConfirmActionButton></div>)}
          </div>
        </Card>
      )}

      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] font-medium text-muted-foreground">
          {t('adminMedia', { count: String(items.length) })}
        </p>
        <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={loading}>
          {loading ? <Spinner className="h-4 w-4" /> : <RefreshCw className="h-4 w-4" />}
        </Button>
      </div>
      {items.length === 0 && !loading ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t('adminMediaEmpty')}</p>
      ) : (
        items.map((item) => (
          <Card key={item.track_ref} className="border-border bg-card">
            <CardContent className="flex min-w-0 items-center justify-between gap-3 p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-medium text-foreground">{item.title}</p>
                <p className="truncate text-[13px] text-muted-foreground">
                  {item.artist || '—'} · {formatBytes(item.size_bytes)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setLyricsTarget({
                    trackRef: item.track_ref,
                    title: item.title,
                    artist: item.artist,
                    durationMs: item.duration_ms,
                  })}
                >
                  <Music className="mr-1.5 h-3.5 w-3.5" />
                  {t('adminLyricsAction')}
                </Button>
                <ConfirmActionButton t={t} label={item.title} action={() => remove(item.track_ref)}><Trash2 className="h-4 w-4" /></ConfirmActionButton>
              </div>
            </CardContent>
          </Card>
        ))
      )}

      <LyricsMatchModal
        open={lyricsTarget !== null}
        onClose={() => setLyricsTarget(null)}
        target={lyricsTarget}
        t={t}
        serverUrl={serverUrl}
        ctrl={ctrl}
      />
    </div>
  );
}

const LYRICS_MAPPINGS_PAGE_SIZE = 20;

function LyricsMappingsPanel({ t, ctrl, serverUrl }: { t: AdminT; ctrl: YuzuControllerActions; serverUrl: string }) {
  const [queryInput, setQueryInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [mode, setMode] = useState('all');
  const [offset, setOffset] = useState(0);
  const [mappings, setMappings] = useState<LyricsMappingSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [rematchingRef, setRematchingRef] = useState('');
  const [editTarget, setEditTarget] = useState<LyricsEditTarget | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await ctrl.listLyricsMappings({
        q: activeQuery || undefined,
        mode: mode === 'all' ? undefined : mode,
        limit: LYRICS_MAPPINGS_PAGE_SIZE,
        offset,
      });
      setMappings(res.mappings);
      setTotal(res.total);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [ctrl, activeQuery, mode, offset]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const rematch = async (trackRef: string) => {
    if (rematchingRef) return;
    setRematchingRef(trackRef);
    try {
      const res = await ctrl.resetLyrics(trackRef, true);
      if (res && res.type !== 'none' && res.lrc) {
        toast.success(t('lyricsRematchSuccess'));
      } else {
        toast.info(t('lyricsRematchMiss'));
      }
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setRematchingRef('');
    }
  };

  const removeMapping = async (trackRef: string) => {
    await ctrl.resetLyrics(trackRef, false);
    toast.success(t('lyricsCleared'));
    if (mappings.length === 1 && offset > 0) {
      setOffset((prev) => Math.max(0, prev - LYRICS_MAPPINGS_PAGE_SIZE));
    } else {
      await refresh();
    }
  };

  const modeChips = [
    { value: 'all', label: t('adminLyricsAllModes') },
    { value: 'auto', label: t('lyricsSourceAuto') },
    { value: 'manual', label: t('lyricsSourceManual') },
    { value: 'custom', label: t('lyricsSourceCustom') },
    { value: 'none', label: t('lyricsSourceNone') },
    { value: 'miss', label: t('lyricsSourceMiss') },
  ];

  const pageCount = Math.max(1, Math.ceil(total / LYRICS_MAPPINGS_PAGE_SIZE));
  const currentPage = Math.floor(offset / LYRICS_MAPPINGS_PAGE_SIZE) + 1;

  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setOffset(0);
          setActiveQuery(queryInput.trim());
        }}
      >
        <Input
          value={queryInput}
          onChange={(event) => setQueryInput(event.target.value)}
          placeholder={t('adminLyricsSearchPlaceholder')}
          className="min-w-0 flex-1"
        />
        <Button type="submit" variant="outline" size="sm" disabled={loading}>
          <Search className="h-4 w-4" />
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={loading} aria-label={t('adminRefresh')} onClick={() => void refresh()}>
          {loading ? <Spinner className="h-4 w-4" /> : <RefreshCw className="h-4 w-4" />}
        </Button>
      </form>

      <FilterChips
        value={mode}
        items={modeChips}
        onChange={(nextMode) => {
          setOffset(0);
          setMode(nextMode);
        }}
      />

      <div className="flex items-center justify-between gap-2 text-[13px] font-medium text-muted-foreground">
        <span>{t('adminLyricsTotal', { count: String(total) })}</span>
        {total > LYRICS_MAPPINGS_PAGE_SIZE && (
          <span className="tabular-nums">
            {t('adminLyricsPage', { page: String(currentPage), total: String(pageCount) })}
          </span>
        )}
      </div>

      {loading && mappings.length === 0 ? (
        <div className="flex justify-center py-8">
          <Spinner className="h-5 w-5" />
        </div>
      ) : mappings.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t('adminLyricsEmpty')}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {mappings.map((item) => (
            <Card key={item.source_track_ref} className="border-border bg-card">
              <CardContent className="flex min-w-0 flex-col gap-2 p-3">
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <p className="truncate text-[14px] font-medium text-foreground">
                        {item.source_title || item.source_track_ref}
                      </p>
                      <Badge variant={item.mode === 'miss' || item.mode === 'none' ? 'outline' : 'secondary'} className="shrink-0 text-[10px]">
                        {lyricsSourceLabel(t, item.mode)}
                      </Badge>
                      {item.has_tlrc && (
                        <Badge variant="outline" className="shrink-0 text-[10px]">TLRC</Badge>
                      )}
                      {item.offset_ms !== 0 && (
                        <Badge variant="outline" className="shrink-0 font-mono text-[10px] tabular-nums">
                          {formatLyricsOffsetMs(item.offset_ms)}
                        </Badge>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {item.source_artist ? `${item.source_artist} · ` : ''}{item.source_track_ref}
                    </p>
                    {item.matched_track_ref && (
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        → {item.matched_provider ? `[${item.matched_provider.toUpperCase()}] ` : ''}
                        {item.matched_title || item.matched_track_ref}
                        {item.matched_artist ? ` · ${item.matched_artist}` : ''}
                      </p>
                    )}
                    <p className="mt-0.5 text-[11px] text-muted-foreground/80">
                      {formatTime(item.updated_at)}
                      {item.mode === 'miss' && item.expires_at ? ` · ${t('adminLyricsExpires', { time: formatTime(item.expires_at) })}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setEditTarget({
                        trackRef: item.source_track_ref,
                        title: item.source_title || item.source_track_ref,
                        artist: item.source_artist || '',
                      })}
                    >
                      {t('adminEdit')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={Boolean(rematchingRef)}
                      onClick={() => void rematch(item.source_track_ref)}
                    >
                      {rematchingRef === item.source_track_ref ? <Spinner className="h-3.5 w-3.5" /> : <RefreshCw className="h-3.5 w-3.5" />}
                    </Button>
                    <ConfirmActionButton
                      t={t}
                      label={item.source_title || item.source_track_ref}
                      action={() => removeMapping(item.source_track_ref)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </ConfirmActionButton>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {total > LYRICS_MAPPINGS_PAGE_SIZE && (
        <div className="flex items-center justify-between gap-2 pt-1">
          <Button
            variant="outline"
            size="sm"
            disabled={loading || offset <= 0}
            onClick={() => setOffset((prev) => Math.max(0, prev - LYRICS_MAPPINGS_PAGE_SIZE))}
          >
            {t('adminLyricsPrev')}
          </Button>
          <span className="text-xs tabular-nums text-muted-foreground">
            {t('adminLyricsPage', { page: String(currentPage), total: String(pageCount) })}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={loading || offset + LYRICS_MAPPINGS_PAGE_SIZE >= total}
            onClick={() => setOffset((prev) => prev + LYRICS_MAPPINGS_PAGE_SIZE)}
          >
            {t('adminLyricsNext')}
          </Button>
        </div>
      )}

      <LyricsMatchModal
        open={editTarget !== null}
        onClose={() => setEditTarget(null)}
        target={editTarget}
        t={t}
        serverUrl={serverUrl}
        ctrl={ctrl}
        onUpdated={() => void refresh()}
      />
    </div>
  );
}

function PlaylistsPanel({ t, ctrl }: { t: AdminT; ctrl: YuzuControllerActions }) {
  const [items, setItems] = useState<PlaylistInfo[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await ctrl.listPlaylists());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [ctrl]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const togglePin = async (item: PlaylistInfo) => {
    try {
      await ctrl.updatePlaylist(item.id, { pinned: !item.pinned });
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const remove = async (item: PlaylistInfo) => {
    try {
      await ctrl.deletePlaylist(item.id);
      toast.success(t('adminPlaylistDeleted'));
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] font-medium text-muted-foreground">
          {t('adminPlaylists', { count: String(items.length) })}
        </p>
        <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={loading}>
          {loading ? <Spinner className="h-4 w-4" /> : <RefreshCw className="h-4 w-4" />}
        </Button>
      </div>
      {items.length === 0 && !loading ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t('adminPlaylistsEmpty')}</p>
      ) : (
        items.map((item) => (
          <Card key={item.id} className="border-border bg-card">
            <CardContent className="flex min-w-0 flex-wrap items-center justify-between gap-3 p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-medium text-foreground">
                  {item.pinned ? '📌 ' : ''}
                  {item.name}
                </p>
                <p className="truncate text-[13px] text-muted-foreground">
                  {item.created_by} · {t('adminTracks', { count: String(item.track_count) })}
                  {item.bound_provider ? ` · ${item.bound_provider}` : ''}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-1">
                <Button variant="outline" size="sm" onClick={() => void togglePin(item)}>
                  {item.pinned ? t('adminUnpin') : t('adminPin')}
                </Button>
                <ConfirmActionButton t={t} label={item.name} action={() => remove(item)}><Trash2 className="h-4 w-4" /></ConfirmActionButton>
              </div>
            </CardContent>
          </Card>
        ))
      )}
    </div>
  );
}

function PlayersPanel({ t, ctrl, rooms }: { t: AdminT; ctrl: YuzuControllerActions; rooms: RoomSummary[] }) {
  const [players, setPlayers] = useState<PlayerInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [playerId, setPlayerId, clearPlayerId] = useAdminDraft('player:id', '');
  const [playerName, setPlayerName, clearPlayerName] = useAdminDraft('player:name', '');
  const [roomId, setRoomId] = useAdminDraft('player:room', rooms[0]?.id ?? '');
  const [roomPlayers, setRoomPlayers] = useState<RoomPlayerInfo[]>([]);
  const [output, setOutput] = useState<RoomOutput | null>(null);
  const [volume, setVolume, clearVolume] = useAdminDraft(`player:volume:${roomId}`, String(output?.volume ?? 80));
  const [secret, setSecret] = useState<{ label: string; key: string } | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setPlayers(await ctrl.listPlayers());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [ctrl]);

  const loadRoom = useCallback(async () => {
    if (!roomId) return;
    try {
      const [bound, current] = await Promise.all([ctrl.roomPlayers(roomId), ctrl.roomOutput(roomId)]);
      setRoomPlayers(bound);
      setOutput(current);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }, [ctrl, roomId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    void loadRoom();
  }, [loadRoom]);

  const create = async () => {
    if (!playerId.trim() || !playerName.trim()) return;
    setCreating(true);
    try {
      const result = await ctrl.createPlayer(playerId.trim(), playerName.trim());
      setSecret({ label: result.player.name, key: result.key });
      clearPlayerId();
      clearPlayerName();
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setCreating(false);
    }
  };

  const rotate = async (player: PlayerInfo) => {
    try {
      const result = await ctrl.rotatePlayerKey(player.id);
      setSecret({ label: player.name, key: result.key });
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const toggle = async (player: PlayerInfo, active: boolean) => {
    try {
      await ctrl.updatePlayer(player.id, { active });
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const remove = async (player: PlayerInfo) => {
    try {
      await ctrl.deletePlayer(player.id);
      toast.success(t('adminPlayerDeleted'));
      await refresh();
      await loadRoom();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const bind = async (playerIdValue: string) => {
    if (!roomId) return;
    try {
      await ctrl.bindRoomPlayer(roomId, playerIdValue);
      await loadRoom();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const unbind = async (playerIdValue: string) => {
    if (!roomId) return;
    try {
      await ctrl.unbindRoomPlayer(roomId, playerIdValue);
      await loadRoom();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const saveOutput = async () => {
    if (!roomId) return;
    const parsed = Number(volume);
    try {
      await ctrl.setRoomOutput(roomId, Number.isFinite(parsed) ? Math.max(0, Math.min(100, Math.round(parsed))) : 100);
      toast.success(t('adminOutputSaved'));
      await loadRoom();
      clearVolume();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Card className="border-border bg-card">
        <CardContent className="flex flex-col gap-2 p-3">
          <p className="text-[15px] font-semibold text-foreground">{t('adminNewPlayer')}</p>
          <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
            <Input value={playerId} onChange={(e) => setPlayerId(e.target.value)} placeholder={t('adminPlayerId')} />
            <Input value={playerName} onChange={(e) => setPlayerName(e.target.value)} placeholder={t('adminPlayerName')} />
          </div>
          <Button size="sm" onClick={() => void create()} disabled={creating || !playerId.trim() || !playerName.trim()}>
            {creating ? <Spinner className="mr-2 h-4 w-4" /> : <Plus className="mr-1.5 h-4 w-4" />}
            {t('adminCreate')}
          </Button>
        </CardContent>
      </Card>

      {secret && (
        <Card className="border-border bg-card">
          <CardContent className="flex flex-col gap-1 p-3">
            <p className="text-[13px] font-medium text-foreground">{t('adminPlayerKey', { name: secret.label })}</p>
            <p className="break-all rounded-lg bg-muted px-3 py-2 font-mono text-[12px] text-foreground">{secret.key}</p>
            <p className="text-[12px] text-muted-foreground">{t('adminSecretHint')}</p>
            <CopySecretButton t={t} value={secret.key} />
          </CardContent>
        </Card>
      )}

      {players.length === 0 && !loading ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t('adminPlayersEmpty')}</p>
      ) : (
        <GroupedList inset="edge" className="min-w-0 border-0 shadow-none ring-0">
        {players.map((player) => (
          <div key={player.id} className="flex min-w-0 flex-col gap-2 px-3 py-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[15px] font-medium text-foreground">{player.name}</p>
                  <p className="truncate text-[13px] text-muted-foreground">
                    {player.id} · {player.online ? t('adminOnline') : t('adminOffline')}
                  </p>
                </div>
                <Switch checked={player.active} aria-label={t('adminActive')} onCheckedChange={(checked) => void toggle(player, checked)} />
              </div>
              <div className="flex flex-wrap gap-2">
                <CredentialNameEditor t={t} name={player.name} label={t('adminPlayerName')} draftKey={`player:${player.id}:name`} save={async (name) => { await ctrl.updatePlayer(player.id, { name }); await refresh(); }} />
                <ConfirmActionButton t={t} label={player.name} rotate action={() => rotate(player)}>{t('adminRotateKey')}</ConfirmActionButton>
                <ConfirmActionButton t={t} label={player.name} action={() => remove(player)}><Trash2 className="h-4 w-4" /></ConfirmActionButton>
              </div>
              <PlayerTelemetry t={t} ctrl={ctrl} player={player} refresh={refresh} />
          </div>
        ))}
        </GroupedList>
      )}

      <Card className="border-border bg-card">
        <CardContent className="flex flex-col gap-2 p-3">
          <p className="text-[15px] font-semibold text-foreground">{t('adminRoomOutput')}</p>
          <ResponsiveSelect
            title={t('adminBindRoom')}
            ariaLabel={t('adminBindRoom')}
            value={roomId}
            onValueChange={setRoomId}
            placeholder={t('adminBindRoom')}
            items={rooms.map((room) => ({ value: room.id, label: room.name }))}
          />
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Input inputMode="numeric" value={volume} onChange={(e) => setVolume(e.target.value)} className="w-24" />
            <Button variant="outline" size="sm" onClick={() => void saveOutput()} disabled={!roomId}>
              {t('adminSetOutput')}
            </Button>
          </div>
          <p className="text-[13px] text-muted-foreground">
            {output?.volume == null ? t('adminOutputEmpty') : t('adminOutputValue', { volume: String(output.volume) })}
          </p>
          <p className="mt-1 text-[13px] font-medium text-foreground">{t('adminBoundPlayers')}</p>
          {roomPlayers.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">{t('adminNoBoundPlayers')}</p>
          ) : (
            roomPlayers.map((player) => (
              <div key={player.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 p-2">
                <span className="min-w-0 truncate text-[13px] text-foreground">{player.name}</span>
                <Button variant="outline" size="sm" onClick={() => void unbind(player.id)}>
                  {t('adminUnbindRoom')}
                </Button>
              </div>
            ))
          )}
          <ResponsiveSelect
            title={t('adminBindPlayer')}
            ariaLabel={t('adminBindPlayer')}
            value=""
            onValueChange={(value) => void bind(value)}
            placeholder={t('adminBindPlayer')}
            items={players.filter((player) => !roomPlayers.some((bound) => bound.id === player.id))
              .map((player) => ({ value: player.id, label: player.name }))}
          />
        </CardContent>
      </Card>
    </div>
  );
}

function IntegrationsPanel({ t, ctrl }: { t: AdminT; ctrl: YuzuControllerActions }) {
  const [items, setItems] = useState<IntegrationInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [integrationId, setIntegrationId, clearIntegrationId] = useAdminDraft('integration:id', '');
  const [integrationName, setIntegrationName, clearIntegrationName] = useAdminDraft('integration:name', '');
  const [secret, setSecret] = useState<{ label: string; token: string } | null>(null);
  const [selected, setSelected] = useAdminDraft('integration:selected', '');
  const [scopes, setScopes] = useState<IntegrationScopeBindingInfo[]>([]);
  const [subjects, setSubjects] = useState<IntegrationSubjectLinkInfo[]>([]);
  const [scopeDraft, setScopeDraft, clearScopeDraft] = useAdminDraft(`integration:${selected}:scope`, {
    adapter_id: '', scope_type: '', scope_id: '', room_id: '',
  });
  const [subjectDraft, setSubjectDraft, clearSubjectDraft] = useAdminDraft(`integration:${selected}:subject`, {
    adapter_id: '', scope_type: '', scope_id: '', subject_id: '', principal_id: '',
  });

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await ctrl.listIntegrations());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [ctrl]);

  const loadBindings = useCallback(async () => {
    if (!selected) return;
    try {
      const [nextScopes, nextSubjects] = await Promise.all([
        ctrl.integrationScopes(selected),
        ctrl.integrationSubjects(selected),
      ]);
      setScopes(nextScopes);
      setSubjects(nextSubjects);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }, [ctrl, selected]);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    void loadBindings();
  }, [loadBindings]);

  const create = async () => {
    if (!integrationId.trim() || !integrationName.trim()) return;
    setCreating(true);
    try {
      const result = await ctrl.createIntegration(integrationId.trim(), integrationName.trim());
      setSecret({ label: result.integration.name, token: result.token });
      clearIntegrationId();
      clearIntegrationName();
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setCreating(false);
    }
  };

  const rotate = async (item: IntegrationInfo) => {
    try {
      const result = await ctrl.rotateIntegrationToken(item.id);
      setSecret({ label: item.name, token: result.token });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const remove = async (item: IntegrationInfo) => {
    try {
      await ctrl.deleteIntegration(item.id);
      if (selected === item.id) setSelected('');
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const addScope = async () => {
    if (!selected || !scopeDraft.adapter_id || !scopeDraft.scope_type || !scopeDraft.scope_id || !scopeDraft.room_id) return;
    try {
      await ctrl.bindIntegrationScope(selected, scopeDraft);
      clearScopeDraft();
      await loadBindings();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const removeScope = async (scope: IntegrationScopeBindingInfo) => {
    try {
      await ctrl.unbindIntegrationScope(selected, {
        adapter_id: scope.adapter_id,
        scope_type: scope.scope_type,
        scope_id: scope.scope_id,
        room_id: scope.room_id,
      });
      await loadBindings();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const addSubject = async () => {
    if (!selected || !subjectDraft.adapter_id || !subjectDraft.scope_type || !subjectDraft.scope_id || !subjectDraft.subject_id || !subjectDraft.principal_id) return;
    try {
      await ctrl.linkIntegrationSubject(selected, subjectDraft);
      clearSubjectDraft();
      await loadBindings();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const removeSubject = async (subject: IntegrationSubjectLinkInfo) => {
    try {
      await ctrl.unlinkIntegrationSubject(selected, {
        adapter_id: subject.adapter_id,
        scope_type: subject.scope_type,
        scope_id: subject.scope_id,
        subject_id: subject.subject_id,
        principal_id: subject.principal_id,
      });
      await loadBindings();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Card className="border-border bg-card">
        <CardContent className="flex flex-col gap-2 p-3">
          <p className="text-[15px] font-semibold text-foreground">{t('adminNewIntegration')}</p>
          <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
            <Input value={integrationId} onChange={(e) => setIntegrationId(e.target.value)} placeholder={t('adminIntegrationId')} />
            <Input value={integrationName} onChange={(e) => setIntegrationName(e.target.value)} placeholder={t('adminIntegrationName')} />
          </div>
          <Button size="sm" onClick={() => void create()} disabled={creating || !integrationId.trim() || !integrationName.trim()}>
            {creating ? <Spinner className="mr-2 h-4 w-4" /> : <Plus className="mr-1.5 h-4 w-4" />}
            {t('adminCreate')}
          </Button>
        </CardContent>
      </Card>

      {secret && (
        <Card className="border-border bg-card">
          <CardContent className="flex flex-col gap-1 p-3">
            <p className="text-[13px] font-medium text-foreground">{t('adminToken', { name: secret.label })}</p>
            <p className="break-all rounded-lg bg-muted px-3 py-2 font-mono text-[12px] text-foreground">{secret.token}</p>
            <p className="text-[12px] text-muted-foreground">{t('adminSecretHint')}</p>
            <CopySecretButton t={t} value={secret.token} />
          </CardContent>
        </Card>
      )}

      {items.length === 0 && !loading ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t('adminIntegrationsEmpty')}</p>
      ) : (
        <GroupedList inset="edge" className="min-w-0 border-0 shadow-none ring-0">
        {items.map((item) => (
          <div key={item.id} className="flex min-w-0 flex-col gap-2 px-3 py-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[15px] font-medium text-foreground">{item.name}</p>
                  <p className="truncate text-[13px] text-muted-foreground">
                    {item.id} · {item.active ? t('adminEnabled') : t('adminDisabled')}
                  </p>
                </div>
                <Switch checked={item.active} aria-label={t('adminActive')} onCheckedChange={(active) => {
                  void ctrl.updateIntegration(item.id, { active }).then(refresh).catch((error) => toast.error(error instanceof Error ? error.message : String(error)));
                }} />
              </div>
              <div className="flex flex-wrap gap-2">
                <CredentialNameEditor t={t} name={item.name} label={t('adminIntegrationName')} draftKey={`integration:${item.id}:name`} save={async (name) => { await ctrl.updateIntegration(item.id, { name }); await refresh(); }} />
                <ConfirmActionButton t={t} label={item.name} rotate action={() => rotate(item)}>{t('adminRotateToken')}</ConfirmActionButton>
                <Button variant="outline" size="sm" onClick={() => setSelected(item.id === selected ? '' : item.id)}>
                  {item.id === selected ? t('adminClose') : t('adminManageBindings')}
                </Button>
                <ConfirmActionButton t={t} label={item.name} action={() => remove(item)}><Trash2 className="h-4 w-4" /></ConfirmActionButton>
              </div>
          </div>
        ))}
        </GroupedList>
      )}

      {selected && (
        <Card className="border-border bg-card">
          <CardContent className="flex flex-col gap-3 p-3">
            <p className="text-[15px] font-semibold text-foreground">{t('adminScopes')}</p>
            {scopes.map((scope) => (
              <div key={`${scope.adapter_id}:${scope.scope_type}:${scope.scope_id}`} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 p-2">
                <span className="min-w-0 truncate text-[13px] text-foreground">
                  {scope.adapter_id} · {scope.scope_type}:{scope.scope_id} → {scope.room_id}
                </span>
                <Button variant="outline" size="sm" onClick={() => void removeScope(scope)}>
                  {t('adminRemove')}
                </Button>
              </div>
            ))}
            <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
              <Input value={scopeDraft.adapter_id} onChange={(e) => setScopeDraft({ ...scopeDraft, adapter_id: e.target.value })} placeholder={t('adminScopeAdapter')} />
              <Input value={scopeDraft.scope_type} onChange={(e) => setScopeDraft({ ...scopeDraft, scope_type: e.target.value })} placeholder={t('adminScopeType')} />
              <Input value={scopeDraft.scope_id} onChange={(e) => setScopeDraft({ ...scopeDraft, scope_id: e.target.value })} placeholder={t('adminScopeId')} />
              <Input value={scopeDraft.room_id} onChange={(e) => setScopeDraft({ ...scopeDraft, room_id: e.target.value })} placeholder={t('adminScopeRoom')} />
            </div>
            <Button variant="outline" size="sm" onClick={() => void addScope()}>
              {t('adminAddScope')}
            </Button>

            <p className="mt-1 text-[15px] font-semibold text-foreground">{t('adminSubjects')}</p>
            {subjects.map((subject) => (
              <div key={`${subject.adapter_id}:${subject.scope_type}:${subject.scope_id}:${subject.subject_id}`} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 p-2">
                <span className="min-w-0 truncate text-[13px] text-foreground">
                  {subject.subject_id} → {subject.principal_id}
                </span>
                <Button variant="outline" size="sm" onClick={() => void removeSubject(subject)}>
                  {t('adminRemove')}
                </Button>
              </div>
            ))}
            <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
              <Input value={subjectDraft.adapter_id} onChange={(e) => setSubjectDraft({ ...subjectDraft, adapter_id: e.target.value })} placeholder={t('adminScopeAdapter')} />
              <Input value={subjectDraft.scope_type} onChange={(e) => setSubjectDraft({ ...subjectDraft, scope_type: e.target.value })} placeholder={t('adminScopeType')} />
              <Input value={subjectDraft.scope_id} onChange={(e) => setSubjectDraft({ ...subjectDraft, scope_id: e.target.value })} placeholder={t('adminScopeId')} />
              <Input value={subjectDraft.subject_id} onChange={(e) => setSubjectDraft({ ...subjectDraft, subject_id: e.target.value })} placeholder={t('adminSubjectId')} />
              <Input value={subjectDraft.principal_id} onChange={(e) => setSubjectDraft({ ...subjectDraft, principal_id: e.target.value })} placeholder={t('adminPrincipalId')} />
            </div>
            <Button variant="outline" size="sm" onClick={() => void addSubject()}>
              {t('adminAddSubject')}
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function YuzuAdminPage({ t, useState: useControllerState, useHydrated, controller: ctrl, useStore, actions }: YuzuAdminProps) {
  const state = useControllerState();
  const settings = useStore();
  const hydrated = useHydrated();
  return (
    <AdminDraftContext.Provider value={{ serverUrl: state.serverUrl, formDrafts: settings.formDrafts ?? {}, setFormDraft: actions.setFormDraft, clearFormDraft: actions.clearFormDraft }}>
      <fieldset disabled={!hydrated} className="contents">
        <AdminPage key={state.serverUrl} t={t} ctrl={ctrl} state={state} />
      </fieldset>
    </AdminDraftContext.Provider>
  );
}

function AdminPage({ t, ctrl, state }: { t: AdminT; ctrl: YuzuControllerActions; state: YuzuControllerState }) {
  const canManageRooms = Boolean(state.identity?.roles.includes('room_admin'));
  const canManageMedia = Boolean(state.identity?.roles.includes('media_admin'));
  const isAdmin = canManageRooms || canManageMedia;

  const [loginName, setLoginName, clearLoginName] = useAdminDraft('login:name', state.identity?.name ?? '');
  const [loginPassword, setLoginPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [oidcConfig, setOidcConfig] = useState<OidcConfig | null>(null);
  const [oidcLoading, setOidcLoading] = useState(false);
  const [oidcDevice, setOidcDevice] = useState<OidcDeviceAuthorization | null>(null);
  const oidcAbortRef = useRef<AbortController | null>(null);

  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [editorRoom, setEditorRoom] = useState<RoomSummary | 'new' | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RoomSummary | null>(null);
  const [historyRoom, setHistoryRoom] = useState<RoomSummary | null>(null);
  const [grantsRoom, setGrantsRoom] = useState<RoomSummary | null>(null);
  const [codeRoom, setCodeRoom] = useState<RoomSummary | null>(null);
  const [accessCode, setAccessCode] = useState<RoomAccessCode | null>(null);
  const [codeLoading, setCodeLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [adminTab, setAdminTab] = useState('rooms');
  const adminTabs = [
    ...(canManageRooms ? [{ value: 'rooms', label: t('adminTabRooms') }] : []),
    ...(canManageMedia ? [
      { value: 'playlists', label: t('adminTabPlaylists') },
      { value: 'media', label: t('adminTabMedia') },
      { value: 'lyrics', label: t('adminTabLyrics') },
    ] : []),
    ...(canManageRooms ? [
      { value: 'players', label: t('adminTabPlayers') },
      { value: 'integrations', label: t('adminTabIntegrations') },
    ] : []),
  ];
  const activeAdminTab = adminTabs.some((tab) => tab.value === adminTab) ? adminTab : adminTabs[0]?.value ?? '';

  const loadRooms = useCallback(async () => {
    setLoading(true);
    try {
      setRooms(await ctrl.listAdminRooms());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [ctrl]);

  useEffect(() => {
    if (canManageRooms) void loadRooms();
  }, [canManageRooms, loadRooms]);

  useEffect(() => {
    if (isAdmin) return;
    let active = true;
    void ctrl
      .getOidcConfig()
      .then((cfg) => {
        if (active) setOidcConfig(cfg);
      })
      .catch(() => {
        if (active) setOidcConfig(null);
      });
    return () => {
      active = false;
    };
  }, [ctrl, isAdmin, state.serverUrl]);

  useEffect(() => {
    return () => {
      oidcAbortRef.current?.abort();
    };
  }, []);

  const openAccessCode = async (room: RoomSummary) => {
    setCodeRoom(room);
    setAccessCode(null);
    setCodeLoading(true);
    try {
      setAccessCode(await ctrl.getRoomAccessCode(room.id));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setCodeLoading(false);
    }
  };

  const deleteRoom = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await ctrl.deleteRoom(deleteTarget.id);
      toast.success(t('adminDeleteSuccess'));
      setDeleteTarget(null);
      await loadRooms();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setDeleting(false);
    }
  };

  const login = async () => {
    setLoggingIn(true);
    try {
      await ctrl.loginAdmin(loginName, loginPassword);
      clearLoginName();
      setLoginPassword('');
      toast.success(t('adminLoginSuccess'));
      await loadRooms();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLoggingIn(false);
    }
  };

  const cancelOidc = () => {
    oidcAbortRef.current?.abort();
    oidcAbortRef.current = null;
    setOidcDevice(null);
    setOidcLoading(false);
  };

  const startOidc = async () => {
    if (!oidcConfig || oidcLoading) return;
    oidcAbortRef.current?.abort();
    const abort = new AbortController();
    oidcAbortRef.current = abort;
    setOidcLoading(true);
    try {
      const deviceAuth = await ctrl.startOidcDeviceFlow(oidcConfig);
      if (abort.signal.aborted) return;
      setOidcDevice(deviceAuth);

      const identity = await ctrl.completeOidcDeviceFlow(deviceAuth, { signal: abort.signal });
      if (abort.signal.aborted) return;
      setOidcDevice(null);
      if (!identity.roles.some((role) => role === 'room_admin' || role === 'media_admin')) {
        toast.error(t('adminOidcNoPermission'));
        return;
      }
      toast.success(t('adminLoginSuccess'));
      await loadRooms();
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      toast.error(error instanceof Error ? error.message : String(error));
      setOidcDevice(null);
    } finally {
      if (oidcAbortRef.current === abort) {
        oidcAbortRef.current = null;
      }
      setOidcLoading(false);
    }
  };

  const logout = async () => {
    try {
      await ctrl.logoutAdmin();
      setRooms([]);
      toast.success(t('adminLogoutSuccess'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const [bindingOpen, setBindingOpen] = useState(false);

  return (
    <div
      className="flex w-full min-w-0 flex-col gap-4 font-sans antialiased"
      style={{
        paddingBottom:
          'calc(var(--mobile-bottom-nav-height, 0px) + var(--safe-area-inset-bottom, 0px) + 5rem)',
      }}
    >
      {/* Frameless compact admin header bar */}
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {isAdmin && (
            <Badge variant="secondary" className="shrink-0 bg-primary/12 text-primary dark:bg-primary/18">
              {t('adminBadge')}
            </Badge>
          )}
          <p className="min-w-0 truncate text-xs text-muted-foreground">
            {state.identity ? state.identity.name : state.serverUrl.replace(/^https?:\/\//, '')}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {state.identity?.kind === 'oidc' && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 gap-1 rounded-full px-2.5 text-xs"
              onClick={() => setBindingOpen(true)}
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t('adminExternalBinding')}</span>
            </Button>
          )}
          {isAdmin && (
            <>
              <Button
                variant="ghost"
                size="icon-sm"
                className="rounded-full"
                aria-label={t('adminRefresh')}
                onClick={() => void loadRooms()}
                disabled={loading}
              >
                {loading ? <Spinner className="h-4 w-4" /> : <RefreshCw className="h-4 w-4" />}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="rounded-full text-muted-foreground hover:text-destructive"
                aria-label={t('adminLogout')}
                title={t('adminLogout')}
                onClick={() => void logout()}
              >
                <LogOut className="h-4 w-4" />
              </Button>
            </>
          )}
        </div>
      </div>

      {state.identity?.kind === 'oidc' && (
        <ExternalBindingModal t={t} ctrl={ctrl} open={bindingOpen} onOpenChange={setBindingOpen} />
      )}

      {!isAdmin ? (
        <Card className="border-border bg-card">
          <CardContent className="flex flex-col gap-3 p-4">
            <div>
              <p className="text-[15px] font-semibold text-foreground">{t('adminLoginTitle')}</p>
              <p className="mt-1 text-[13px] text-muted-foreground">{t('adminLoginHint')}</p>
              <p className="mt-2 rounded-lg bg-muted px-3 py-2 text-[12px] text-muted-foreground">
                {t('adminServerHint')}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-[13px] font-medium text-foreground">{t('adminName')}</label>
              <Input
                value={loginName}
                onChange={(e) => setLoginName(e.target.value)}
                placeholder={t('nickname')}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-[13px] font-medium text-foreground">{t('adminPassword')}</label>
              <Input
                type="password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void login();
                }}
              />
            </div>
            <Button onClick={() => void login()} disabled={loggingIn}>
              {loggingIn ? <Spinner className="mr-2 h-4 w-4" /> : null}
              {t('adminLogin')}
            </Button>

            {oidcConfig && (
              <>
                <div className="my-1 flex items-center gap-3 text-[12px] text-muted-foreground">
                  <span className="flex-1 border-t border-border" />
                  <span>{t('adminOidcDivider')}</span>
                  <span className="flex-1 border-t border-border" />
                </div>

                {!oidcDevice ? (
                  <Button variant="outline" className="h-auto min-h-10 whitespace-normal py-2 text-center" onClick={() => void startOidc()} disabled={oidcLoading || loggingIn}>
                    {oidcLoading ? <Spinner className="mr-2 h-4 w-4" /> : null}
                    {oidcLoading ? t('adminOidcLoading') : t('adminOidcLogin')}
                  </Button>
                ) : (
                  <div className="flex min-w-0 flex-col gap-3 rounded-xl bg-muted/40 p-3">
                    <div>
                      <p className="text-[14px] font-medium text-foreground">{t('adminOidcPromptTitle')}</p>
                      <p className="mt-1 text-[12px] text-muted-foreground">{t('adminOidcPromptHint')}</p>
                    </div>
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md bg-background px-3 py-2">
                      <span className="text-[12px] text-muted-foreground">{t('adminOidcUserCode')}</span>
                      <span className="break-all font-mono text-[16px] font-semibold tracking-wider text-foreground">
                        {oidcDevice.user_code}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        className="h-auto min-h-9 flex-1 whitespace-normal py-2"
                        onClick={() => {
                          const target = oidcDevice.verification_uri_complete || oidcDevice.verification_uri;
                          window.open(target, '_blank', 'noopener,noreferrer');
                        }}
                      >
                        <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                        {t('adminOidcOpenBrowser')}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const target = oidcDevice.verification_uri_complete || oidcDevice.verification_uri;
                          const clipboard = navigator.clipboard;
                          if (!clipboard) {
                            toast.error(t('clipboardUnavailable'));
                            return;
                          }
                          void clipboard
                            .writeText(target)
                            .then(() => toast.success(t('adminOidcCopied')))
                            .catch((error) => toast.error(error instanceof Error ? error.message : String(error)));
                        }}
                      >
                        <Copy className="mr-1.5 h-3.5 w-3.5" />
                        {t('adminOidcCopyLink')}
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={cancelOidc}>
                        {t('cancel')}
                      </Button>
                    </div>
                    <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
                      <Spinner className="h-3.5 w-3.5" />
                      <span>{t('adminOidcWaiting')}</span>
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          <Tabs value={activeAdminTab} onValueChange={setAdminTab} swipeable={false} haptics={false} className="min-h-0 min-w-0 gap-4">
            <FilterChips
              value={activeAdminTab}
              onChange={setAdminTab}
              items={adminTabs}
            />
            <SwipeableTabsPanels values={adminTabs.map((tab) => tab.value)} value={activeAdminTab} onValueChange={setAdminTab} className="min-w-0">
              {canManageMedia && <TabsContent value="media"><MediaPanel t={t} ctrl={ctrl} serverUrl={state.serverUrl} /></TabsContent>}
              {canManageMedia && <TabsContent value="lyrics"><LyricsMappingsPanel t={t} ctrl={ctrl} serverUrl={state.serverUrl} /></TabsContent>}
              {canManageMedia && <TabsContent value="playlists"><PlaylistsPanel t={t} ctrl={ctrl} /></TabsContent>}
              {canManageRooms && <TabsContent value="players"><PlayersPanel t={t} ctrl={ctrl} rooms={rooms} /></TabsContent>}
              {canManageRooms && <TabsContent value="integrations"><IntegrationsPanel t={t} ctrl={ctrl} /></TabsContent>}
              {canManageRooms && <TabsContent value="rooms" className="flex flex-col gap-3">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <p className="text-[13px] font-medium text-muted-foreground">
              {t('adminRooms', { count: String(rooms.length) })}
            </p>
            <Button size="sm" className="rounded-full" onClick={() => setEditorRoom('new')}>
              <Plus className="mr-1.5 h-4 w-4" />
              {t('adminNewRoom')}
            </Button>
          </div>

          {loading && rooms.length === 0 ? (
            <div className="flex justify-center py-8">
              <Spinner className="h-5 w-5" />
            </div>
          ) : rooms.length === 0 ? (
            <div className="rounded-2xl bg-card/60 py-8 text-center text-sm text-muted-foreground">
              {t('adminNoRooms')}
            </div>
          ) : (
            <GroupedList inset="edge">
              {rooms.map((room) => {
                const mode = accessModeOf(room);
                const modeLabel = mode === 'open'
                  ? t('adminModeOpen')
                  : mode === 'static_password'
                    ? t('adminModePassword')
                    : t('adminModeRotating');
                return (
                  <GroupedListItem
                    key={room.id}
                    onClick={() => setEditorRoom(room)}
                    title={(
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate">{room.name}</span>
                        <Badge variant={mode === 'open' ? 'secondary' : 'outline'} className="shrink-0 text-[10px]">
                          {modeLabel}
                        </Badge>
                      </span>
                    )}
                    description={(
                      <span className="flex flex-col gap-0.5">
                        <span className="truncate">
                          {room.id} · {t('adminListeners', { count: String(room.listener_count ?? 0) })}
                        </span>
                        {room.now_playing && (
                          <span className="truncate opacity-80">
                            ♪ {room.now_playing.title} · {room.now_playing.artist}
                          </span>
                        )}
                      </span>
                    )}
                    trailing={(
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="rounded-full"
                            aria-label={t('adminEdit')}
                            onClick={(event) => event.stopPropagation()}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
                          <DropdownMenuItem onSelect={() => setEditorRoom(room)}>
                            <Settings2 className="mr-2 h-4 w-4" />{t('adminEdit')}
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setHistoryRoom(room)}>
                            <History className="mr-2 h-4 w-4" />{t('adminHistory')}
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setGrantsRoom(room)}>
                            <Users className="mr-2 h-4 w-4" />{t('adminGrants')}
                          </DropdownMenuItem>
                          {mode === 'rotating_code' && (
                            <DropdownMenuItem onSelect={() => void openAccessCode(room)}>
                              <KeyRound className="mr-2 h-4 w-4" />{t('adminAccessCode')}
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onSelect={() => setDeleteTarget(room)}
                          >
                            <Trash2 className="mr-2 h-4 w-4" />{t('adminDelete')}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  />
                );
              })}
            </GroupedList>
          )}
              </TabsContent>}
            </SwipeableTabsPanels>
          </Tabs>
        </>
      )}

      {editorRoom !== null && (
        <RoomEditor
          t={t}
          room={editorRoom === 'new' ? null : editorRoom}
          ctrl={ctrl}
          onClose={() => setEditorRoom(null)}
          onSaved={loadRooms}
        />
      )}

      {deleteTarget && (
        <Dialog open onOpenChange={(open) => !open && setDeleteTarget(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t('adminDeleteConfirm')}</DialogTitle>
              <DialogDescription>
                {deleteTarget.name} · {t('adminDeleteHint')}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="flex flex-col gap-2 sm:flex-row">
              <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={deleting}>
                {t('cancel')}
              </Button>
              <Button variant="destructive" onClick={() => void deleteRoom()} disabled={deleting}>
                {deleting ? <Spinner className="mr-2 h-4 w-4" /> : null}
                {t('adminDelete')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {codeRoom && (
        <ResponsiveModal open onOpenChange={(open) => !open && setCodeRoom(null)}>
          <ResponsiveModalContent>
            <ResponsiveModalHeader>
              <ResponsiveModalTitle>{t('adminAccessCode')}</ResponsiveModalTitle>
              <ResponsiveModalDescription>{codeRoom.name}</ResponsiveModalDescription>
            </ResponsiveModalHeader>
            <ResponsiveModalBody className="flex flex-col items-center gap-2 py-4">
              {codeLoading ? (
                <Spinner className="h-5 w-5" />
              ) : accessCode ? (
                <>
                  <p className="max-w-full break-all text-center font-mono text-3xl font-semibold tracking-widest text-foreground">
                    {accessCode.code}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t('adminCodeExpires', { time: formatTime(accessCode.expires_at) })}
                    <CopySecretButton t={t} value={accessCode.code} />
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">{t('adminCodeEmpty')}</p>
              )}
            </ResponsiveModalBody>
            <ResponsiveModalFooter className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => void openAccessCode(codeRoom)}>
                {t('adminRefresh')}
              </Button>
              <Button onClick={() => setCodeRoom(null)}>{t('cancel')}</Button>
            </ResponsiveModalFooter>
          </ResponsiveModalContent>
        </ResponsiveModal>
      )}

      {historyRoom && (
        <HistoryPanel t={t} room={historyRoom} ctrl={ctrl} onClose={() => setHistoryRoom(null)} />
      )}

      {grantsRoom && (
        <GrantsPanel t={t} room={grantsRoom} ctrl={ctrl} onClose={() => setGrantsRoom(null)} />
      )}
    </div>
  );
}
