import { z } from 'zod';
import { TASK_TEXT_MAX } from './domain';

/**
 * Operations are *intents* sent by a client. The server validates them, checks
 * permissions/business rules, applies them atomically and broadcasts the resulting
 * events. Every op is wrapped in an envelope with a client-generated `opId`, which
 * makes delivery idempotent (safe to resend after a reconnect).
 */

const id = z.uuid();
const taskText = z.string().trim().min(1, 'Task text is required').max(TASK_TEXT_MAX);

export const CreateTaskOp = z.object({
  type: z.literal('task.create'),
  /** Client-generated id: lets offline clients reference a task before the server has seen it. */
  taskId: id,
  text: taskText,
  /** Insert after this task; `null`/omitted = append to the end. */
  afterId: id.nullable().optional(),
});

export const UpdateTextOp = z.object({
  type: z.literal('task.updateText'),
  taskId: id,
  text: taskText,
  /** `textVersion` the client's edit was based on (optimistic concurrency control). */
  baseVersion: z.number().int().positive(),
});

export const SetCompletedOp = z.object({
  type: z.literal('task.setCompleted'),
  taskId: id,
  /**
   * Absolute value instead of "toggle": toggles are not idempotent and two concurrent
   * toggles would silently cancel each other out.
   */
  completed: z.boolean(),
});

export const MoveTaskOp = z.object({
  type: z.literal('task.move'),
  taskId: id,
  /**
   * Neighbours as seen by the client at drop time. The server recomputes the position
   * against its current state, so concurrent moves never produce an invalid order.
   */
  afterId: id.nullable(),
  beforeId: id.nullable(),
});

export const DeleteTaskOp = z.object({
  type: z.literal('task.delete'),
  taskId: id,
  confirm: z
    .object({
      /** Admin confirmed deletion of a completed task. */
      completed: z.boolean().optional(),
      /** User acknowledged that someone else is editing the task right now. */
      beingEdited: z.boolean().optional(),
    })
    .optional(),
});

export const RestoreTaskOp = z.object({
  type: z.literal('task.restore'),
  taskId: id,
  /** Optionally restore with the restorer's draft text (e.g. edit interrupted by a delete). */
  text: taskText.optional(),
});

export const OpSchema = z.discriminatedUnion('type', [
  CreateTaskOp,
  UpdateTextOp,
  SetCompletedOp,
  MoveTaskOp,
  DeleteTaskOp,
  RestoreTaskOp,
]);

export const OpEnvelopeSchema = z.object({
  opId: id,
  listId: id,
  op: OpSchema,
});

export type CreateTaskOp = z.infer<typeof CreateTaskOp>;
export type UpdateTextOp = z.infer<typeof UpdateTextOp>;
export type SetCompletedOp = z.infer<typeof SetCompletedOp>;
export type MoveTaskOp = z.infer<typeof MoveTaskOp>;
export type DeleteTaskOp = z.infer<typeof DeleteTaskOp>;
export type RestoreTaskOp = z.infer<typeof RestoreTaskOp>;
export type Op = z.infer<typeof OpSchema>;
export type OpType = Op['type'];
export type OpEnvelope = z.infer<typeof OpEnvelopeSchema>;

// ---- HTTP payloads ----

export const LoginSchema = z.object({
  email: z.email().transform((e) => e.toLowerCase()),
  password: z.string().min(1),
});
export type LoginInput = z.infer<typeof LoginSchema>;

export const CreateListSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(120),
});
export type CreateListInput = z.infer<typeof CreateListSchema>;

export const CreateInviteSchema = z.object({
  /** Invite a specific user by email; omit to create a shareable link. */
  email: z
    .email()
    .transform((e) => e.toLowerCase())
    .optional(),
});
export type CreateInviteInput = z.infer<typeof CreateInviteSchema>;
