import { ListLock } from './list-lock';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('ListLock', () => {
  it('serializes work per list in FIFO order, even if earlier work is slower', async () => {
    const lock = new ListLock();
    const log: string[] = [];
    await Promise.all([
      lock.run('L', async () => {
        await sleep(30);
        log.push('first');
      }),
      lock.run('L', async () => {
        log.push('second');
      }),
    ]);
    expect(log).toEqual(['first', 'second']);
  });

  it('runs different lists concurrently', async () => {
    const lock = new ListLock();
    const log: string[] = [];
    await Promise.all([
      lock.run('A', async () => {
        await sleep(30);
        log.push('A');
      }),
      lock.run('B', async () => {
        log.push('B');
      }),
    ]);
    expect(log).toEqual(['B', 'A']);
  });

  it('a failing task does not block the queue', async () => {
    const lock = new ListLock();
    await expect(lock.run('L', () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    await expect(lock.run('L', async () => 42)).resolves.toBe(42);
  });
});
