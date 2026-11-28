'use client';

import { useLayoutEffect } from 'react';

/** Deep link: when a block route loads, bring that block to the top of the page. */
export default function ScrollToBlock({ blockId }: { blockId: string }) {
  // Layout effect so it runs before RouteReveal (also a layout effect, later in the tree) scans the page.
  useLayoutEffect(() => {
    const element = document.getElementById(blockId);
    if (!element) return;
    element.dataset.reveal = 'manual'; // RouteReveal skips it: the block lands with its labels in the final state
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' });
  }, [blockId]);
  return null;
}
