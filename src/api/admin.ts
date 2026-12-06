import type { HttpMethod, PluginHttpService } from '@orahako/sdk';
import { resolveHttpUrl } from '../config.ts';
import type {
  CreateRoomInput,
  HistoryEntry,
  PrincipalInfo,
  RoomAccessCode,
  RoomControllerGrant,
  RoomMutationResult,
  RoomSummary,
  StatsEntry,
  UpdateRoomInput,
} from '../protocol/types';
import { YuzuError } from '../protocol/types.ts';

interface ErrorBody {
  code?: string;
  message?: string;
  error?: string | { code?: string; message?: string };
}

/**
 * Room administration goes through `ctx.http.send` with the `direct`
 * transport. The SDK supports every HTTP method, and the Yuzu server
 * explicitly allows the WebView origin (https://localhost), so PATCH and
 * DELETE reach the configured server without the host proxy.
 */
export class YuzuAdminApi {
  private readonly http: Pick<PluginHttpService, 'send'>;
  private readonly getBaseUrl: () => string;
  private readonly getToken: () => string;
  private onUnauthorized?: (token: string) => void;

  constructor(
    http: Pick<PluginHttpService, 'send'>,
    getBaseUrl: () => string,
    getToken: () => string,
    options: { onUnauthorized?: (token: string) => void } = {},
  ) {
    this.http = http;
    this.getBaseUrl = getBaseUrl;
    this.getToken = getToken;
    this.onUnauthorized = options.onUnauthorized;
  }

  setUnauthorizedHandler(handler: (token: string) => void): void {
    this.onUnauthorized = handler;
  }

  private async request<T>(method: HttpMethod, path: string, body?: unknown): Promise<T> {
    const token = this.getToken();
    if (!token) {
      throw new YuzuError('unauthorized', 'login first');
    }

    const headers: Record<string, string> = {
      accept: 'application/json',
      authorization: `Bearer ${token}`,
    };
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
    }

    const response = await this.http.send({
      url: resolveHttpUrl(this.getBaseUrl(), path),
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'follow',
      transport: 'direct',
    });
    if (response.status === 401 && token) this.onUnauthorized?.(token);
    const text = await response.text();

    if (response.status < 200 || response.status >= 300) {
      let code = response.status === 401 ? 'unauthorized' : 'internal';
      let message = `HTTP ${response.status}`;
      try {
        const parsed = JSON.parse(text) as ErrorBody;
        if (typeof parsed.code === 'string') code = parsed.code;
        if (typeof parsed.error === 'string') {
          message = parsed.error;
        } else if (parsed.error !== null && typeof parsed.error === 'object') {
          if (typeof parsed.error.code === 'string') code = parsed.error.code;
          if (typeof parsed.error.message === 'string') message = parsed.error.message;
        }
        if (typeof parsed.message === 'string') message = parsed.message;
      } catch {
        // Ignore a non-JSON error body.
      }
      throw new YuzuError(code, message);
    }

    if (text.length === 0) {
      return undefined as T;
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new YuzuError('internal', 'Invalid JSON response from Yuzu server');
    }
  }

  async listRooms(): Promise<RoomSummary[]> {
    const raw = await this.request<{ rooms?: RoomSummary[] | null }>('GET', '/api/v1/rooms');
    return Array.isArray(raw.rooms) ? raw.rooms : [];
  }

  async createRoom(input: CreateRoomInput): Promise<RoomMutationResult> {
    const raw = await this.request<{ room: RoomMutationResult }>('POST', '/api/v1/rooms', {
      ...input,
      policy: input.policy === undefined ? undefined : JSON.stringify(input.policy),
    });
    return raw.room;
  }

  async updateRoom(id: string, patch: UpdateRoomInput): Promise<RoomMutationResult> {
    const raw = await this.request<{ room: RoomMutationResult }>(
      'PATCH',
      `/api/v1/rooms/${encodeURIComponent(id)}`,
      {
        ...patch,
        policy: patch.policy === undefined ? undefined : JSON.stringify(patch.policy),
      },
    );
    return raw.room;
  }

  async deleteRoom(id: string): Promise<void> {
    await this.request<{ ok: true }>('DELETE', `/api/v1/rooms/${encodeURIComponent(id)}`);
  }

  async getAccessCode(id: string): Promise<RoomAccessCode> {
    const raw = await this.request<{ access_code: RoomAccessCode }>(
      'GET',
      `/api/v1/rooms/${encodeURIComponent(id)}/access-code`,
    );
    return raw.access_code;
  }

  async listGrants(id: string): Promise<RoomControllerGrant[]> {
    const raw = await this.request<{ grants?: RoomControllerGrant[] | null }>(
      'GET',
      `/api/v1/rooms/${encodeURIComponent(id)}/grants`,
    );
    return Array.isArray(raw.grants) ? raw.grants : [];
  }

  async grantController(id: string, principalId: string): Promise<RoomControllerGrant> {
    const raw = await this.request<{ grant: RoomControllerGrant }>(
      'PUT',
      `/api/v1/rooms/${encodeURIComponent(id)}/grants/${encodeURIComponent(principalId)}`,
      { room_id: id, principal_id: principalId, capability: 'controller' },
    );
    return raw.grant;
  }

  async revokeController(id: string, principalId: string): Promise<void> {
    await this.request<{ ok: true }>(
      'DELETE',
      `/api/v1/rooms/${encodeURIComponent(id)}/grants/${encodeURIComponent(principalId)}`,
      { room_id: id, principal_id: principalId, capability: 'controller' },
    );
  }

  async listPrincipals(query: string): Promise<PrincipalInfo[]> {
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    params.set('limit', '20');
    const raw = await this.request<{ principals?: PrincipalInfo[] | null }>(
      'GET',
      `/api/v1/principals?${params.toString()}`,
    );
    return Array.isArray(raw.principals) ? raw.principals : [];
  }

  async history(id: string, limit = 50): Promise<HistoryEntry[]> {
    const raw = await this.request<{ history?: HistoryEntry[] | null }>(
      'GET',
      `/api/v1/rooms/${encodeURIComponent(id)}/history?limit=${limit}`,
    );
    return Array.isArray(raw.history) ? raw.history : [];
  }

  async stats(id: string, limit = 20): Promise<StatsEntry[]> {
    const raw = await this.request<{ stats?: StatsEntry[] | null }>(
      'GET',
      `/api/v1/rooms/${encodeURIComponent(id)}/stats?limit=${limit}`,
    );
    return Array.isArray(raw.stats) ? raw.stats : [];
  }
}
