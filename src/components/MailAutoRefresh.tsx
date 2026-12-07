"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { refreshMyMailAction } from "@/app/actions/mail";

/**
 * Reads the signed-in person's mailbox when they open a page that shows it,
 * if it's gone stale, then reloads the page's data so new mail appears
 * without anybody pressing "Sync my mail".
 *
 * The page renders straight away with what it already has; this runs after.
 * `stale` comes from the server so a fresh mailbox costs no request at all.
 * The server checks again anyway and takes a claim, so two tabs, or a quick
 * Inbox → My work → Inbox, read the mailbox once.
 */
export function MailAutoRefresh({ stale, quiet = false }: { stale: boolean; quiet?: boolean }) {
  const router = useRouter();
  const started = useRef(false);
  const mounted = useRef(true);
  const [reading, setReading] = useState(false);

  // Tracked apart from the read itself: React's development double-run
  // unmounts and remounts once, and a flag local to the effect would stay
  // "unmounted" for the read the first run started.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    // Once per page view.
    if (!stale || started.current) return;
    started.current = true;
    setReading(true);

    refreshMyMailAction()
      .then(({ changed }) => {
        if (mounted.current && changed) router.refresh();
      })
      .catch(() => {
        // Nothing to say: the scheduled job and the Sync button report
        // failures. This only ever makes the page fresher.
      })
      .finally(() => {
        if (mounted.current) setReading(false);
      });
  }, [stale, router]);

  if (quiet || !reading) return null;
  return (
    <span className="text-xs text-ink-600" role="status">
      Checking for new mail…
    </span>
  );
}
