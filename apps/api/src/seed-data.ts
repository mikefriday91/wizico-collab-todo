import bcrypt from 'bcryptjs';
import type { PrismaClient } from '@prisma/client';
import { generateKeyBetween } from '@wizico/shared';

export const DEMO_PASSWORD = 'password123';

export const DEMO_USERS = [
  { id: '0b6f0d8e-7a51-4c1e-9f3a-5d2b8c7e1a01', email: 'alice@example.com', name: 'Alice' },
  { id: '0b6f0d8e-7a51-4c1e-9f3a-5d2b8c7e1a02', email: 'bob@example.com', name: 'Bob' },
  { id: '0b6f0d8e-7a51-4c1e-9f3a-5d2b8c7e1a03', email: 'carol@example.com', name: 'Carol' },
] as const;

export const DEMO_LIST_ID = '5f2c9a4e-3b7d-4e8f-a1c6-9d0e2b4f6a01';

/** Idempotent seed: users always; the demo list only if it does not exist yet. */
export async function seed(prisma: PrismaClient): Promise<void> {
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  for (const u of DEMO_USERS) {
    await prisma.user.upsert({
      where: { id: u.id },
      update: {},
      create: { ...u, passwordHash },
    });
  }

  const [alice, bob] = DEMO_USERS;
  if (await prisma.todoList.count({ where: { id: DEMO_LIST_ID } })) return;

  const texts = [
    ['Read the README conflict section', alice.id],
    ['Open /demo to see Alice and Bob side by side', alice.id],
    ['Edit the same task in both panes', bob.id],
    ['Go offline with the chaos panel, change things, reconnect', bob.id],
  ] as const;
  let position: string | null = null;
  await prisma.todoList.create({
    data: {
      id: DEMO_LIST_ID,
      title: 'Demo: shared list',
      ownerId: alice.id,
      version: 0,
      memberships: {
        create: [
          { userId: alice.id, role: 'admin' },
          { userId: bob.id, role: 'member' },
        ],
      },
      tasks: {
        create: texts.map(([text, createdById]) => {
          position = generateKeyBetween(position, null);
          return { id: crypto.randomUUID(), text, position, createdById, updatedById: createdById };
        }),
      },
    },
  });
}
