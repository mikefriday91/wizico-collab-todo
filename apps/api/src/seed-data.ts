import bcrypt from 'bcryptjs';
import type { PrismaClient } from '@prisma/client';
import { DEMO_LIST_ID, DEMO_PASSWORD, DEMO_USERS, generateKeyBetween } from '@wizico/shared';

export { DEMO_LIST_ID, DEMO_PASSWORD, DEMO_USERS };

/** Idempotent seed: users always; the demo list only if it does not exist yet. */
export async function seed(prisma: PrismaClient): Promise<void> {
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  for (const { id, email, name } of DEMO_USERS) {
    await prisma.user.upsert({
      where: { id },
      update: {},
      create: { id, email, name, passwordHash },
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
