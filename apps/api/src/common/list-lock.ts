import { Injectable } from '@nestjs/common';

/**
 * In-process FIFO mutex per list.
 *
 * Correctness across processes is guaranteed by the `SELECT ... FOR UPDATE` row lock on
 * the list inside each operation's transaction. This in-process queue additionally makes
 * sure that, within one instance, broadcasts leave in the same order as commits (two
 * transactions committing back-to-back could otherwise emit out of order). Clients still
 * detect version gaps and resync, so multi-instance deployments stay correct.
 */
@Injectable()
export class ListLock {
  private readonly tails = new Map<string, Promise<unknown>>();

  async run<T>(listId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(listId) ?? Promise.resolve();
    const result = prev.catch(() => undefined).then(fn);
    const tail = result.catch(() => undefined);
    this.tails.set(listId, tail);
    try {
      return await result;
    } finally {
      // Drop the entry once the queue is drained to avoid leaking memory per list.
      if (this.tails.get(listId) === tail) this.tails.delete(listId);
    }
  }
}
