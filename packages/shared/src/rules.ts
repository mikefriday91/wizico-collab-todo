import type { Role } from './domain';
import type { ConfirmationReason, ErrorCode } from './errors';

/**
 * Business rules live here so that the server (enforcement) and the client (UI hints,
 * confirmation dialogs) evaluate exactly the same logic. The server is the authority:
 * the client only uses these to avoid pointless round-trips and to ask for confirmation
 * up-front.
 */

export interface DeletionContext {
  actorId: string;
  actorRole: Role;
  task: { createdById: string; completed: boolean };
  /** Other users currently editing the task (from presence). */
  editors: { userId: string; name: string }[];
  confirm?: { completed?: boolean; beingEdited?: boolean };
}

export type DeletionDecision =
  | { allowed: true }
  | { allowed: false; code: Extract<ErrorCode, 'FORBIDDEN' | 'TASK_COMPLETED'>; message: string }
  | {
      allowed: false;
      code: 'CONFIRMATION_REQUIRED';
      reason: ConfirmationReason;
      message: string;
      editors?: { userId: string; name: string }[];
    };

/**
 * Rules (in evaluation order):
 *  1. A member may delete only tasks they created; an admin may delete any task.
 *  2. A completed task cannot be deleted (un-check it first)...
 *  3. ...except by an admin, who must explicitly confirm.
 *  4. If someone else is editing the task right now, the actor must acknowledge that.
 */
export function checkTaskDeletion(ctx: DeletionContext): DeletionDecision {
  const isAdmin = ctx.actorRole === 'admin';
  const isAuthor = ctx.task.createdById === ctx.actorId;

  if (!isAdmin && !isAuthor) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'Members can only delete tasks they created',
    };
  }

  if (ctx.task.completed) {
    if (!isAdmin) {
      return {
        allowed: false,
        code: 'TASK_COMPLETED',
        message: 'Completed tasks cannot be deleted. Un-check the task first.',
      };
    }
    if (!ctx.confirm?.completed) {
      return {
        allowed: false,
        code: 'CONFIRMATION_REQUIRED',
        reason: 'completed',
        message: 'This task is completed. Confirm that you want to delete it.',
      };
    }
  }

  const otherEditors = ctx.editors.filter((e) => e.userId !== ctx.actorId);
  if (otherEditors.length > 0 && !ctx.confirm?.beingEdited) {
    return {
      allowed: false,
      code: 'CONFIRMATION_REQUIRED',
      reason: 'beingEdited',
      message: `${otherEditors.map((e) => e.name).join(', ')} is editing this task right now.`,
      editors: otherEditors,
    };
  }

  return { allowed: true };
}

/** Whether the delete button should be offered at all (cheap UI-side check). */
export function canAttemptDelete(
  actorId: string,
  actorRole: Role,
  task: { createdById: string; completed: boolean },
): boolean {
  const decision = checkTaskDeletion({
    actorId,
    actorRole,
    task,
    editors: [],
    confirm: { completed: true, beingEdited: true },
  });
  return decision.allowed;
}

export function canManageList(role: Role): boolean {
  return role === 'admin';
}
