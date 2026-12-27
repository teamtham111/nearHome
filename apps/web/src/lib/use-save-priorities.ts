import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { getSession, saveBuyerProfile } from "@/lib/api";
import { profileBody, savedChoices } from "@/lib/profile";

/** How long to wait for another tap before saving. */
const SETTLE_MS = 600;

/** Saves priorities picked on the comparison, so that step 1 shows the same ones. */
export function useSavePriorities(sessionId: string) {
  const client = useQueryClient();
  const [picked, setPicked] = useState<string[] | null>(null);
  const waiting = useRef<string[] | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const saving = useRef<Promise<void>>(Promise.resolve());

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const next = waiting.current;
    waiting.current = null;
    // One save at a time, so that the last pick is the one that stays.
    if (next?.length) saving.current = saving.current.then(async () => {
      try {
        // Trips may have changed on the page since it was opened, so start from what is saved now.
        const { buyer_profile } = await getSession(sessionId);
        if (!buyer_profile) return;
        await saveBuyerProfile(sessionId, profileBody({ ...savedChoices(buyer_profile), priorities: next }));
        await client.invalidateQueries({ queryKey: ["comparison", sessionId], refetchType: "none" });
        await client.invalidateQueries({ queryKey: ["session", sessionId] });
      } catch {
        // The page already ranks on the new pick. Only step 1 would still show the old one.
      }
    });
    return saving.current;
  }, [client, sessionId]);

  const save = useCallback((priorities: string[]) => {
    setPicked(priorities);
    waiting.current = priorities;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SETTLE_MS);
  }, [flush]);

  // Leaving by the browser's own back button saves too.
  useEffect(() => () => void flush(), [flush]);

  return { save, flush, picked };
}
