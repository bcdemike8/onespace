"use client";

import { useActionState, useEffect, useState } from "react";
import { moveMeetingProjectAction, type ActionState } from "@/app/actions/google";
import { ComboBox, type ComboOption } from "@/components/ComboBox";
import { SubmitButton } from "@/components/SubmitButton";

/**
 * Change the project a logged call is filed to. Folded away behind a link,
 * because most calls are filed right and the picker is the exception.
 *
 * `hasEntry` says whether the call has time of its own on the timesheet: that
 * time moves too, and such a call can't be left with no project.
 */
export function MoveProject({
  id,
  projectId,
  options,
  hasEntry,
}: {
  id: string;
  projectId: string | null;
  options: ComboOption[];
  hasEntry: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(moveMeetingProjectAction, {} as ActionState);
  // Closed again once it has saved; left open on an error, to read it.
  useEffect(() => {
    if (state.ok) setOpen(false);
  }, [state]);

  if (!open) {
    return (
      <span className="inline-flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="text-brand-700 hover:underline"
        >
          {projectId ? "Change project" : "File to a project"}
        </button>
        {state.ok && state.message ? <span className="text-good-700">{state.message}</span> : null}
      </span>
    );
  }

  return (
    <form
      action={action}
      className="flex w-full flex-wrap items-center gap-2"
    >
      <input type="hidden" name="id" value={id} />
      <ComboBox
        name="projectId"
        options={options}
        value={projectId}
        placeholder={hasEntry ? "Pick a project" : "No project"}
        className="w-80"
      />
      <SubmitButton pendingLabel="Saving…" className="btn-secondary btn-sm">
        Save
      </SubmitButton>
      <button type="button" onClick={() => setOpen(false)} className="btn-ghost btn-sm">
        Cancel
      </button>
      <span className="w-full text-ink-500">
        {hasEntry
          ? "Its time entry moves too, at the new project's rates."
          : "No time entry of its own, so only the call moves."}
      </span>
      {state.error ? <span className="w-full text-bad-700">{state.error}</span> : null}
    </form>
  );
}
