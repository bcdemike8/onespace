"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import {
  acceptMeetingAction,
  dismissMeetingAction,
  dismissMeetingsAction,
} from "@/app/actions/google";
import { ComboBox } from "@/components/ComboBox";
import { SubmitButton } from "@/components/SubmitButton";
import { ErrorNote } from "@/components/ui";
import { CappedList } from "@/components/CappedList";
import { AlreadyLoggedButton } from "./meetings/MeetingButtons";
import { TaskPicker } from "./meetings/TaskPicker";
import type { ProjectOption } from "./meetings/project-options";

type State = { error?: string; ok?: boolean; message?: string };

export interface MeetingToLog {
  id: string;
  title: string;
  /** "Nov 20 · 2:00 PM", already in the org's zone. */
  whenLabel: string;
  minutes: number;
  /** The same minutes as the duration box shows them: "1.5". */
  durationValue: string;
  /** The project and task the matcher suggested, if it found them. */
  projectId: string | null;
  taskId: string | null;
  /** No client in the invite: the Billable box starts unticked. */
  noClient: boolean;
  /** The project the matcher suggested, if it found one. */
  projectName: string | null;
}

/** Rows in view before the list scrolls. A nudge, not the Meetings tab. */
const VISIBLE = 5;

/**
 * "Meetings to log" on My Work: the recent client calls still waiting, each
 * one clearable in place.
 *
 * It used to be a single line - "112 meetings still to log" - whose only
 * action was a link away. Most of what needs doing to a call that won't be
 * billed is one click, so that click lives here, and so does logging one:
 * Log opens a small form in the row - project, milestone call or task, time,
 * billable - the same choices as the Meetings tab. Clear is "Not billable
 * work" by a shorter name: the call is set aside, not deleted.
 *
 * The window rolls: whatever is older than a fortnight drops off here on its
 * own, and waits on the Meetings tab under Last 30 days or All.
 */
export function MeetingsToLog({
  meetings,
  projects,
}: {
  meetings: MeetingToLog[];
  projects: ProjectOption[];
}) {
  const [clearState, clearAction] = useActionState(dismissMeetingsAction, {} as State);

  if (meetings.length === 0) return null;

  return (
    <section className="mb-6">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-600">
          Meetings to log
        </h2>
        <div className="flex items-center gap-3">
          <span className="text-xs text-ink-500">
            <span className="tnum">{meetings.length}</span> · client calls, last two weeks
          </span>
          <form
            action={clearAction}
            onSubmit={(e) => {
              const n = meetings.length;
              if (
                !window.confirm(
                  `Clear all ${n} meeting${n === 1 ? "" : "s"} as not billable? You can bring any of them back from the Meetings tab.`,
                )
              ) {
                e.preventDefault();
              }
            }}
          >
            {meetings.map((m) => (
              <input key={m.id} type="hidden" name="id" value={m.id} />
            ))}
            <SubmitButton pendingLabel="Clearing…" className="btn-ghost btn-sm">
              Clear all
            </SubmitButton>
          </form>
        </div>
      </div>
      <ErrorNote message={clearState?.error} />

      <div className="card overflow-hidden">
        <CappedList visible={VISIBLE} className="divide-y divide-ink-100">
          {meetings.map((m) => (
            <Row key={m.id} meeting={m} projects={projects} />
          ))}
        </CappedList>
      </div>

      <div className="mt-2 flex items-center gap-4 text-xs">
        <Link href="/meetings" className="text-ink-500 hover:text-brand-700 hover:underline">
          All meetings, including internal and older ones →
        </Link>
      </div>
    </section>
  );
}

