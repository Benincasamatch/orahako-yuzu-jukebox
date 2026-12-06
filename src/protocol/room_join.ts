import { QueueReplica, type QueuePatchPart, type QueueSnapshotPart } from './queue_protocol.ts';
import type { Listener, Playback, RadioState } from './types.ts';

export type RoomSnapshot =
  | { type: 'playback.changed'; data: Playback }
  | { type: 'queue.snapshot'; data: QueueSnapshotPart }
  | { type: 'queue.patch'; data: QueuePatchPart }
  | { type: 'listeners.changed'; data: { listeners: Listener[] } }
  | { type: 'radio.changed'; data: { radio: RadioState | null } };

/** Stages a complete room snapshot without changing the currently joined room. */
export class RoomJoinSnapshot {
  readonly queueReplica = new QueueReplica();
  private playback: Playback | null = null;
  private listeners: Listener[] = [];
  private radio: RadioState | null = null;
  private readonly received = new Set<Exclude<RoomSnapshot['type'], 'queue.patch'>>();
  private readonly completion = Promise.withResolvers<void>();
  readonly ready = this.completion.promise;

  constructor() {
    this.queueReplica.beginJoin();
  }

  get state() {
    const queue = this.queueReplica.state;
    return {
      playback: this.playback,
      queue: queue.items,
      queueReady: queue.ready,
      listeners: this.listeners,
      radio: this.radio,
    };
  }

  accept(snapshot: RoomSnapshot): void {
    switch (snapshot.type) {
      case 'playback.changed':
        this.playback = snapshot.data;
        break;
      case 'queue.snapshot':
        if (!this.queueReplica.acceptSnapshot(snapshot.data)) return;
        break;
      case 'queue.patch':
        this.queueReplica.acceptPatch(snapshot.data);
        return;
      case 'listeners.changed':
        this.listeners = snapshot.data.listeners ?? [];
        break;
      case 'radio.changed':
        this.radio = snapshot.data.radio ?? null;
        break;
    }
    this.received.add(snapshot.type);
    if (this.received.size === 4) this.completion.resolve();
  }

  abort(error: Error): void {
    this.completion.reject(error);
  }
}
