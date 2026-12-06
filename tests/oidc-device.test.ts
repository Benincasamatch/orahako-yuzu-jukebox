import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HttpRequest, HttpResponse, PluginHttpService } from '@orahako/sdk';

import {
  discoverOidcEndpoints,
  pollOidcDeviceToken,
  startOidcDeviceAuthorization,
} from '../src/auth/oidcDevice.ts';
import { YuzuError } from '../src/protocol/types.ts';

type Send = Pick<PluginHttpService, 'send'>;

const response = (body: unknown, status = 200): HttpResponse => ({
  status,
  headers: {},
  url: '',
  text: async () => JSON.stringify(body),
  arrayBuffer: async () => new ArrayBuffer(0),
});

const authFixture = {
  device_code: 'dev-123',
  user_code: 'ABCD-1234',
  verification_uri: 'https://id.example.org/device',
  expires_in: 300,
  interval: 1,
  token_endpoint: 'https://id.example.org/oauth/v2/token',
  client_id: 'cli-1',
};

describe('oidcDevice', () => {
  it('discovers endpoints and starts device authorization', async () => {
    const calls: HttpRequest[] = [];
    const http: Send = {
      send: async (request) => {
        calls.push(request);
        assert.equal(request.transport, 'direct');
        const url = request.url;

        if (url === 'https://id.example.org/.well-known/openid-configuration') {
          return response({
            device_authorization_endpoint: 'https://id.example.org/oauth/v2/device_authorization',
            token_endpoint: 'https://id.example.org/oauth/v2/token',
          });
        }

        if (url === 'https://id.example.org/oauth/v2/device_authorization') {
          return response({
            device_code: 'dev-123',
            user_code: 'ABCD-1234',
            verification_uri: 'https://id.example.org/device',
            verification_uri_complete: 'https://id.example.org/device?user_code=ABCD-1234',
            expires_in: 300,
            interval: 5,
          });
        }

        throw new Error(`unexpected request: ${url}`);
      },
    };

    const endpoints = await discoverOidcEndpoints('https://id.example.org/', http);
    assert.equal(endpoints.token_endpoint, 'https://id.example.org/oauth/v2/token');

    const auth = await startOidcDeviceAuthorization(
      { issuer: 'https://id.example.org', client_id: 'cli-1' },
      http,
    );
    assert.equal(auth.device_code, 'dev-123');
    assert.equal(auth.user_code, 'ABCD-1234');
    assert.equal(calls[2].method, 'POST');
    assert.equal(calls[2].headers?.['content-type'], 'application/x-www-form-urlencoded');
    assert.match(String(calls[2].body), /client_id=cli-1/);
  });

  it('polls through authorization_pending and slow_down before returning tokens', async () => {
    const sleepCalls: number[] = [];
    let attempt = 0;
    const transports: Array<string | undefined> = [];

    const http: Send = {
      send: async (request) => {
        transports.push(request.transport);
        attempt += 1;
        if (attempt === 1) return response({ error: 'authorization_pending' }, 400);
        if (attempt === 2) return response({ error: 'slow_down' }, 400);
        return response({ id_token: 'id-tok', access_token: 'acc-tok' });
      },
    };

    const tokens = await pollOidcDeviceToken(
      { ...authFixture, interval: 2 },
      http,
      {
        sleepFn: async (ms) => {
          sleepCalls.push(ms);
        },
      },
    );

    assert.deepEqual(tokens, { idToken: 'id-tok', accessToken: 'acc-tok' });
    assert.deepEqual(sleepCalls, [2000, 2000, 7000]);
    assert.deepEqual(transports, ['direct', 'direct', 'direct']);
  });

  it('throws forbidden error when user denies device authorization', async () => {
    const http: Send = {
      send: async () => response(
        { error: 'access_denied', error_description: 'denied by user' },
        400,
      ),
    };

    await assert.rejects(
      () =>
        pollOidcDeviceToken(
          authFixture,
          http,
          {
            sleepFn: async () => {},
          },
        ),
      (err: unknown) => err instanceof YuzuError && err.code === 'forbidden' && err.message === 'denied by user',
    );
  });

  it('does not contact the token endpoint after an already cancelled flow', async () => {
    const abort = new AbortController();
    abort.abort();
    let calls = 0;
    const http: Send = { send: async () => { calls += 1; return response({}); } };
    await assert.rejects(pollOidcDeviceToken(
      { ...authFixture, device_code: 'cancelled' },
      http,
      { signal: abort.signal, sleepFn: async () => {} },
    ), (error: unknown) => error instanceof DOMException && error.name === 'AbortError');
    assert.equal(calls, 0);
  });

  it('rejects cancellation while waiting for the next token poll', async () => {
    const abort = new AbortController();
    let calls = 0;
    const http: Send = { send: async () => { calls += 1; return response({}); } };
    const pending = pollOidcDeviceToken(
      { ...authFixture, device_code: 'cancelled', interval: 100 },
      http,
      { signal: abort.signal },
    );
    abort.abort();
    await assert.rejects(pending, (error: unknown) => error instanceof DOMException && error.name === 'AbortError');
    assert.equal(calls, 0);
  });

  it('does not accept tokens returned after cancellation during response parsing', async () => {
    const abort = new AbortController();
    const http: Send = {
      send: async (request) => {
        assert.equal(request.signal, abort.signal);
        return {
          status: 200,
          headers: {},
          url: '',
          text: async () => {
            abort.abort();
            return JSON.stringify({ id_token: 'late-token' });
          },
          arrayBuffer: async () => new ArrayBuffer(0),
        };
      },
    };
    await assert.rejects(pollOidcDeviceToken(
      { ...authFixture, device_code: 'cancelled' },
      http,
      { signal: abort.signal, sleepFn: async () => {} },
    ), (error: unknown) => error instanceof DOMException && error.name === 'AbortError');
  });
});
