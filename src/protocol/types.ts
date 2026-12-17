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

export type RoomAccessMode = 'open' | 'static_password' | 'rotating_code';

export interface RoomGuestAccess {
  mode?: RoomAccessMode | string;
  code_period_seconds?: number;
  trusted_roles?: string[];
}

export interface RoomPolicy {
  max_queue?: number;
  queue_limits?: Record<string, number>;
  member_player_volume?: boolean;
  radio_control?: 'controller' | 'requester';
  [key: string]: unknown;
}

export interface RoomNowPlaying {
  title: string;
  artist: string;
  duration_ms: number;
  cover_url?: string;
  position_ms: number;
  updated_at: number;
  playing: boolean;
  rate: number;
}

export interface RoomSummary {
  id: string;
  name: string;
  description?: string;
  has_password?: boolean;
  guest_access?: RoomGuestAccess;
  policy?: RoomPolicy;
  listener_count?: number;
  playing?: boolean;
  now_playing?: RoomNowPlaying | null;
  current_title?: string;
  current_artist?: string;
  current_cover_url?: string;
}

export interface CreateRoomInput {
  id?: string;
  name: string;
  guest_password?: string;
  guest_access_mode?: RoomAccessMode;
  guest_code_period_seconds?: number;
  trusted_roles?: string[];
  policy?: RoomPolicy;
}

export interface UpdateRoomInput {
  name?: string;
  guest_password?: string;
  guest_access_mode?: RoomAccessMode;
  guest_code_period_seconds?: number;
  trusted_roles?: string[];
  policy?: RoomPolicy;
}

export interface RoomMutationResult {
  id: string;
  name: string;
  guest_access?: RoomGuestAccess;
}

export interface RoomAccessCode {
  code: string;
  period_seconds: number;
  valid_from: number;
  expires_at: number;
}

export interface PrincipalInfo {
  id: string;
  name: string;
  kind: string;
  roles: string[];
  active: boolean;
}

export interface RoomControllerGrant {
  room_id: string;
  principal_id: string;
  capability: 'controller';
}

export interface HistoryEntry {
  room_id?: string;
  track_ref: string;
  title: string;
  artist?: string;
  requested_by: string;
  started_at: number;
  ended_at: number;
  end_reason: string;
}

