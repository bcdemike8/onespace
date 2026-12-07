import { milestoneKeysFor, type MilestoneGroupKey } from "@/lib/milestone-calls";

/** A project as the meeting log forms offer it. */
export interface ProjectOption {
  id: string;
  name: string;
  clientName: string | null;
  billingType: "HOURLY" | "FIXED_FEE" | "NON_BILLABLE";
  /** The milestone call lists its box offers, from its template. */
  milestones: MilestoneGroupKey[];
  /** Open tasks, grouped by section, each subtask after its parent. */
  tasks: TaskOption[];
}

export interface TaskOption {
  id: string;
  name: string;
  /** The dropdown heading it sits under: "Project tasks · Kickoff". */
  group: string;
  subtask: boolean;
}


/**
 * What the meeting card needs of each project, as a Prisma select - shared by
 * the Meetings list and a meeting's own page, so the two pickers can't drift.
 */
export const projectOptionSelect = {
  id: true,
  name: true,
  billingType: true,
  client: { select: { name: true } },
  template: { select: { name: true } },
  tasks: {
    where: { status: { not: "DONE" as const } },
    orderBy: { orderIndex: "asc" as const },
    select: {
      id: true,
      name: true,
      parentId: true,
      section: { select: { name: true, orderIndex: true } },
    },
  },
};

interface ProjectRow {
  id: string;
  name: string;
  billingType: ProjectOption["billingType"];
  client: { name: string } | null;
  template?: { name: string } | null;
  tasks: {
    id: string;
    name: string;
    parentId: string | null;
    section: { name: string; orderIndex: number } | null;
  }[];
}

/**
 * A project's open tasks as the card lists them: grouped by the project's
 * own sections in their order, each subtask straight after its parent. A
 * long project read as one flat list of every open task and subtask, which
 * is what made finding the right one slow.
 */
export function toProjectOption(p: ProjectRow): ProjectOption {
  const open = p.tasks;
  const ids = new Set(open.map((t) => t.id));
  const childrenOf = new Map<string, ProjectRow["tasks"]>();
  for (const t of open) {
    if (t.parentId && ids.has(t.parentId)) {
      childrenOf.set(t.parentId, [...(childrenOf.get(t.parentId) ?? []), t]);
    }
  }
  const tops = open.filter((t) => !t.parentId || !ids.has(t.parentId));

  // Tasks with no section first, then each section in the project's order.
  // The sort is stable, so tasks keep their own order within a section.
  // Two sections can share an orderIndex, so the name breaks the tie rather
  // than letting their tasks interleave.
  const order = (t: ProjectRow["tasks"][number]) =>
    t.section?.orderIndex ?? Number.MIN_SAFE_INTEGER;
  const sorted = [...tops].sort(
    (a, b) =>
      order(a) - order(b) || (a.section?.name ?? "").localeCompare(b.section?.name ?? ""),
  );

  const tasks: TaskOption[] = [];
  for (const t of sorted) {
    const group = t.section ? `Project tasks · ${t.section.name}` : "Project tasks";
    tasks.push({ id: t.id, name: t.name, group, subtask: false });
    for (const c of childrenOf.get(t.id) ?? []) {
      tasks.push({ id: c.id, name: c.name, group, subtask: true });
    }
  }

  return {
    id: p.id,
    name: p.name,
    clientName: p.client?.name ?? null,
    billingType: p.billingType,
    milestones: milestoneKeysFor(p.template?.name),
    tasks,
  };
}
