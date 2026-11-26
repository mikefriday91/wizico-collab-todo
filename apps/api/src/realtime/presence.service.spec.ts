import { PresenceService } from './presence.service';

describe('PresenceService', () => {
  const alice = { id: 'a', name: 'Alice' };
  const bob = { id: 'b', name: 'Bob' };

  it('aggregates several tabs of one user and keeps them online until the last tab leaves', () => {
    const p = new PresenceService();
    p.join('L', 's1', alice);
    p.join('L', 's2', alice);
    expect(p.users('L')).toEqual([{ userId: 'a', name: 'Alice', editingTaskId: null }]);
    p.leave('L', 's1');
    expect(p.users('L')).toHaveLength(1);
    expect(p.leaveAll('s2')).toEqual(['L']);
    expect(p.users('L')).toEqual([]);
  });

  it('reports the tab that is editing, preferring the most recent focus', () => {
    const p = new PresenceService();
    p.join('L', 's1', alice);
    p.join('L', 's2', alice);
    p.focus('L', 's1', 't1');
    expect(p.users('L')[0]?.editingTaskId).toBe('t1');
    p.focus('L', 's2', 't2');
    expect(p.users('L')[0]?.editingTaskId).toBe('t2');
    p.focus('L', 's2', null);
    expect(p.users('L')[0]?.editingTaskId).toBe('t1');
  });

  it('ignores focus from sockets that did not join the list', () => {
    const p = new PresenceService();
    expect(p.focus('L', 'stranger', 't1')).toBe(false);
    expect(p.users('L')).toEqual([]);
  });

  it('lists editors of a task and clears them when the task is deleted', () => {
    const p = new PresenceService();
    p.join('L', 's1', alice);
    p.join('L', 's2', bob);
    p.focus('L', 's1', 't1');
    p.focus('L', 's2', 't1');
    expect(
      p
        .editorsOf('L', 't1')
        .map((e) => e.name)
        .sort(),
    ).toEqual(['Alice', 'Bob']);
    expect(p.clearTask('L', 't1')).toBe(true);
    expect(p.editorsOf('L', 't1')).toEqual([]);
  });
});
