"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  DATE_FILTERS,
  inboxHref,
  REPLY_FILTERS,
  type DateFilter,
  type FilterGroup,
  type ReplyFilter,
} from "@/lib/inbox-filters";

interface Current {
  who?: string;
  show?: string;
  which?: string;
  reply?: string;
  when?: string;
  from?: string;
  to?: string;
}

/** The current filters as hidden fields, so a GET form keeps them. */
function Keep({ current, omit }: { current: Current; omit: (keyof Current)[] }) {
  return (
    <>
      {(Object.keys(current) as (keyof Current)[])
        .filter((key) => !omit.includes(key))
        .map((key) => {
          const value = current[key];
          if (!value) return null;
          if (key === "reply" && value === "all") return null;
          return <input key={key} type="hidden" name={key} value={value} />;
        })}
    </>
  );
}

/**
 * Which engagement, and whose turn it is.
 *
 * A GET form underneath, so it still works if the client JS hasn't loaded -
 * but picking from the dropdown navigates straight away rather than making
 * anyone hunt for an Apply button.
 */
export function ProjectFilter({
  groups,
  current,
}: {
  groups: FilterGroup[];
  current: Current;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  if (groups.length === 0) return null;

  return (
    <form action="/inbox" className="flex items-center gap-2">
      <Keep current={current} omit={["which"]} />

      <label className="sr-only" htmlFor="which">
        Project
      </label>
      <select
        id="which"
        name="which"
        defaultValue={current.which ?? ""}
        onChange={(e) => {
          const value = e.target.value;
          start(() =>
            router.push(inboxHref(current, { which: value || null })),
          );
        }}
        className={`input w-[15rem] py-1 text-sm ${pending ? "opacity-60" : ""}`}
      >
        <option value="">Every client</option>
        {groups.map((g, i) =>
          g.label ? (
            <optgroup key={g.label} label={g.label}>
              {g.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label} ({o.count})
                </option>
              ))}
            </optgroup>
          ) : (
            g.options.map((o) => (
              <option key={`${i}-${o.value}`} value={o.value}>
                {o.label} ({o.count})
              </option>
            ))
          ),
        )}
      </select>

      <button type="submit" className="sr-only">
        Show
      </button>
    </form>
  );
}

/**
 * Whose turn it is to write.
 *
 * Links rather than a second dropdown: three choices, and the counts are
 * worth seeing without opening anything.
 */
export function ReplyFilterTabs({
  current,
  counts,
}: {
  current: Current;
  counts: Record<ReplyFilter, number>;
}) {
  const active = current.reply ?? "all";

  return (
    <div className="flex flex-wrap gap-2 text-sm">
      {REPLY_FILTERS.map((f) => (
        <Link
          key={f.value}
          href={inboxHref(current, { reply: f.value })}
          className={
            active === f.value ? "btn-secondary btn-sm" : "btn-ghost btn-sm"
          }
        >
          {f.label}
          <span className="ml-1.5 text-ink-400 tnum">{counts[f.value]}</span>
        </Link>
      ))}
    </div>
  );
}

/**
 * When the thread last moved.
 *
 * Presets navigate as soon as they're picked. "Custom range…" opens two date
 * fields and waits for Apply, because a range half typed in isn't one yet.
 */
export function DateFilterControl({
  current,
  when,
  from,
  to,
}: {
  current: Current;
  when: DateFilter;
  from: string | null;
  to: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [custom, setCustom] = useState(when === "custom");

  return (
    <form action="/inbox" className="flex flex-wrap items-center gap-2">
      <Keep current={current} omit={["when", "from", "to"]} />

      <label className="sr-only" htmlFor="when">
        Last message
      </label>
      <select
        id="when"
        name="when"
        defaultValue={when}
        onChange={(e) => {
          const value = e.target.value as DateFilter;
          if (value === "custom") {
            setCustom(true);
            return;
          }
          setCustom(false);
          start(() =>
            router.push(
              inboxHref(current, {
                when: value === "any" ? null : value,
                from: null,
                to: null,
              }),
            ),
          );
        }}
        className={`input w-[11rem] py-1 text-sm ${pending ? "opacity-60" : ""}`}
      >
        {DATE_FILTERS.map((f) => (
          <option key={f.value} value={f.value}>
            {f.label}
          </option>
        ))}
      </select>

      {custom ? (
        <>
          <label className="flex items-center gap-1 text-xs text-ink-500">
            From
            <input
              type="date"
              name="from"
              defaultValue={from ?? ""}
              className="input py-1 text-sm"
            />
          </label>
          <label className="flex items-center gap-1 text-xs text-ink-500">
            To
            <input
              type="date"
              name="to"
              defaultValue={to ?? ""}
              className="input py-1 text-sm"
            />
          </label>
          <button type="submit" className="btn-secondary btn-sm">
            Apply
          </button>
        </>
      ) : (
        <button type="submit" className="sr-only">
          Show
        </button>
      )}
    </form>
  );
}
