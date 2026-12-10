import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  activeLineIndex,
  ClockSync,
  DriftCorrector,
  parseLrc,
  QueueProtocolError,
  QueueReplica,
  shouldBePositionMs,
} from '../src/protocol-bundle.ts';

describe('ClockSync', () => {
  it('picks the sample with the smallest RTT', async () => {
    const samples = [
      { client: 1000, received: 1200, server: 1100 }, // rtt 200, offset 0
      { client: 2000, received: 2020, server: 2060 }, // rtt 20, offset 50
      { client: 3000, received: 3150, server: 3100 }, // rtt 150, offset 25
    ];
    let idx = 0;
    let phase: 'send' | 'recv' = 'send';
    const now = () => {
      const s = samples[idx];
      if (phase === 'send') {
        phase = 'recv';
        return s.client;
      }
      phase = 'send';
      idx += 1;
      return s.received;
    };
    const sync = new ClockSync(async (_type, data) => {
      const { client_time } = data as { client_time: number };
      const match = samples.find((s) => s.client === client_time)!;
      return { client_time, server_time: match.server };
    }, now);

    await sync.sync(3);
    assert.equal(sync.synced, true);
    assert.equal(sync.offset, 50);
  });

  it('smooths heartbeat offsets, rejects transient outliers, and re-anchors on sustained higher RTT', async () => {
    let now = 0;
    let serverTime = 1000;
    const sync = new ClockSync(async (_type, data) => {
      const { client_time } = data as { client_time: number };
      return { client_time, server_time: serverTime };
    }, () => now);

    const initial = sync.sync(1);
    now = 40;
    await initial;
    assert.equal(sync.offset, 980);

    now = 1000;
    serverTime = 2010;
    const heartbeat = sync.sync(1);
    now = 1020;
    await heartbeat;
    assert.equal(sync.offset, 985);

    // Transient spike is rejected.
    now = 2000;
    serverTime = 12_000;
    const spike1 = sync.sync(1);
    now = 2500;
    await spike1;
    assert.equal(sync.offset, 985);

    // Second consecutive higher-RTT sample still rejected.
    now = 3000;
    serverTime = 4100;
    const spike2 = sync.sync(1);
    now = 3200;
    await spike2;
    assert.equal(sync.offset, 985);

    // Third consecutive sustained higher-RTT sample (e.g. Wi-Fi -> cellular) re-anchors.
    now = 4000;
    serverTime = 5100;
    const cellular = sync.sync(1);
    now = 4200;
    await cellular;
    // offset sample = 5100 + 100 - 4200 = 1000; smoothed = 985 + (1000 - 985) * 0.25 = 988.75
    assert.equal(sync.offset, 988.75);
  });

  it('computes expected playback position from playback snapshot', () => {
    const pos = shouldBePositionMs(
      {
        playing: true,
        position_ms: 10_000,
        updated_at: 5_000,
        rate: 1.0,
        current: null,
      },
      7_500,
    );
    assert.equal(pos, 12_500);

    const pausedPos = shouldBePositionMs(
      {
        playing: false,
        position_ms: 10_000,
        updated_at: 5_000,
        rate: 1.0,
        current: null,
      },
      7_500,
    );
    assert.equal(pausedPos, 10_000);
  });
});

describe('QueueReplica', () => {
  const mkEntry = (entry_id: string, title: string) => ({
    entry_id,
    track_ref: `netease:${entry_id}`,
    title,
    artist: 'Artist',
    duration_ms: 180_000,
    requested_by: 'u1',
    requester_name: 'Alice',
    added_at: 1000,
  });
  it('assembles chunked snapshot and applies sequential patches', () => {
    const replica = new QueueReplica();
    const ready1 = replica.acceptSnapshot({
      revision: 3,
      part: 0,
      items: [mkEntry('1', 'Song 1')],
      done: false,
    });
    assert.equal(ready1, false);

    const ready2 = replica.acceptSnapshot({
      revision: 3,
      part: 1,
      items: [mkEntry('2', 'Song 2')],
      done: true,
    });
    assert.equal(ready2, true);
    assert.deepEqual(
      replica.state.items.map((e) => e.entry_id),
      ['1', '2'],
    );

    const applied = replica.acceptPatch({
      base_revision: 3,
      revision: 4,
      part: 0,
      ops: [
        { op: 'add', item: mkEntry('3', 'Song 3'), index: 1 },
        { op: 'remove', entry_id: '1' },
      ],
      done: true,
    });
    assert.equal(applied, true);
    assert.equal(replica.state.revision, 4);
    assert.deepEqual(
      replica.state.items.map((e) => e.entry_id),
      ['3', '2'],
    );
  });

  it('throws QueueProtocolError on revision gap', () => {
    const replica = new QueueReplica();
    replica.acceptSnapshot({
      revision: 5,
      part: 0,
      items: [mkEntry('1', 'Song 1')],
      done: true,
    });
    assert.throws(
      () =>
        replica.acceptPatch({
          base_revision: 7,
          revision: 8,
          part: 0,
          ops: [],
          done: true,
        }),
      QueueProtocolError,
    );
  });
});

describe('DriftCorrector', () => {
  it('learns baseline and seeks only when drift exceeds threshold', () => {
    const corrector = new DriftCorrector();
    const playback = {
      playing: true,
      position_ms: 10_000,
      updated_at: 1_000,
      rate: 1.0,
      current: {
        entry_id: 'e1',
        track_ref: 'netease:1',
        title: 'Song',
        artist: 'Artist',
        duration_ms: 180_000,
        requested_by: 'u1',
        added_at: 1000,
        stream_url: '/stream/v1/netease:1?ticket=abc',
      },
    };

    const initIntents = corrector.onPlayback(playback, 1_000);
    assert.deepEqual(initIntents, [{ type: 'seek', ms: 10_000 }]);

    const learn = corrector.sample(10_290, true, 1_250);
    assert.deepEqual(learn, []);

    const steady = corrector.sample(10_580, true, 1_500);
    assert.deepEqual(steady, []);

    const bigDrift = corrector.sample(11_400, true, 2_000);
    assert.deepEqual(bigDrift, [{ type: 'seek', ms: 11_040 }]);
  });
});

describe('parseLrc & activeLineIndex', () => {
  it('parses LRC timestamps, sorts lines, and finds active index', () => {
    const lines = parseLrc('[00:12.50]Second\n[00:05.00]First\n[00:20.000]Third');
    assert.equal(lines.length, 3);
    assert.deepEqual(lines[0], { timeMs: 5000, text: 'First' });
    assert.deepEqual(lines[1], { timeMs: 12500, text: 'Second' });
    assert.deepEqual(lines[2], { timeMs: 20000, text: 'Third' });

    assert.equal(activeLineIndex(lines, 4_000), -1);
    assert.equal(activeLineIndex(lines, 12_500), 1);
    assert.equal(activeLineIndex(lines, 25_000), 2);
  });
});
