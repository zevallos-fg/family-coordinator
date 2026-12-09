"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { defaultKidId, type BabyEvent } from "@/lib/baby/events";
import { EMPTY_SNAPSHOT, getSnapshot, refresh as refreshLane, subscribe, type Kid } from "@/lib/baby/laneStore";

export type { Kid };

export interface BabyLane {
  loading: boolean;
  failed: boolean;
  kids: Kid[];
  kidId: string | null;
  chooseKid: (id: string) => void;
  /** The last 24 hours, plus anything still running from before that. */
  events: BabyEvent[];
  refresh: () => Promise<void>;
}

function kidStorageKey(familyId: string) {
  return `baby.kid.${familyId}`;
}

function readStoredKid(familyId: string): string | null {
  try {
    return window.localStorage.getItem(kidStorageKey(familyId));
  } catch {
    // Private mode, or storage disabled. The youngest-kid default covers it.
    return null;
  }
}

/**
 * The reads every baby page needs.
 *
 * "What is running" has exactly one correct answer and it lives in the
 * database: `ended_at IS NULL`. Every page reads the same shared copy of it
 * (lib/baby/laneStore.ts), which shows the last-known state at once, from
 * memory or the copy saved on the phone, and re-reads the database behind it.
 * A timer started on /baby/feed is still visibly running from /baby after the
 * app has been closed and reopened, because the re-read always wins.
 */
export function useBabyLane(familyId: string): BabyLane {
  const snap = useSyncExternalStore(
    useCallback((fn: () => void) => subscribe(familyId, fn), [familyId]),
    () => getSnapshot(familyId),
    () => EMPTY_SNAPSHOT
  );
  const [chosenKidId, setChosenKidId] = useState<string | null>(null);
  // Undefined until read: until then the lane reports loading, so a tap can't
  // land on the default child for one frame before the remembered one arrives.
  const [storedKid, setStoredKid] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    // Re-read on every visit to a baby screen and when the app comes back to
    // the front: what is on screen is instant, what follows is correct.
    void refreshLane(familyId);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshLane(familyId);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [familyId]);

  useEffect(() => {
    // An async body, so nothing here sets state synchronously inside the effect.
    void (async () => setStoredKid(readStoredKid(familyId)))();
  }, [familyId]);

  const kids = snap.kids;
  const preferredKidId = storedKid && kids.some((k) => k.id === storedKid) ? storedKid : defaultKidId(kids);
  const kidId = chosenKidId && kids.some((k) => k.id === chosenKidId) ? chosenKidId : preferredKidId;

  const chooseKid = useCallback(
    (id: string) => {
      setChosenKidId(id);
      try {
        window.localStorage.setItem(kidStorageKey(familyId), id);
      } catch {
        // Not worth telling anyone about: the choice just won't be remembered.
      }
    },
    [familyId]
  );

  const refresh = useCallback(() => refreshLane(familyId), [familyId]);

  return { loading: !snap.loaded || storedKid === undefined, failed: snap.failed, kids, kidId, chooseKid, events: snap.events, refresh };
}

/** The most recent event of a type, running or finished. */
export function lastEventOf(
  events: BabyEvent[],
  type: string,
  kidId: string | null
): BabyEvent | null {
  return (
    events.find(
      (e) =>
        e.event_type === type &&
        // Contractions carry no kid_id by design, so they are never filtered out.
        (type === "contraction" || kidId === null || e.kid_id === kidId)
    ) ?? null
  );
}
