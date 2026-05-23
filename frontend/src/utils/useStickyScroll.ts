/**
 * useStickyScroll — keep a scrollable container parked at its tail across
 * data updates, but only if the user was already at the tail.
 *
 * Behaviour:
 *   - Initial mount: scroll to bottom (matches the "open with latest in view"
 *     UX users expect from an activity log or chat timeline).
 *   - User scrolls up to read history: subsequent updates leave the scroll
 *     position alone.
 *   - User scrolls back to the bottom: future updates pin to the new bottom.
 *
 * Why a tolerance: browsers can leave a fractional gap between scrollTop
 * and (scrollHeight - clientHeight) even when visually at the bottom.
 */

import { useEffect, useRef } from "react";

const BOTTOM_TOLERANCE_PX = 8;

export function useStickyScroll<T extends HTMLElement>(
  ref: React.RefObject<T | null>,
  deps: ReadonlyArray<unknown>,
): void {
  // Assume we want to start pinned to the bottom — matches "scroll to end
  // on open" behaviour. Updated on every user scroll thereafter.
  const isAtBottomRef = useRef(true);

  // Track the user's scroll position via a passive listener.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onScroll = () => {
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      isAtBottomRef.current = distanceFromBottom < BOTTOM_TOLERANCE_PX;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [ref]);

  // After each render whose deps changed, re-pin to the bottom if and only
  // if the user was at the bottom going in.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (isAtBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
