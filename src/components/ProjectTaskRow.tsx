import type { TaskStatus } from "@prisma/client";
import { startTimerAction } from "@/app/actions/time";
import {
  deleteTaskAction,
  moveTaskAction,
  setTaskAssigneeAction,
  setTaskStatusAction,
} from "@/app/actions/tasks";
import { TaskDoneCheckbox } from "@/components/TaskDoneCheckbox";
import { AddSubtaskButton } from "@/components/AddSubtaskButton";
import { AutoSubmitSelect } from "@/components/AutoSubmitSelect";
import { EditTaskButton } from "@/components/EditTaskButton";
import { MoveToSectionButton } from "@/components/MoveToSectionButton";
import { TaskDueDateInline } from "@/components/TaskDueDateInline";
import { formatHours } from "@/lib/format";
import { dueDateLabel, toISODate, today } from "@/lib/dates";

export interface ProjectTaskData {
  id: string;
  name: string;
  description: string | null;
  status: TaskStatus;
  dueDate: Date | null;
  estimatedHours: number | null;
  assigneeId: string | null;
  /** null when it's in the unsectioned "Tasks" list. */
  sectionId: string | null;
  loggedMinutes: number;
  /** 0 for a top-level task, 1 for a subtask. */
  depth: number;
  /** Open subtasks beneath this one, for the parent's summary line. */
  openSubtasks: number;
}

const STATUS_OPTIONS = [
  { value: "TODO", label: "To do" },
  { value: "IN_PROGRESS", label: "In progress" },
  { value: "BLOCKED", label: "Blocked" },
  { value: "DONE", label: "Done" },
];

/** One task inside a project, with everything editable in place. */
export function ProjectTaskRow({
  task,
  people,
  canDelete,
  projectId,
  sections,
}: {
  task: ProjectTaskData;
  people: { id: string; name: string }[];
  canDelete: boolean;
  projectId: string;
  /** The project's sections, for moving a task between them. */
  sections: { id: string; name: string }[];
}) {
  const done = task.status === "DONE";
  const overdue = !done && task.dueDate && task.dueDate < today();
  const over =
    task.estimatedHours != null &&
    task.estimatedHours > 0 &&
    task.loggedMinutes / 60 > task.estimatedHours;

  return (
    <li
      className={`group flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 pr-4 hover:bg-ink-50/60 ${
        task.depth > 0 ? "border-l-2 border-ink-200 bg-ink-50/40 pl-9" : "pl-4"
      }`}
    >
      <TaskDoneCheckbox
        taskId={task.id}
        taskName={task.name}
        done={done}
        openSubtasks={task.openSubtasks}
      />

      <div className="min-w-[12rem] flex-1">
        <div
          className={`text-sm font-medium ${
            done ? "text-ink-400 line-through" : "text-ink-900"
          }`}
        >
          {task.name}
        </div>
        {task.description ? (
          <p className="mt-0.5 line-clamp-2 text-xs text-ink-500">
            {task.description}
          </p>
        ) : null}
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ink-500">
          <TaskDueDateInline
            taskId={task.id}
            taskName={task.name}
            dueDate={task.dueDate ? toISODate(task.dueDate) : ""}
            label={task.dueDate ? dueDateLabel(task.dueDate) : ""}
            overdue={Boolean(overdue)}
          />
          <span className={`tnum ${over ? "font-medium text-warn-700" : ""}`}>
            {formatHours(task.loggedMinutes)}h
            {task.estimatedHours ? ` / ${task.estimatedHours}h` : " logged"}
          </span>
          {task.openSubtasks > 0 ? (
            <span>
              · {task.openSubtasks} subtask{task.openSubtasks === 1 ? "" : "s"} open
            </span>
          ) : null}
        </div>
      </div>

      <form action={setTaskAssigneeAction} className="shrink-0">
        <input type="hidden" name="id" value={task.id} />
        <AutoSubmitSelect
          name="assigneeId"
          ariaLabel={`Assignee for ${task.name}`}
          defaultValue={task.assigneeId ?? ""}
          className="input w-36 py-1 text-xs"
          options={[
            { value: "", label: "Unassigned" },
            ...people.map((p) => ({ value: p.id, label: p.name })),
          ]}
        />
      </form>

      <form action={setTaskStatusAction} className="shrink-0">
        <input type="hidden" name="id" value={task.id} />
        <AutoSubmitSelect
          name="status"
          ariaLabel={`Status for ${task.name}`}
          defaultValue={task.status}
          className="input w-32 py-1 text-xs"
          options={STATUS_OPTIONS}
        />
      </form>

      <div className="flex shrink-0 items-center gap-1">
        {!done ? (
          <form action={startTimerAction}>
            <input type="hidden" name="taskId" value={task.id} />
            <button type="submit" className="btn-secondary btn-sm" title="Start timer">
              ▶
            </button>
          </form>
        ) : null}

        {task.depth === 0 && sections.length > 0 ? (
          <MoveToSectionButton
            taskId={task.id}
            taskName={task.name}
            sectionId={task.sectionId ?? ""}
            sections={sections}
          />
        ) : null}

        <EditTaskButton
          task={{
            id: task.id,
            name: task.name,
            description: task.description,
            dueDate: task.dueDate ? toISODate(task.dueDate) : "",
            estimatedHours: task.estimatedHours,
            loggedMinutes: task.loggedMinutes,
            sectionId: task.sectionId ?? "",
          }}
          canDelete={canDelete}
          sections={task.depth === 0 ? sections : undefined}
        />

        {task.depth === 0 ? (
          <AddSubtaskButton parentId={task.id} projectId={projectId} parentName={task.name} />
        ) : null}

        <form action={moveTaskAction}>
          <input type="hidden" name="id" value={task.id} />
          <input type="hidden" name="direction" value="up" />
          <button
            type="submit"
            className="btn-ghost btn-sm opacity-0 transition-opacity group-hover:opacity-100"
            aria-label="Move up"
          >
            ↑
          </button>
        </form>
        <form action={moveTaskAction}>
          <input type="hidden" name="id" value={task.id} />
          <input type="hidden" name="direction" value="down" />
          <button
            type="submit"
            className="btn-ghost btn-sm opacity-0 transition-opacity group-hover:opacity-100"
            aria-label="Move down"
          >
            ↓
          </button>
        </form>

        {canDelete ? (
          <form action={deleteTaskAction}>
            <input type="hidden" name="id" value={task.id} />
            <button
              type="submit"
              className="btn-ghost btn-sm text-ink-400 opacity-0 transition-opacity hover:text-bad-700 group-hover:opacity-100"
              aria-label={`Delete ${task.name}`}
            >
              ×
            </button>
          </form>
        ) : null}
      </div>
    </li>
  );
}
