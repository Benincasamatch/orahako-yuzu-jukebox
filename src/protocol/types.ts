import type { QueuePatchOp } from './queue_protocol';

export type Role =
  | 'listener'
  | 'requester'
  | 'room_admin'
  | 'media_admin'
  | (string & {});

export type IdentityKind = 'guest' | 'password' | 'oidc' | 'player';

export interface Identity {
  id: string;
  name: string;
  kind: IdentityKind;
  roles: Role[];
  avatar?: string;
}

export interface Contributor {
  role: string;
  name: string;
  entity_id?: string;
}

export interface TrackMeta {
  entry_id: string;
  track_ref: string;
  title: string;
  artist: string;
  duration_ms: number;
  album?: string;
  cover_url?: string;
  source_url?: string;
  contributors?: Contributor[];
  requested_by: string;
  requester_name?: string;
  added_at: number;
}

export interface CurrentTrack extends TrackMeta {
  size_bytes?: number;
  bitrate_kbps?: number;
  stream_url?: string;
}

export type QueueEntry = TrackMeta;

export interface Playback {
  current: CurrentTrack | null;
  position_ms: number;
  updated_at: number;
  playing: boolean;
  rate: number;
}

export interface Listener {
  id: string;
  name: string;
}

export interface RadioState {
  source: string;
  description: string;
  finite: boolean;
  shuffle: boolean;
  once: boolean;
}

export interface RoomSummary {
  id: string;
  name: string;
  description?: string;
  has_password?: boolean;
  listener_count?: number;
  playing?: boolean;
  current_title?: string;
  current_artist?: string;
  current_cover_url?: string;
}

export interface RoomCapabilities {
  controller?: boolean;
  radio?: boolean;
  [key: string]: unknown;
}

export interface SearchProvider {
  id: string;
  name: string;
  categories?: string[];
}

export interface SearchTrackItem {
  track_ref: string;
  title: string;
  artist: string;
  album?: string;
  duration_ms: number;
  cover_url?: string;
  source_url?: string;
}

export interface RadioCatalogItem {
  source: string;
  name: string;
  description?: string;
  finite?: boolean;
}

export interface LyricsResponse {
  lrc?: string;
  tlrc?: string;
}

export interface Envelope<T = unknown> {
  type: string;
  ref?: string;
  data: T;
}

export type ErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'bad_request'
  | 'queue_full'
  | 'quota_exceeded'
  | 'not_found'
  | 'provider_error'
  | 'internal'
  | 'rate_limited';

export class YuzuError extends Error {
  readonly code: ErrorCode | string;

  constructor(code: ErrorCode | string, message: string) {
    super(message);
    this.name = 'YuzuError';
    this.code = code;
  }
}

export type PlaybackChanged = Playback;

export interface QueueSnapshot {
  revision: number;
  part: number;
  items: QueueEntry[];
  done: boolean;
}

export interface QueuePatch {
  base_revision: number;
  revision: number;
  part: number;
  ops: QueuePatchOp[];
  done: boolean;
}

export interface ListenersChanged {
  listeners: Listener[];
}

export interface RadioChanged {
  radio: RadioState | null;
}

export interface RoomJoined {
  room_id: string;
}

export interface AuthOk {
  identity: Identity;
  session_token: string;
}

export interface QueueAddAck {
  entry_ids: string[];
}
