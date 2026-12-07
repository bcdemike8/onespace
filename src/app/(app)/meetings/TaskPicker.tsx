"use client";

import {
  milestoneGroupsFor,
  milestoneKeysFor,
  milestoneValue,
  type MilestoneGroupKey,
} from "@/lib/milestone-calls";
import type { TaskOption } from "./project-options";

/**
 * The "Milestone call or task" box, on the meeting card and in My Work's
 * quick log. Milestone calls first - the Salesloft list on a Do-It-For-You
 * project, the Engage and Amplify lists on every other - then the project's
 * own open tasks, section by section.
 *
 * A milestone call is a label on the logged time, not a task: picking one
 * makes no task and completes none.
 *
 * `tasks` and `milestones` are null until a project is picked; until then
 * the box shows the Outreach lists, and picking a project resets it.
 */
export function TaskPicker({
  id,
  value,
  onChange,
  tasks,
  milestones,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  tasks: TaskOption[] | null;
  milestones: MilestoneGroupKey[] | null;
}) {
  // Consecutive runs of one heading; the server already put them in order.
  const groups: [string, TaskOption[]][] = [];
  for (const t of tasks ?? []) {
    const last = groups[groups.length - 1];
    if (last && last[0] === t.group) last[1].push(t);
    else groups.push([t.group, [t]]);
  }

  return (
    <select
      id={id}
      name="taskId"
      className="input"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">None - just the project</option>
      {milestoneGroupsFor(milestones ?? milestoneKeysFor(null)).map((g) => (
        <optgroup key={g.key} label={g.label}>
          {g.calls.map((call) => (
            <option key={call} value={milestoneValue(g, call)}>
              {call}
            </option>
          ))}
        </optgroup>
      ))}
      {tasks && groups.length === 0 ? (
        <optgroup label="Project tasks">
          <option disabled value="-">
            No open tasks on this project
          </option>
        </optgroup>
      ) : null}
      {groups.map(([group, items]) => (
        <optgroup key={group} label={group}>
          {items.map((t) => (
            <option key={t.id} value={t.id}>
              {t.subtask ? `\u00a0\u00a0\u21b3 ${t.name}` : t.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
