"use client";

import { useActionState, useCallback, useEffect, useState } from "react";
import type { ProjectHealth } from "@prisma/client";
import {
  addStatusUpdateAction,
  deleteStatusUpdateAction,
  editStatusUpdateAction,
} from "@/app/actions/status";
import { SubmitButton } from "@/components/SubmitButton";
import { ErrorNote } from "@/components/ui";
import { HealthChip, HEALTH_LABEL } from "@/components/HealthChip";
import { StatusDetailFields, type StatusDetail } from "@/components/StatusDetailFields";

export interface StatusUpdateView {
  id: string;
  health: ProjectHealth;
  note: string | null;
  /** ISO day, for the edit form's date field. */
  date: string;
  dateLabel: string;
  authorName: string;
  detail: StatusDetail;
  /** Its author, or an admin. Covers deleting too. */
  canEdit: boolean;
}

const OPTIONS: { value: ProjectHealth; hint: string }[] = [
  { value: "ON_TRACK", hint: "Going to plan" },
  { value: "AT_RISK", hint: "Something could derail it" },
  { value: "OFF_TRACK", hint: "Already slipped" },
];

const TONE: Record<ProjectHealth, string> = {
  ON_TRACK: "border-good-500 bg-good-50 text-good-700",
  AT_RISK: "border-warn-500 bg-warn-50 text-warn-700",
  OFF_TRACK: "border-bad-500 bg-bad-50 text-bad-700",
};

export function StatusUpdates({
  projectId,
  today,
  current,
  history,
}: {
  projectId: string;
  today: string;
  current: StatusUpdateView | null;
  history: StatusUpdateView[];
}) {
  // One form at a time: "new", the id of the update being edited, or neither.
  const [form, setForm] = useState<string | null>(null);
  const close = useCallback(() => setForm(null), []);
  const editingCurrent = current !== null && form === current.id;
  const open = form === "new" || editingCurrent;

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-200 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-ink-900">Status</h2>
          <HealthChip health={current?.health ?? null} />
          {current ? (
            <span className="text-xs text-ink-500">
              {current.dateLabel} · {current.authorName}
            </span>
          ) : (
            <span className="text-xs text-ink-500">
              Nobody has said how this is going yet.
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {current?.canEdit && !open ? (
            <button
              type="button"
              className="btn-secondary btn-sm"
              aria-label="Edit the latest update"
              onClick={() => setForm(current.id)}
            >
              Edit
            </button>
          ) : null}
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => setForm(open ? null : "new")}
          >
            {open ? "Cancel" : "Post an update"}
          </button>
        </div>
      </div>

      {current?.note && !open ? (
        <p className="whitespace-pre-line border-b border-ink-100 px-4 py-3 text-sm text-ink-700">
          {current.note}
        </p>
      ) : null}

      {open ? (
        <div className="border-b border-ink-100">
          <UpdateForm
            key={editingCurrent ? current.id : "new"}
            projectId={projectId}
            today={today}
            startHealth={current?.health ?? "ON_TRACK"}
            update={editingCurrent ? current : undefined}
            onDone={close}
          />
        </div>
      ) : null}

      {history.length > 0 ? (
        <div>
          <h3 className="border-b border-ink-100 bg-ink-50 px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-ink-600">
            History
          </h3>
          <ul className="divide-y divide-ink-100">
            {history.map((u) =>
              form === u.id ? (
                <li key={u.id}>
                  <UpdateForm
                    projectId={projectId}
                    today={today}
                    startHealth={u.health}
                    update={u}
                    onDone={close}
                    onCancel={close}
                  />
                </li>
              ) : (
                <li key={u.id} className="group flex gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <HealthChip health={u.health} size="sm" />
                      <span className="text-xs text-ink-500">
                        {u.dateLabel} · {u.authorName}
                      </span>
                    </div>
                    {u.note ? (
                      <p className="mt-1 whitespace-pre-line text-sm text-ink-700">
                        {u.note}
                      </p>
                    ) : null}
                  </div>
                  {u.canEdit ? (
                    <button
                      type="button"
                      aria-label={`Edit the ${u.dateLabel} update`}
                      onClick={() => setForm(u.id)}
                      className="self-start text-xs text-ink-500 hover:text-ink-900 hover:underline"
                    >
                      Edit
                    </button>
                  ) : null}
                  {u.canEdit ? (
                    <form action={deleteStatusUpdateAction}>
                      <input type="hidden" name="id" value={u.id} />
                      <button
                        type="submit"
                        aria-label="Delete this update"
                        className="px-1 text-ink-400 opacity-0 transition-opacity hover:text-bad-700 group-hover:opacity-100"
                      >
                        ×
                      </button>
                    </form>
                  ) : null}
                </li>
              ),
            )}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/** Posts a new update, or edits `update` when there is one. */
function UpdateForm({
  projectId,
  today,
  startHealth,
  update,
  onDone,
  onCancel,
}: {
  projectId: string;
  today: string;
  startHealth: ProjectHealth;
  update?: StatusUpdateView;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const [state, action] = useActionState(
    update ? editStatusUpdateAction : addStatusUpdateAction,
    {},
  );
  const [health, setHealth] = useState<ProjectHealth>(startHealth);
  const idPrefix = update ? `su-${update.id}` : "su";

  useEffect(() => {
    if (state.ok) onDone();
  }, [state, onDone]);

  return (
    <form action={action} className="space-y-3 p-4">
      {update ? (
        <input type="hidden" name="id" value={update.id} />
      ) : (
        <input type="hidden" name="projectId" value={projectId} />
      )}
      <input type="hidden" name="health" value={health} />

      <div className="flex flex-wrap gap-2">
        {OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => setHealth(o.value)}
            aria-pressed={health === o.value}
            className={`rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
              health === o.value
                ? TONE[o.value]
                : "border-ink-200 bg-white text-ink-600 hover:border-ink-300"
            }`}
          >
            <span className="block font-medium">{HEALTH_LABEL[o.value]}</span>
            <span className="block text-xs opacity-80">{o.hint}</span>
          </button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <div>
          <label className="label" htmlFor={`${idPrefix}-date`}>
            As of
          </label>
          <input
            id={`${idPrefix}-date`}
            name="date"
            type="date"
            required
            defaultValue={update?.date ?? today}
            className="input"
          />
        </div>
        <div>
          <label className="label" htmlFor={`${idPrefix}-note`}>
            What&apos;s happening
            {health === "ON_TRACK" ? (
              <span className="font-normal text-ink-400"> (optional)</span>
            ) : null}
          </label>
          <textarea
            id={`${idPrefix}-note`}
            name="note"
            rows={3}
            maxLength={4000}
            required={health !== "ON_TRACK"}
            defaultValue={update?.note ?? ""}
            className="input"
            placeholder={
              health === "ON_TRACK"
                ? "Anything worth noting for whoever reads this next."
                : "What's the problem, and what happens next?"
            }
          />
        </div>
      </div>

      <StatusDetailFields idPrefix={idPrefix} values={update?.detail} />

      <ErrorNote message={state.error} />

      <div className="flex items-center gap-2">
        {update ? (
          <SubmitButton pendingLabel="Saving…">Save changes</SubmitButton>
        ) : (
          <SubmitButton pendingLabel="Posting…">Post update</SubmitButton>
        )}
        {onCancel ? (
          <button type="button" className="btn-secondary" onClick={onCancel}>
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}
