"use client";

import { useActionState, useEffect, useMemo, useState } from "react";
import { shiftProjectDatesAction } from "@/app/actions/tasks";
import { SubmitButton } from "@/components/SubmitButton";
import { ErrorNote } from "@/components/ui";
import { MAX_SHIFT_DAYS, daysBetween } from "@/lib/schedule-shift";

/**
 * "Shift due dates" on a project: move every open task by the same number
 * of days, for a late kickoff or a phase that slipped. The days can be typed,
 * or worked out from a new kickoff date.
 */
export function ShiftScheduleButton({
  projectId,
  startDate,
  dueDate,
  tasks,
}: {
  projectId: string;
  /** The project's `YYYY-MM-DD` start and target dates, or "". */
  startDate: string;
  dueDate: string;
  /** Every task's `YYYY-MM-DD` due date ("" for none) and whether it's done. */
  tasks: { dueDate: string; done: boolean }[];
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(shiftProjectDatesAction, {});
  const [direction, setDirection] = useState<"later" | "earlier">("later");
  const [amount, setAmount] = useState("");
  const [newStart, setNewStart] = useState(startDate);
  const [onOrAfter, setOnOrAfter] = useState("");
  const [moveProject, setMoveProject] = useState(true);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (state.ok) {
      setOpen(false);
      setDone(state.message ?? "Dates moved.");
    }
  }, [state]);

  const n = Number(amount);
  const days =
    amount && Number.isInteger(n) && n > 0 ? (direction === "later" ? n : -n) : 0;

  // How many would move - the same rule the server applies.
  const moving = useMemo(
    () =>
      tasks.filter(
        (t) => t.dueDate && !t.done && (!onOrAfter || t.dueDate >= onOrAfter),
      ).length,
    [tasks, onOrAfter],
  );

  function pickStart(value: string) {
    setNewStart(value);
    if (!startDate || !value) return;
    const d = daysBetween(startDate, value);
    setDirection(d < 0 ? "earlier" : "later");
    setAmount(d === 0 ? "" : String(Math.abs(d)));
  }

  function openDialog() {
    setDone(null);
    setAmount("");
    setDirection("later");
    setNewStart(startDate);
    setOnOrAfter("");
    setMoveProject(true);
    setOpen(true);
  }

  if (!open) {
    return (
      <div className="flex flex-wrap items-center justify-end gap-3">
        {done ? <span className="text-xs text-good-700">{done}</span> : null}
        <button type="button" className="btn-secondary btn-sm" onClick={openDialog}>
          Shift due dates
        </button>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-ink-900/40 p-4 sm:p-8"
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <div className="card w-full max-w-lg p-5" role="dialog" aria-label="Shift due dates">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-base font-semibold text-ink-900">Shift due dates</h2>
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
          Moves every open task by the same number of days, so the gaps between
          steps stay the same. Finished tasks keep their dates.
        </p>

        <form action={action} className="space-y-4">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="days" value={days} />

          {startDate ? (
            <div>
              <label className="label" htmlFor="shift-start">
                New kickoff date
              </label>
              <input
                id="shift-start"
                type="date"
                value={newStart}
                onChange={(e) => pickStart(e.target.value)}
                className="input max-w-[12rem]"
              />
              <p className="mt-1 text-xs text-ink-500">
                The project started{" "}
                {new Date(`${startDate}T00:00:00Z`).toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                  timeZone: "UTC",
                })}
                . Pick the day it actually kicked
                off and the days below are worked out for you.
              </p>
            </div>
          ) : null}

          <div>
            <span className="label">Move them</span>
            <div className="flex items-center gap-2">
              <input
                aria-label="Number of days"
                type="number"
                min="1"
                max={MAX_SHIFT_DAYS}
                step="1"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="input w-24"
                placeholder="7"
              />
              <span className="text-sm text-ink-700">days</span>
              <select
                aria-label="Direction"
                value={direction}
                onChange={(e) => setDirection(e.target.value as "later" | "earlier")}
                className="input w-32"
              >
                <option value="later">later</option>
                <option value="earlier">earlier</option>
              </select>
            </div>
          </div>

          <div>
            <label className="label" htmlFor="shift-from">
              Only tasks due on or after{" "}
              <span className="font-normal text-ink-400">(optional)</span>
            </label>
            <input
              id="shift-from"
              name="onOrAfter"
              type="date"
              value={onOrAfter}
              onChange={(e) => setOnOrAfter(e.target.value)}
              className="input max-w-[12rem]"
            />
            <p className="mt-1 text-xs text-ink-500">
              To push back the rest of the project without moving the steps
              before this day. Leave blank to move them all.
            </p>
          </div>

          {startDate || dueDate ? (
            <label className="flex items-start gap-2 text-sm text-ink-700">
              <input
                type="checkbox"
                name="moveProject"
                checked={moveProject}
                onChange={(e) => setMoveProject(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Also move the project&apos;s start date
                {dueDate ? " and target completion" : ""}
              </span>
            </label>
          ) : null}

          <p className="rounded-lg bg-ink-50 px-3 py-2 text-sm text-ink-700">
            {days === 0
              ? `${moving} open task${moving === 1 ? "" : "s"} with a due date would move.`
              : `${moving} open task${moving === 1 ? "" : "s"} will move ${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"} ${days > 0 ? "later" : "earlier"}.`}
          </p>

          <ErrorNote message={state.error} />

          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <SubmitButton pendingLabel="Moving…" disabled={days === 0}>
              Move dates
            </SubmitButton>
          </div>
        </form>
      </div>
    </div>
  );
}
