import type { PluginHttpService } from '@orahako/sdk';
import type { OidcConfig, OidcDeviceAuthorization } from '../protocol/types.ts';
import { YuzuError } from '../protocol/types.ts';

export interface OidcTokens {
  idToken: string;
  accessToken?: string;
}

export interface OidcDiscoveryDocument {
  device_authorization_endpoint?: string;
  token_endpoint: string;
}

export interface DeviceFlowPollOptions {
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
}

export type OidcHttp = Pick<PluginHttpService, 'send'>;

async function readJsonBody<T>(res: { text(): Promise<string> }): Promise<Partial<T>> {
  try {
    const text = await res.text();
    if (!text) return {};
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === 'object' ? (parsed as Partial<T>) : {};
  } catch {
    return {};
  }
}

export const OIDC_DEVICE_SCOPES = 'openid profile urn:zitadel:iam:org:projects:roles';

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function discoverOidcEndpoints(
  issuer: string,
  http: OidcHttp,
): Promise<OidcDiscoveryDocument> {
  const base = issuer.trim().replace(/\/+$/, '');
  const res = await http.send({
    url: `${base}/.well-known/openid-configuration`,
    method: 'GET',
    headers: { accept: 'application/json' },
    redirect: 'follow',
    transport: 'direct',
  });
  if (res.status < 200 || res.status >= 300) {
    throw new YuzuError('provider_error', `OIDC discovery failed: HTTP ${res.status}`);
  }
  const doc = await readJsonBody<OidcDiscoveryDocument>(res);
  if (typeof doc.token_endpoint !== 'string' || !doc.token_endpoint) {
    throw new YuzuError('provider_error', 'OIDC discovery document is missing token_endpoint');
  }
  return {
    device_authorization_endpoint:
      typeof doc.device_authorization_endpoint === 'string' && doc.device_authorization_endpoint
        ? doc.device_authorization_endpoint
        : `${base}/oauth/v2/device_authorization`,
    token_endpoint: doc.token_endpoint,
  };
}

export async function startOidcDeviceAuthorization(
  cfg: OidcConfig,
  http: OidcHttp,
): Promise<OidcDeviceAuthorization> {
  const discovery = await discoverOidcEndpoints(cfg.issuer, http);
  const endpoint = discovery.device_authorization_endpoint!;
  const body = new URLSearchParams({
    client_id: cfg.client_id,
    scope: OIDC_DEVICE_SCOPES,
  });

  const res = await http.send({
    url: endpoint,
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/x-www-form-urlencoded',
    },
    body,
    redirect: 'follow',
    transport: 'direct',
  });
  const payload = await readJsonBody<{
    device_code: string;
    user_code: string;
    verification_uri: string;
    verification_uri_complete?: string;
    expires_in?: number;
    interval?: number;
    error?: string;
    error_description?: string;
  }>(res);

  if (res.status < 200 || res.status >= 300 || !payload.device_code || !payload.user_code || !payload.verification_uri) {
    throw new YuzuError(
      'provider_error',
      payload.error_description ?? payload.error ?? `Device authorization failed: HTTP ${res.status}`,
    );
  }

  return {
    device_code: payload.device_code,
    user_code: payload.user_code,
    verification_uri: payload.verification_uri,
    verification_uri_complete: payload.verification_uri_complete,
    expires_in: typeof payload.expires_in === 'number' && payload.expires_in > 0 ? payload.expires_in : 300,
    interval: typeof payload.interval === 'number' && payload.interval > 0 ? payload.interval : 5,
    token_endpoint: discovery.token_endpoint,
    client_id: cfg.client_id,
  };
}

export async function pollOidcDeviceToken(
  auth: OidcDeviceAuthorization,
  http: OidcHttp,
  opts: DeviceFlowPollOptions = {},
): Promise<OidcTokens> {
  const sleepFn = opts.sleepFn ?? sleepWithSignal;
  const deadline = Date.now() + auth.expires_in * 1000;
  let intervalMs = Math.max(1, auth.interval) * 1000;

  while (true) {
    opts.signal?.throwIfAborted();
    await sleepFn(intervalMs, opts.signal);
    opts.signal?.throwIfAborted();
    if (Date.now() > deadline) {
      throw new YuzuError('unauthorized', 'Device authorization expired');
    }

    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: auth.device_code,
      client_id: auth.client_id,
    });
    const res = await http.send({
      url: auth.token_endpoint,
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body,
      redirect: 'follow',
      transport: 'direct',
      signal: opts.signal,
    });
    const payload = await readJsonBody<{
      id_token: string;
      access_token?: string;
      error?: string;
      error_description?: string;
    }>(res);

    opts.signal?.throwIfAborted();
    if (res.status >= 200 && res.status < 300 && typeof payload.id_token === 'string' && payload.id_token) {
      return payload.access_token
        ? { idToken: payload.id_token, accessToken: payload.access_token }
        : { idToken: payload.id_token };
    }

    if (payload.error === 'authorization_pending') {
      continue;
    }
    if (payload.error === 'slow_down') {
      intervalMs += 5000;
      continue;
    }
    if (payload.error === 'access_denied') {
      throw new YuzuError('forbidden', payload.error_description ?? 'Device authorization denied');
    }
    if (payload.error === 'expired_token') {
      throw new YuzuError('unauthorized', payload.error_description ?? 'Device authorization expired');
    }

    throw new YuzuError(
      'provider_error',
      payload.error_description ?? payload.error ?? `OIDC token exchange failed: HTTP ${res.status}`,
    );
  }
}
