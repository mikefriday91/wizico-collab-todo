/**
 * Seeded demo data (public by design: documented in the README and used by the /demo
 * split-screen page to sign both panes in). Never use these in a real deployment.
 */
export const DEMO_PASSWORD = 'password123';

export const DEMO_USERS = [
  {
    id: '0b6f0d8e-7a51-4c1e-9f3a-5d2b8c7e1a01',
    email: 'alice@example.com',
    name: 'Alice',
    key: 'alice',
  },
  { id: '0b6f0d8e-7a51-4c1e-9f3a-5d2b8c7e1a02', email: 'bob@example.com', name: 'Bob', key: 'bob' },
  {
    id: '0b6f0d8e-7a51-4c1e-9f3a-5d2b8c7e1a03',
    email: 'carol@example.com',
    name: 'Carol',
    key: 'carol',
  },
] as const;

export const DEMO_LIST_ID = '5f2c9a4e-3b7d-4e8f-a1c6-9d0e2b4f6a01';
