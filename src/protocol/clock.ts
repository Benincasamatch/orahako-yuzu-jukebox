import { YuzuError } from './types.ts';

export type ClockRequest = (type: string, data?: unknown) => Promise<unknown>;

const MAX_CONSECUTIVE_REJECTS = 3;

/** Estimates server wall-clock time from the lowest-latency ping sample. */
export class ClockSync {
  private offsetMs = 0;
  private bestRttMs = Number.POSITIVE_INFINITY;
  private consecutiveRejected = 0;
  private hasSynced = false;
  private readonly sendRequest: ClockRequest;
  private readonly now: () => number;

  constructor(sendRequest: ClockRequest, now: () => number = Date.now) {
    this.sendRequest = sendRequest;
    this.now = now;
  }
  get offset(): number {
    return this.offsetMs;
  }

  get synced(): boolean {
    return this.hasSynced;
  }

  serverNow(): number {
    return this.now() + this.offsetMs;
  }

  async sync(rounds = 5): Promise<void> {
    if (!Number.isInteger(rounds) || rounds < 1) {
      throw new YuzuError('bad_request', 'clock sync rounds must be a positive integer');
    }

    let bestRtt = Number.POSITIVE_INFINITY;
    let bestOffset = 0;

    for (let round = 0; round < rounds; round += 1) {
      const clientTime = this.now();
      const raw = await this.sendRequest('ping', { client_time: clientTime });
      const receivedAt = this.now();
      if (
        raw === null ||
        typeof raw !== 'object' ||
        !('client_time' in raw) ||
        typeof raw.client_time !== 'number' ||
        !('server_time' in raw) ||
        typeof raw.server_time !== 'number'
      ) {
        throw new YuzuError('internal', 'invalid pong response');
      }

      const rtt = receivedAt - raw.client_time;
      const offset = raw.server_time + rtt / 2 - receivedAt;
      if (rtt < bestRtt) {
        bestRtt = rtt;
        bestOffset = offset;
      }
    }

    const isOutlier =
      this.hasSynced &&
      bestRtt > Math.max(this.bestRttMs * 2, this.bestRttMs + 50);

    if (isOutlier) {
      this.consecutiveRejected += 1;
      if (this.consecutiveRejected < MAX_CONSECUTIVE_REJECTS) {
        return;
      }
      // Sustained higher RTT (e.g. Wi-Fi -> cellular): re-anchor the RTT baseline.
      this.bestRttMs = bestRtt;
      this.consecutiveRejected = 0;
    } else {
      this.consecutiveRejected = 0;
      this.bestRttMs = Number.isFinite(this.bestRttMs)
        ? Math.min(bestRtt, this.bestRttMs) === bestRtt
          ? bestRtt
          : this.bestRttMs + (bestRtt - this.bestRttMs) * 0.1
        : bestRtt;
    }

    this.offsetMs = this.hasSynced
      ? this.offsetMs + (bestOffset - this.offsetMs) * 0.25
      : bestOffset;
    this.hasSynced = true;
  }
}
