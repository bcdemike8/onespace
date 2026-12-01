"use client";

import { useRouter } from "next/navigation";
import { ComboBox, type ComboOption } from "@/components/ComboBox";

/**
 * The customer filter on the Meetings tab. Picking one (or clearing it)
 * moves to the same view with `client` set, so a filtered list can be
 * bookmarked or sent to someone like any other.
 *
 * `baseHref` is the current view without a client, from the page's own
 * hrefFor, so the range, dates and Mine/Everyone all carry over.
 */
export function ClientFilter({
  options,
  value,
  baseHref,
}: {
  options: ComboOption[];
  value: string | null;
  baseHref: string;
}) {
  const router = useRouter();
  return (
    <ComboBox
      key={value ?? "none"}
      name="client"
      options={options}
      value={value}
      placeholder="All customers"
      className="w-64"
      onChange={(id) => {
        if (!id) return router.push(baseHref);
        const sep = baseHref.includes("?") ? "&" : "?";
        router.push(`${baseHref}${sep}client=${encodeURIComponent(id)}`);
      }}
    />
  );
}
