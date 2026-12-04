"use client";

import { useActionState, useEffect, useState } from "react";
import {
  deleteTemplateTaskAction,
  updateTemplateTaskAction,
} from "@/app/actions/templates";
import { SubmitButton } from "@/components/SubmitButton";
import { ErrorNote } from "@/components/ui";

/**
 * "Edit" on a template step: its name, notes, due day, estimate and default
 * owner, plus delete. Changes reach projects created from the template from
 * now on; projects already running keep their own copies.
 */
export function EditTemplateTaskButton({
  task,
  people,
}: {
  task: {
    id: string;
    name: string;
    description: string | null;
    offsetDays: number | null;
    estimatedHours: number | null;
    defaultAssigneeId: string | null;
  };
  people: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(updateTemplateTaskAction, {});

  useEffect(() => {
    if (state.ok) setOpen(false);
  }, [state]);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="btn-ghost btn-sm text-ink-500 hover:text-ink-900"
        aria-label={`Edit ${task.name}`}
      >
        Edit
      </button>
    );
  }

  const f = (name: string) => `tt-${task.id}-${name}`;

  return (
    <div
      className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-ink-900/40 p-4 sm:p-8"
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <div className="card w-full max-w-lg p-5" role="dialog" aria-label={`Edit ${task.name}`}>
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-base font-semibold text-ink-900">Edit template step</h2>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => setOpen(false)}
            aria-label="Close"
          >
            ×
          </button>
        </div>
        <p className="mb-4 text-sm text-ink-500">
          Projects created from this template from now on get the change.
          Projects already running keep their own copy, edited on the project.
        </p>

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

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="label" htmlFor={f("offset")}>
                Due day
              </label>
              <input
                id={f("offset")}
                name="offsetDays"
                type="number"
                step="1"
                defaultValue={task.offsetDays ?? ""}
                className="input"
                placeholder="No date"
              />
              <p className="mt-1 text-xs text-ink-500">
                Days after kickoff. 0 is kickoff day; blank for no date.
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
            <div>
              <label className="label" htmlFor={f("owner")}>
                Owner
              </label>
              <select
                id={f("owner")}
                name="defaultAssigneeId"
                defaultValue={task.defaultAssigneeId ?? ""}
                className="input"
              >
                <option value="">Assign later</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <ErrorNote message={state.error} />

          <div className="flex items-center justify-between gap-2 border-t border-ink-100 pt-4">
            <button
              type="submit"
              formAction={deleteTemplateTaskAction}
              formNoValidate
              className="btn-ghost btn-sm text-bad-700"
              onClick={(e) => {
                if (!window.confirm(`Delete "${task.name}" from the template?`)) {
                  e.preventDefault();
                }
              }}
            >
              Delete step
            </button>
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
