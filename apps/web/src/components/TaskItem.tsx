'use client';

import { memo, useEffect, useRef, useState } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { canAttemptDelete, type PresenceUser, type Role, type TaskDto } from '@wizico/shared';
import { userColor } from '@/lib/colors';

export interface TaskItemProps {
  task: TaskDto;
  meId: string;
  role: Role;
  /** Other users currently editing this task. */
  editors: PresenceUser[];
  pending: boolean;
  nameOf: (userId: string) => string;
  onFocus: (taskId: string | null) => void;
  onDraft: (text: string) => void;
  onSave: (taskId: string, text: string, baseVersion: number) => void;
  onToggle: (taskId: string, completed: boolean) => void;
  onDelete: (taskId: string) => void;
}

function TaskItemImpl({
  task,
  meId,
  role,
  editors,
  pending,
  nameOf,
  onFocus,
  onDraft,
  onSave,
  onToggle,
  onDelete,
}: TaskItemProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
  });
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(task.text);
  /** textVersion the current edit is based on (optimistic concurrency control). */
  const [base, setBase] = useState({ version: task.textVersion, text: task.text });
  const inputRef = useRef<HTMLInputElement>(null);
  const editingRef = useRef(false);

  useEffect(() => {
    if (!editing) setValue(task.text);
  }, [task.text, editing]);

  const startEdit = () => {
    setBase({ version: task.textVersion, text: task.text });
    setValue(task.text);
    editingRef.current = true;
    setEditing(true);
    onFocus(task.id);
    onDraft(task.text);
    requestAnimationFrame(() => inputRef.current?.select());
  };

  const finish = (save: boolean) => {
    if (!editingRef.current) return; // Enter + deferred blur must not save twice
    editingRef.current = false;
    setEditing(false);
    onFocus(null);
    const text = value.trim();
    if (save && text && text !== base.text) onSave(task.id, text, base.version);
    else setValue(task.text);
  };

  const finishRef = useRef(finish);
  finishRef.current = finish;

  /** Someone else saved a new text while we are editing: tell the user right away. */
  const changedUnderneath = editing && task.textVersion !== base.version && task.text !== base.text;

  const deletable = canAttemptDelete(meId, role, task);
  const deleteHint = deletable
    ? 'Delete'
    : task.createdById !== meId && role !== 'admin'
      ? 'Only the author or the admin can delete this task'
      : 'Un-check the task before deleting it';

  const editor = editors[0];
  const ring = editor ? userColor(editor.userId) : undefined;

  return (
    <li
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        boxShadow: ring ? `0 0 0 2px ${ring}` : undefined,
      }}
      className={`card group relative flex items-start gap-3 px-3 py-2.5 ${isDragging ? 'z-10 opacity-80 shadow-xl' : ''}`}
      data-testid="task"
    >
      <button
        className="mt-0.5 cursor-grab touch-none text-muted hover:text-white active:cursor-grabbing"
        aria-label="Drag to reorder"
        {...attributes}
        {...listeners}
      >
        ⋮⋮
      </button>
      <input
        type="checkbox"
        className="mt-1 h-4 w-4 shrink-0 accent-accent"
        checked={task.completed}
        onChange={(e) => onToggle(task.id, e.target.checked)}
        aria-label="Completed"
      />
      <div className="min-w-0 flex-1">
        {editing ? (
          <input
            ref={inputRef}
            className="input py-1"
            value={value}
            maxLength={500}
            autoFocus
            onChange={(e) => {
              setValue(e.target.value);
              onDraft(e.target.value);
            }}
            onBlur={() => {
              // If focus left the whole document (other tab/window/iframe), keep the edit
              // open instead of committing half-typed text; a blur inside the page saves.
              // hasFocus() is only accurate after the focus transfer, hence the next tick.
              setTimeout(() => {
                if (document.hasFocus() && document.activeElement !== inputRef.current) {
                  finishRef.current(true);
                }
              }, 0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') finish(true);
              if (e.key === 'Escape') finish(false);
            }}
          />
        ) : (
          <button
            className={`block w-full cursor-text break-words text-left text-sm ${task.completed ? 'text-muted line-through' : ''}`}
            onClick={startEdit}
            title="Click to edit"
          >
            {task.text}
          </button>
        )}
        {changedUnderneath && (
          <div className="mt-1.5 rounded-md border border-amber-400/40 bg-amber-400/10 px-2 py-1 text-xs text-amber-200">
            {nameOf(task.updatedById)} changed this to “{task.text}”.{' '}
            <button
              className="underline"
              onMouseDown={(e) => e.preventDefault() /* keep focus in the input */}
              onClick={() => {
                setBase({ version: task.textVersion, text: task.text });
                setValue(task.text);
              }}
            >
              Use theirs
            </button>{' '}
            or keep typing — saving yours will ask how to merge.
          </div>
        )}
        <div className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-muted">
          <span>by {nameOf(task.createdById)}</span>
          {pending && <span className="text-amber-300">• saving…</span>}
          {editors.map((e) => (
            <span key={e.userId} style={{ color: userColor(e.userId) }}>
              • {e.name} is editing…
            </span>
          ))}
        </div>
      </div>
      <button
        className="btn btn-danger px-2 py-1 text-xs opacity-60 group-hover:opacity-100"
        onClick={() => onDelete(task.id)}
        disabled={!deletable}
        title={deleteHint}
        aria-label={deleteHint}
      >
        ✕
      </button>
    </li>
  );
}

export const TaskItem = memo(TaskItemImpl);