export interface StatsEntry {
  track_ref: string;
  title: string;
  artist?: string;
  play_count: number;
  first_played_at: number;
  last_played_at: number;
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
  owned?: boolean;
  account?: { name?: string; avatar?: string };
  capabilities?: ProviderCapabilities;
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

export type LyricsSource = 'native' | 'auto' | 'manual' | 'custom' | 'none' | 'unmatched';

export type LyricsMappingMode = 'auto' | 'manual' | 'custom' | 'none' | 'miss';

export interface LyricsMeta {
  source: LyricsSource | (string & {});
  editable: boolean;
  offset_ms: number;
  matched_track_ref?: string;
  matched_provider?: string;
  matched_title?: string;
  matched_artist?: string;
  matched_duration_ms?: number;
  suggested_query?: string;
  updated_by?: string;
  updated_at?: number;
}

export interface LyricsResponse {
  type?: 'lrc' | 'none' | (string & {});
  lrc?: string;
  tlrc?: string;
  meta?: LyricsMeta;
}

export interface LyricsCandidate {
  track_ref: string;
  provider: string;
  title: string;
  artist: string;
  album?: string;
  duration_ms: number;
  cover_url?: string;
}

export interface LyricsSearchResponse {
  query: string;
  providers: string[];
  candidates: LyricsCandidate[];
}

export type UpdateLyricsInput =
  | { track_ref: string; mode: 'manual'; matched_track_ref: string; offset_ms?: number }
  | { track_ref: string; mode: 'custom'; lrc: string; tlrc?: string; offset_ms?: number }
  | { track_ref: string; mode: 'none' }
  | { track_ref: string; mode: 'offset'; offset_ms: number };

export interface LyricsMappingSummary {
  source_track_ref: string;
  source_title: string;
  source_artist: string;
  mode: LyricsMappingMode | (string & {});
  matched_track_ref?: string;
  matched_provider?: string;
  matched_title?: string;
  matched_artist?: string;
  matched_duration_ms?: number;
  has_tlrc: boolean;
  offset_ms: number;
  updated_by?: string;
  updated_at: number;
  expires_at?: number;
}

export interface LyricsMappingsResponse {
  mappings: LyricsMappingSummary[];
  total: number;
  limit: number;
  offset: number;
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

export interface LyricsChanged {
  track_ref: string;
  updated_at: number;
}

export interface RoomJoined {
  room_id: string;
}

export interface AuthOk {
  identity: Identity;
  session_token: string;
}

export interface OidcConfig {
  issuer: string;
  client_id: string;
  client_ids?: string[];
}

export interface OidcDeviceAuthorization {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete?: string;
  expires_in: number;
  interval: number;
  token_endpoint: string;
  client_id: string;
}

export interface QueueAddAck {
  entry_ids: string[];
}

export type SearchCategory = 'song' | 'artist' | 'album' | 'playlist';

export interface ProviderCapabilities {
  account_write?: string[];
  radio_sources?: Array<{ spec: string; arg?: string; name?: string; finite: boolean; requires_credential?: boolean }>;
  search_categories?: SearchCategory[];
  entity_albums?: boolean;
  similar?: boolean;
}

export interface ProviderInfo {
  id: string;
  name?: string;
  credential_status?: string;
  owned?: boolean;
  account?: { name?: string; avatar?: string };
  capabilities?: ProviderCapabilities;
}

export interface CredentialResult {
  provider: string;
  status: 'ok';
}

export interface QrLoginStartResult {
  key: string;
  qr_content: string;
}

export interface QrLoginPollResult {
  status: 'waiting' | 'scanned' | 'ok' | 'expired';
  message: string;
}

export interface ExternalBindingCode {
  code: string;
  expires_at: number;
}

export interface SearchEntity {
  type: SearchCategory;
  track?: SearchTrackItem;
  entity_id?: string;
  name?: string;
  detail?: string;
  cover_url?: string;
}

export interface HotTrack {
  track_ref: string;
  title: string;
  artist?: string;
  play_count: number;
  last_played_at: number;
}

export interface ArtistProfile {
  name: string;
  provider?: string;
  entity_id?: string;
  avatar_url?: string;
  bio?: string;
}

export interface PlaylistInfo {
  id: string;
  name: string;
  description: string;
  created_by: string;
  created_at: number;
  updated_at: number;
  track_count: number;
  pinned?: boolean;
  cover_url?: string;
  bound_provider?: string;
  bound_remote_id?: string;
  last_sync_at?: number;
  last_sync_error?: string;
}

export interface PlaylistItem {
  ord: number;
  track_ref: string;
  title: string;
  artist: string;
  duration_ms: number;
  contributors?: Contributor[];
  added_at: number;
}

export interface PlaylistDetail {
  playlist: PlaylistInfo;
  items: PlaylistItem[];
  offset: number;
  limit: number;
}

export interface AccountPlaylist {
  id: string;
  name: string;
  cover_url?: string;
  track_count: number;
}

export interface LocalMediaInfo {
  track_ref: string;
  title: string;
  artist: string;
  duration_ms: number;
  size_bytes: number;
  uploaded_by: string;
  created_at: number;
}

export interface CacheEntry {
  track_ref: string;
  file_path: string;
  size_bytes: number;
  bitrate_kbps: number;
  last_accessed_at: number;
  created_at: number;
}

export interface DownloadStatus {
  track_ref: string;
  fetched_bytes: number;
  total_bytes: number;
  started_at: number;
  finished_at?: number;
  status: 'downloading' | 'ok' | 'failed';
  error?: string;
}

export interface CacheOverview {
  entries: CacheEntry[];
  downloads: DownloadStatus[];
  history: DownloadStatus[];
  total_bytes: number;
  max_bytes: number;
}

export interface PlayerInfo {
  id: string;
  name: string;
  active: boolean;
  key_configured: boolean;
  online: boolean;
  room_id?: string;
  device?: string;
  version?: string;
  caps: string[];
  volume?: number;
  muted?: boolean;
  created_at: number;
  updated_at: number;
  last_seen_at?: number | null;
  connected_at?: number;
}

export interface PlayerCredentialResult {
  player: PlayerInfo;
  key: string;
}

export type PlayerCommandOp = 'set_volume' | 'set_mute';

export interface PlayerCommandResult {
  ok: true;
}

export interface RoomPlayerInfo {
  id: string;
  name: string;
  active: boolean;
  bound: boolean;
  online: boolean;
  device?: string;
  room_id?: string;
  volume: number;
  muted: boolean;
}

export interface RoomOutput {
  volume: number | null;
  updated_at?: number;
}

export interface IntegrationInfo {
  id: string;
  name: string;
  active: boolean;
  created_at: number;
  updated_at: number;
  last_used_at?: number;
}

export interface IntegrationCredentialResult {
  integration: IntegrationInfo;
  token: string;
}

export interface IntegrationScopeBindingInfo {
  integration_id: string;
  adapter_id: string;
  scope_type: string;
  scope_id: string;
  room_id: string;
}

export interface IntegrationSubjectLinkInfo {
  integration_id: string;
  adapter_id: string;
  scope_type: string;
  scope_id: string;
  subject_id: string;
  principal_id: string;
}
