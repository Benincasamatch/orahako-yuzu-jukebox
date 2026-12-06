import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { QueueReplica } from '../src/protocol/queue_protocol.ts';
import { RoomJoinSnapshot } from '../src/protocol/room_join.ts';
import type { Playback, QueueEntry } from '../src/protocol/types.ts';

function joinResponse(): { promise: Promise<void>; resolve: () => void; reject: (error: Error) => void } {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function entry(id: string): QueueEntry {
  return {
    entry_id: id,
    track_ref: `provider:${id}`,
    title: id,
    artist: 'Artist',
    duration_ms: 180_000,
    requested_by: 'listener',
    added_at: 1000,
  };
}

const playback: Playback = {
  current: null,
  position_ms: 0,
  updated_at: 1000,
  playing: false,
  rate: 1,
};

function otherSnapshots(snapshot: RoomJoinSnapshot): void {
  snapshot.accept({ type: 'playback.changed', data: playback });
  snapshot.accept({ type: 'listeners.changed', data: { listeners: [{ id: 'listener', name: 'Listener' }] } });
  snapshot.accept({ type: 'radio.changed', data: { radio: null } });
}

describe('room join snapshots', () => {
  it('retains a queue chunk received before the join response until the final chunk arrives', async () => {
    const snapshot = new RoomJoinSnapshot();
    const response = joinResponse();
    const joined = Promise.all([response.promise, snapshot.ready]);
    otherSnapshots(snapshot);
    snapshot.accept({ type: 'queue.snapshot', data: {
      revision: 10, part: 0, items: [entry('first')], done: false,
    } });
    response.resolve();
    assert.equal(snapshot.state.queueReady, false);
    snapshot.accept({ type: 'queue.snapshot', data: {
      revision: 10, part: 1, items: [entry('second')], done: true,
    } });
    await joined;
    assert.deepEqual(snapshot.state.queue.map((item) => item.entry_id), ['first', 'second']);
    assert.equal(snapshot.state.queueReady, true);
    assert.deepEqual(snapshot.state.listeners, [{ id: 'listener', name: 'Listener' }]);
  });

  it('keeps complete early snapshots when the response arrives last', async () => {
    const snapshot = new RoomJoinSnapshot();
    const response = joinResponse();
    const joined = Promise.all([response.promise, snapshot.ready]);
    otherSnapshots(snapshot);
    snapshot.accept({ type: 'queue.snapshot', data: {
      revision: 20, part: 0, items: [entry('early')], done: true,
    } });
    await snapshot.ready;
    response.resolve();
    await joined;
    assert.deepEqual(snapshot.state.queue.map((item) => item.entry_id), ['early']);
    assert.equal(snapshot.queueReplica.state.revision, 20);
  });

  it('does not replace the committed queue when a join is rejected after receiving an incomplete snapshot', async () => {
    const committed = new QueueReplica();
    committed.acceptSnapshot({ revision: 4, part: 0, items: [entry('current-room')], done: true });
    const snapshot = new RoomJoinSnapshot();
    const response = joinResponse();
    const joined = Promise.all([response.promise, snapshot.ready]);
    snapshot.accept({ type: 'queue.snapshot', data: {
      revision: 30, part: 0, items: [entry('rejected-room')], done: false,
    } });
    response.reject(new Error('wrong room password'));
    await assert.rejects(joined, /wrong room password/);
    snapshot.abort(new Error('join cancelled'));
    assert.deepEqual(committed.state.items.map((item) => item.entry_id), ['current-room']);
    assert.equal(committed.state.revision, 4);
    assert.equal(committed.state.ready, true);
  });

  it('isolates a replacement join from late snapshots belonging to a superseded attempt', async () => {
    const superseded = new RoomJoinSnapshot();
    const replacement = new RoomJoinSnapshot();
    superseded.accept({ type: 'queue.snapshot', data: {
      revision: 5, part: 0, items: [entry('old-first')], done: false,
    } });
    otherSnapshots(replacement);
    replacement.accept({ type: 'queue.snapshot', data: {
      revision: 8, part: 0, items: [entry('replacement-room')], done: true,
    } });
    await replacement.ready;
    otherSnapshots(superseded);
    superseded.accept({ type: 'queue.snapshot', data: {
      revision: 5, part: 1, items: [entry('old-second')], done: true,
    } });
    await superseded.ready;
    assert.deepEqual(replacement.state.queue.map((item) => item.entry_id), ['replacement-room']);
    assert.equal(replacement.queueReplica.state.revision, 8);
  });

  it('applies a live queue patch received during the initial multipart snapshot', async () => {
    const snapshot = new RoomJoinSnapshot();
    otherSnapshots(snapshot);
    snapshot.accept({ type: 'queue.snapshot', data: {
      revision: 10, part: 0, items: [entry('first')], done: false,
    } });
    snapshot.accept({ type: 'queue.patch', data: {
      base_revision: 10, revision: 11, part: 0,
      ops: [{ op: 'add', index: 2, item: entry('live-addition') }], done: true,
    } });
    snapshot.accept({ type: 'queue.snapshot', data: {
      revision: 10, part: 1, items: [entry('second')], done: true,
    } });
    await snapshot.ready;
    assert.deepEqual(snapshot.state.queue.map((item) => item.entry_id), ['first', 'second', 'live-addition']);
    assert.equal(snapshot.queueReplica.state.revision, 11);
  });
  it('cancels an acknowledged snapshot while the join response is still pending', async () => {
    const snapshot = new RoomJoinSnapshot();
    const response = joinResponse();
    const joined = Promise.race([Promise.all([response.promise, snapshot.ready]), snapshot.cancelled]);
    otherSnapshots(snapshot);
    snapshot.accept({ type: 'queue.snapshot', data: { revision: 1, part: 0, items: [], done: true } });
    await snapshot.ready;
    snapshot.abort(new Error('connection closed'));
    await assert.rejects(joined, /connection closed/);
    response.resolve();
  });
});
