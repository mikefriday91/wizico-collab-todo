import type { Task } from '@prisma/client';
import type { TaskDto } from '@wizico/shared';

export function toTaskDto(t: Task): TaskDto {
  return {
    id: t.id,
    listId: t.listId,
    text: t.text,
    textVersion: t.textVersion,
    completed: t.completed,
    position: t.position,
    createdById: t.createdById,
    updatedById: t.updatedById,
    updatedAt: t.updatedAt.toISOString(),
  };
}
