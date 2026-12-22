"use client";

import { useRef } from "react";
import type { ProjectStatus } from "@prisma/client";
import { setProjectStatusAction } from "@/app/actions/projects";
import { SubmitButton } from "@/components/SubmitButton";

/**
 * Finish a project, put it away, or bring it back.
 *
 * In the header, next to the project's name, because it is the last thing
 * somebody does on a project and it was previously a dropdown inside an
 * admin-only settings dialog — which meant the person who actually finished
 * the work could not say so.
 *
 * Only the move that makes sense from here is offered. A list of four
 * statuses asks you to know the model; two buttons ask you what happened.
 *
 * Put on hold is here too, for the same reason: the consultant is the one
 * who knows the client has paused. It asks why, because the admins who get
 * told about it will want to know, and on-hold projects stop being chased
 * for weekly status updates.
 */
export function ProjectLifecycle({
  projectId,
  status,
  openTasks,
}: {
  projectId: string;
  status: ProjectStatus;
  /** Shown in the confirmation, because finishing with work left is a choice. */
  openTasks: number;
}) {
  const done = status === "COMPLETED";
  const archived = status === "ARCHIVED";
  const onHold = status === "ON_HOLD";

  return (
    <>
      {status === "ACTIVE" ? <PutOnHold projectId={projectId} /> : null}

      {onHold ? (
        <form action={setProjectStatusAction}>
          <input type="hidden" name="id" value={projectId} />
          <input type="hidden" name="status" value="ACTIVE" />
          <SubmitButton pendingLabel="Resuming…" className="btn-secondary">
            Resume
          </SubmitButton>
        </form>
      ) : null}

      {!done && !archived ? (
        <form
          action={setProjectStatusAction}
          onSubmit={(e) => {
            if (openTasks === 0) return;
            const ok = confirm(
              `${openTasks} task${openTasks === 1 ? " is" : "s are"} still open. ` +
                "Mark this project complete anyway?",
            );
            if (!ok) e.preventDefault();
          }}
        >
          <input type="hidden" name="id" value={projectId} />
          <input type="hidden" name="status" value="COMPLETED" />
          <SubmitButton pendingLabel="Completing…" className="btn-primary">
            Mark complete
          </SubmitButton>
        </form>
      ) : null}

      {done ? (
        <form action={setProjectStatusAction}>
          <input type="hidden" name="id" value={projectId} />
          <input type="hidden" name="status" value="ARCHIVED" />
          <SubmitButton pendingLabel="Archiving…" className="btn-secondary">
            Archive
          </SubmitButton>
        </form>
      ) : null}

      {done || archived ? (
        <form action={setProjectStatusAction}>
          <input type="hidden" name="id" value={projectId} />
          <input type="hidden" name="status" value="ACTIVE" />
          <SubmitButton pendingLabel="Reopening…" className="btn-secondary">
            Reopen
          </SubmitButton>
        </form>
      ) : null}
    </>
  );
}

/**
 * The button and the dialog that asks why.
 *
 * A dialog in the page rather than window.prompt(): a browser that has been
 * told to stop showing pop-ups, or one embedded in another app, answers a
 * prompt with null without showing it. That is the same answer as Cancel, so
 * the button did nothing at all and said nothing about it.
 */
function PutOnHold({ projectId }: { projectId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="btn-secondary"
      >
        Put on hold
      </button>

      <dialog
        ref={dialog}
        aria-labelledby="put-on-hold-title"
        // m-auto because Tailwind's reset zeroes the margin the browser uses
        // to centre a modal dialog.
        className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-ink-200 bg-white p-5 text-left text-ink-900 shadow-xl backdrop:bg-ink-900/40"
      >
        <form action={setProjectStatusAction}>
          <input type="hidden" name="id" value={projectId} />
          <input type="hidden" name="status" value="ON_HOLD" />
          <h2 id="put-on-hold-title" className="text-sm font-semibold">
            Put this project on hold?
          </h2>
          <p className="mt-1 text-sm text-ink-600">
            Admins will be notified, and it won&apos;t be flagged for weekly
            status updates while it&apos;s paused.
          </p>
          <label className="label mt-4" htmlFor="put-on-hold-reason">
            Why is it on hold? (optional)
          </label>
          <input
            id="put-on-hold-reason"
            name="reason"
            maxLength={500}
            autoComplete="off"
            className="input"
          />
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="btn-secondary"
            >
              Cancel
            </button>
            <SubmitButton pendingLabel="Pausing…">Put on hold</SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
