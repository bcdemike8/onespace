"use client";

import { useEffect, useState, type ReactNode } from "react";

const EVENT = "onespace:sections-collapse";

function storageKey(projectId: string, sectionKey: string) {
  return `onespace:section-collapsed:${projectId}:${sectionKey}`;
}

/**
 * A project section card whose task list can be folded away, so a long
 * project doesn't mean scrolling past every section. The header (name,
 * count, remove) always shows; the tasks and "Add task" row hide.
 *
 * Each section remembers its own state in this browser. Until you choose,
 * a section with every task done starts folded.
 */
export function CollapsibleSection({
  projectId,
  sectionKey,
  defaultCollapsed,
  title,
  actions,
  children,
}: {
  projectId: string;
  sectionKey: string;
  defaultCollapsed: boolean;
  title: ReactNode;
  actions: ReactNode;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const key = storageKey(projectId, sectionKey);

  useEffect(() => {
    const saved = window.localStorage.getItem(key);
    if (saved !== null) setCollapsed(saved === "1");

    const onAll = (e: Event) => {
      const detail = (e as CustomEvent<{ projectId: string; collapsed: boolean }>).detail;
      if (detail.projectId !== projectId) return;
      setCollapsed(detail.collapsed);
      window.localStorage.setItem(key, detail.collapsed ? "1" : "0");
    };
    window.addEventListener(EVENT, onAll);
    return () => window.removeEventListener(EVENT, onAll);
  }, [key, projectId]);

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    window.localStorage.setItem(key, next ? "1" : "0");
  };

  return (
    <section className="card overflow-hidden">
      <div
        className={`flex items-center justify-between gap-2 bg-ink-50 px-4 py-2 ${
          collapsed ? "" : "border-b border-ink-200"
        }`}
      >
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand section" : "Collapse section"}
          className="-ml-1 shrink-0 rounded p-0.5 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
        >
          <svg
            viewBox="0 0 16 16"
            className={`h-3.5 w-3.5 transition-transform ${collapsed ? "-rotate-90" : ""}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M4 6l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {title}
        {actions}
      </div>
      <div hidden={collapsed}>{children}</div>
    </section>
  );
}

/** "Collapse all / Expand all" for every section of one project. */
export function SectionCollapseControls({ projectId }: { projectId: string }) {
  const send = (collapsed: boolean) =>
    window.dispatchEvent(new CustomEvent(EVENT, { detail: { projectId, collapsed } }));

  return (
    <div className="flex justify-end gap-3 text-xs">
      <button
        type="button"
        onClick={() => send(true)}
        className="text-ink-500 hover:text-ink-900"
      >
        Collapse all
      </button>
      <button
        type="button"
        onClick={() => send(false)}
        className="text-ink-500 hover:text-ink-900"
      >
        Expand all
      </button>
    </div>
  );
}