function Row({ meeting, projects }: { meeting: MeetingToLog; projects: ProjectOption[] }) {
  // Hidden straight away rather than waiting for the page to come back, so a
  // run of set-asides doesn't have rows jumping under the cursor.
  const [gone, setGone] = useState(false);
  const [logging, setLogging] = useState(false);
  if (gone) return null;

  return (
    <li className="px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Link
          href={`/meetings/${meeting.id}`}
          className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5 hover:text-brand-700"
        >
          <span className="text-sm font-medium text-ink-900">{meeting.title}</span>
          <span className="text-xs text-ink-500">
            {meeting.whenLabel} · {formatMinutes(meeting.minutes)}
            {meeting.projectName ? ` · ${meeting.projectName}` : ""}
          </span>
        </Link>

        <button
          type="button"
          onClick={() => setLogging((v) => !v)}
          className={logging ? "btn-ghost btn-sm" : "btn-secondary btn-sm"}
          aria-expanded={logging}
        >
          {logging ? "Cancel" : "Log"}
        </button>

        <AlreadyLoggedButton id={meeting.id} onDone={() => setGone(true)} />

        <form
          action={async (formData) => {
            await dismissMeetingAction(formData);
            setGone(true);
          }}
        >
          <input type="hidden" name="id" value={meeting.id} />
          <SubmitButton
            pendingLabel="…"
            className="btn-ghost btn-sm"
            title="Not billable - set it aside. You can bring it back from the Meetings tab."
          >
            Clear
          </SubmitButton>
        </form>
      </div>
      {logging ? (
        <QuickLog meeting={meeting} projects={projects} onDone={() => setGone(true)} />
      ) : null}
    </li>
  );
}

/**
 * Log a meeting from My Work without leaving it: the meeting card's choices
 * in one line. The project starts on the matcher's suggestion; the box under
 * it is the Meetings tab's own, milestone calls first.
 */
function QuickLog({
  meeting,
  projects,
  onDone,
}: {
  meeting: MeetingToLog;
  projects: ProjectOption[];
  onDone: () => void;
}) {
  const [projectId, setProjectId] = useState(meeting.projectId ?? "");
  const [taskId, setTaskId] = useState(meeting.taskId ?? "");
  const [state, action] = useActionState(
    async (prev: State, formData: FormData) => {
      const result = await acceptMeetingAction(prev, formData);
      if (result.ok) onDone();
      return result;
    },
    {} as State,
  );
  const project = projects.find((p) => p.id === projectId);

  return (
    <form action={action} className="mt-2 rounded-lg bg-ink-50 p-3">
      <input type="hidden" name="id" value={meeting.id} />
      {/* Stacked rather than side by side: My Work's column is narrow, and
          three across squeezed the task box to a single letter. */}
      <div className="grid gap-3">
        <ComboBox
          name="projectId"
          label="Project"
          required
          value={projectId || null}
          placeholder="Type a client or project…"
          onChange={(id) => {
            setProjectId(id);
            setTaskId(id === meeting.projectId ? (meeting.taskId ?? "") : "");
          }}
          options={projects.map((p) => ({
            value: p.id,
            label: p.clientName ? `${p.clientName} — ${p.name}` : p.name,
          }))}
        />
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <div className="min-w-0">
            <label className="label" htmlFor={`qt-${meeting.id}`}>
              Milestone call or task{" "}
              <span className="font-normal text-ink-400">optional</span>
            </label>
            <TaskPicker
              id={`qt-${meeting.id}`}
              value={taskId}
              onChange={setTaskId}
              tasks={project?.tasks ?? null}
              milestones={project?.milestones ?? null}
            />
          </div>
          <div>
            <label className="label" htmlFor={`qd-${meeting.id}`}>
              Time
            </label>
            <input
              id={`qd-${meeting.id}`}
              name="duration"
              className="input w-24 tnum"
              defaultValue={meeting.durationValue}
              required
            />
          </div>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <SubmitButton pendingLabel="Logging…" className="btn-primary btn-sm">
          Log this time
        </SubmitButton>
        {project?.billingType === "NON_BILLABLE" ? (
          <span className="text-xs text-ink-400">Non-billable project</span>
        ) : (
          <label className="inline-flex items-center gap-1.5 text-xs text-ink-600">
            <input
              type="checkbox"
              name="billable"
              defaultChecked={!meeting.noClient}
              className="rounded"
            />
            Billable
          </label>
        )}
        <Link href={`/meetings/${meeting.id}`} className="text-xs text-ink-500 hover:underline">
          Open the meeting
        </Link>
      </div>
      <ErrorNote message={state?.error} />
    </form>
  );
}

function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}
