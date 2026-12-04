"use client";

import { useState, useTransition } from "react";
import { setTaskDueDateAction } from "@/app/actions/tasks";

/**
 * A task's due date on its project row, and the way to change it. Click the
 * date to get a date field in its place; Enter or Save moves the task, Escape
 * or × leaves it. A task with no date offers "Set due date" instead.
 *
 * The label itself ("3 days overdue", "Due Dec 15") is worked out on the
 * server, so it agrees with the server's idea of today.
 */
export function TaskDueDateInline({
  taskId,
  taskName,
  dueDate,
  label,
  overdue,
}: {
  taskId: string;
  taskName: string;
  /** `YYYY-MM-DD`, or "" for no date. */
  dueDate: string;
  /** What the row shows for that date, e.g. "Due in 6 days". */
  label: string;
  overdue: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(dueDate);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function save(next: string) {
    setError(null);
    start(async () => {
      const fd = new FormData();
      fd.set("id", taskId);
      fd.set("dueDate", next);
      const res = await setTaskDueDateAction(fd);
      if (res?.error) setError(res.error);
      else setEditing(false);
    });
  }

  function cancel() {
    setValue(dueDate);
    setError(null);
    setEditing(false);
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setValue(dueDate);
          setEditing(true);
        }}
        title={dueDate ? "Change the due date" : "Give this task a due date"}
        aria-label={
          dueDate ? `Change due date for ${taskName}` : `Set a due date for ${taskName}`
        }
        className={`rounded underline decoration-dotted decoration-ink-300 underline-offset-2 hover:text-ink-900 hover:decoration-ink-500 ${
          overdue ? "font-medium text-bad-700" : ""
        } ${dueDate ? "" : "text-ink-400"}`}
      >
        {dueDate ? label : "Set due date"}
      </button>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <input
        type="date"
        value={value}
        autoFocus
        disabled={pending}
        aria-label={`New due date for ${taskName}`}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (value && value !== dueDate) save(value);
          } else if (e.key === "Escape") {
            cancel();
          }
        }}
        className="input w-[8.5rem] py-0.5 text-xs tnum"
      />
      <button
        type="button"
        onClick={() => save(value)}
        disabled={pending || !value || value === dueDate}
        className="btn-primary btn-sm py-0.5"
      >
        {pending ? "Saving…" : "Save"}
      </button>
      {dueDate ? (
        <button
          type="button"
          onClick={() => save("")}
          disabled={pending}
          className="btn-secondary btn-sm py-0.5"
          title="Take the due date off this task"
        >
          No date
        </button>
      ) : null}
      <button
        type="button"
        onClick={cancel}
        disabled={pending}
        aria-label="Cancel"
        className="px-1 text-ink-400 hover:text-ink-700"
      >
        ×
      </button>
      {error ? (
        <span role="alert" className="w-full text-xs text-bad-700">
          {error}
        </span>
      ) : null}
    </span>
  );
}
