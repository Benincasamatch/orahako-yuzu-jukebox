import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  discoverOidcEndpoints,
  pollOidcDeviceToken,
  startOidcDeviceAuthorization,
} from '../src/auth/oidcDevice.ts';
import { YuzuError } from '../src/protocol/types.ts';

describe('oidcDevice', () => {
  it('discovers endpoints and starts device authorization', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body?.toString() });

      if (url === 'https://id.example.org/.well-known/openid-configuration') {
        return new Response(
          JSON.stringify({
            device_authorization_endpoint: 'https://id.example.org/oauth/v2/device_authorization',
            token_endpoint: 'https://id.example.org/oauth/v2/token',
          }),
          { status: 200 },
        );
      }

      if (url === 'https://id.example.org/oauth/v2/device_authorization') {
        return new Response(
          JSON.stringify({
            device_code: 'dev-123',
            user_code: 'ABCD-1234',
            verification_uri: 'https://id.example.org/device',
            verification_uri_complete: 'https://id.example.org/device?user_code=ABCD-1234',
            expires_in: 300,
            interval: 5,
          }),
          { status: 200 },
        );
      }

      throw new Error(`unexpected fetch: ${url}`);
    };

    const endpoints = await discoverOidcEndpoints('https://id.example.org/', fetchFn);
    assert.equal(endpoints.token_endpoint, 'https://id.example.org/oauth/v2/token');

    const auth = await startOidcDeviceAuthorization(
      { issuer: 'https://id.example.org', client_id: 'cli-1' },
      fetchFn,
    );
    assert.equal(auth.device_code, 'dev-123');
    assert.equal(auth.user_code, 'ABCD-1234');
    assert.equal(calls[2].method, 'POST');
    assert.match(calls[2].body ?? '', /client_id=cli-1/);
  });

  it('polls through authorization_pending and slow_down before returning tokens', async () => {
    const sleepCalls: number[] = [];
    let attempt = 0;

    const fetchFn: typeof fetch = async () => {
      attempt += 1;
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: 'authorization_pending' }), { status: 400 });
      }
      if (attempt === 2) {
        return new Response(JSON.stringify({ error: 'slow_down' }), { status: 400 });
      }
      return new Response(
        JSON.stringify({ id_token: 'id-tok', access_token: 'acc-tok' }),
        { status: 200 },
      );
    };

    const tokens = await pollOidcDeviceToken(
      {
        device_code: 'dev-123',
        user_code: 'ABCD-1234',
        verification_uri: 'https://id.example.org/device',
        expires_in: 300,
        interval: 2,
        token_endpoint: 'https://id.example.org/oauth/v2/token',
        client_id: 'cli-1',
      },
      {
        fetchFn,
        sleepFn: async (ms) => {
          sleepCalls.push(ms);
        },
      },
    );

    assert.deepEqual(tokens, { idToken: 'id-tok', accessToken: 'acc-tok' });
    assert.deepEqual(sleepCalls, [2000, 2000, 7000]);
  });

  it('throws forbidden error when user denies device authorization', async () => {
    const fetchFn: typeof fetch = async () =>
      new Response(
        JSON.stringify({ error: 'access_denied', error_description: 'denied by user' }),
        { status: 400 },
      );

    await assert.rejects(
      () =>
        pollOidcDeviceToken(
          {
            device_code: 'dev-123',
            user_code: 'ABCD-1234',
            verification_uri: 'https://id.example.org/device',
            expires_in: 300,
            interval: 1,
            token_endpoint: 'https://id.example.org/oauth/v2/token',
            client_id: 'cli-1',
          },
          {
            fetchFn,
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
    await assert.rejects(pollOidcDeviceToken({
      device_code: 'cancelled', user_code: 'CODE', verification_uri: 'https://id.example.org/device',
      expires_in: 300, interval: 1, token_endpoint: 'https://id.example.org/token', client_id: 'cli',
    }, { signal: abort.signal, fetchFn: async () => { calls += 1; return new Response('{}'); }, sleepFn: async () => {} }),
    (error: unknown) => error instanceof DOMException && error.name === 'AbortError');
    assert.equal(calls, 0);
  });

  it('rejects cancellation while waiting for the next token poll', async () => {
    const abort = new AbortController();
    let calls = 0;
    const pending = pollOidcDeviceToken({
      device_code: 'cancelled', user_code: 'CODE', verification_uri: 'https://id.example.org/device',
      expires_in: 300, interval: 100, token_endpoint: 'https://id.example.org/token', client_id: 'cli',
    }, { signal: abort.signal, fetchFn: async () => { calls += 1; return new Response('{}'); } });
    abort.abort();
    await assert.rejects(pending, (error: unknown) => error instanceof DOMException && error.name === 'AbortError');
    assert.equal(calls, 0);
  });

  it('does not accept tokens returned after cancellation during response parsing', async () => {
    const abort = new AbortController();
    await assert.rejects(pollOidcDeviceToken({
      device_code: 'cancelled', user_code: 'CODE', verification_uri: 'https://id.example.org/device',
      expires_in: 300, interval: 1, token_endpoint: 'https://id.example.org/token', client_id: 'cli',
    }, { signal: abort.signal, sleepFn: async () => {}, fetchFn: async () => {
      const response = new Response('{}');
      response.json = async () => { abort.abort(); return { id_token: 'late-token' }; };
      return response;
    } }), (error: unknown) => error instanceof DOMException && error.name === 'AbortError');
  });
});
