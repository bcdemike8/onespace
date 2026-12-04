"use client";

import { useActionState, useEffect, useState } from "react";
import { deleteTaskAction, editTaskAction } from "@/app/actions/tasks";
import { SubmitButton } from "@/components/SubmitButton";
import { ErrorNote } from "@/components/ui";

/**
 * "Edit" on a project task: its name, notes, due date and estimate, plus
 * delete. Owner and status stay on the row, where they're one click.
 *
 * A task stamped from a template is an ordinary task once it's on the
 * project, so this is how a step is reworded, re-dated or dropped when the
 * scope changes - without touching the template other projects use.
 */
export function EditTaskButton({
  task,
  canDelete,
}: {
  task: {
    id: string;
    name: string;
    description: string | null;
    /** `YYYY-MM-DD`, or "" for no date. */
    dueDate: string;
    estimatedHours: number | null;
    loggedMinutes: number;
  };
  canDelete: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(editTaskAction, {});

  // Close once saved. Keyed on the state object, so a second save in the
  // same visit closes it again.
  useEffect(() => {
    if (state.ok) setOpen(false);
  }, [state]);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="btn-ghost btn-sm text-ink-500 hover:text-ink-900"
        title="Edit name, notes, due date or estimate"
        aria-label={`Edit ${task.name}`}
      >
        ✎
      </button>
    );
  }

  const f = (name: string) => `task-${task.id}-${name}`;

  return (
    <div
      className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-ink-900/40 p-4 sm:p-8"
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <div className="card w-full max-w-lg p-5" role="dialog" aria-label={`Edit ${task.name}`}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-ink-900">Edit task</h2>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => setOpen(false)}
            aria-label="Close"
          >
            ×
          </button>
        </div>

        <form action={action} className="space-y-4">
          <input type="hidden" name="id" value={task.id} />

          <div>
            <label className="label" htmlFor={f("name")}>
              Name
            </label>
            <input
              id={f("name")}
              name="name"
              required
              autoFocus
              defaultValue={task.name}
              className="input"
            />
          </div>

          <div>
            <label className="label" htmlFor={f("description")}>
              Notes
            </label>
            <textarea
              id={f("description")}
              name="description"
              rows={3}
              defaultValue={task.description ?? ""}
              className="input"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor={f("due")}>
                Due date
              </label>
              <input
                id={f("due")}
                name="dueDate"
                type="date"
                defaultValue={task.dueDate}
                className="input"
              />
              <p className="mt-1 text-xs text-ink-500">
                Clear it for no due date. To move the whole schedule, use
                Shift due dates above the tasks.
              </p>
            </div>
            <div>
              <label className="label" htmlFor={f("hours")}>
                Estimate (hours)
              </label>
              <input
                id={f("hours")}
                name="estimatedHours"
                type="number"
                min="0"
                step="0.25"
                defaultValue={task.estimatedHours ?? ""}
                className="input"
              />
            </div>
          </div>

          <ErrorNote message={state.error} />

          <div className="flex items-center justify-between gap-2 border-t border-ink-100 pt-4">
            {canDelete ? (
              <button
                type="submit"
                formAction={deleteTaskAction}
                formNoValidate
                className="btn-ghost btn-sm text-bad-700"
                onClick={(e) => {
                  if (!window.confirm(`Delete "${task.name}" and its subtasks?`)) {
                    e.preventDefault();
                  }
                }}
              >
                Delete task
              </button>
            ) : (
              <span className="text-xs text-ink-500">
                {task.loggedMinutes > 0
                  ? "Time is logged against this task, so only an admin can delete it."
                  : null}
              </span>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setOpen(false)}
              >
                Cancel
              </button>
              <SubmitButton pendingLabel="Saving…">Save</SubmitButton>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
