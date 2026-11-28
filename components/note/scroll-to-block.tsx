'use client';

import { useLayoutEffect } from 'react';

/** Deep link: when a block route loads, bring that block to the top of the page. */
export default function ScrollToBlock({ blockId }: { blockId: string }) {
  // Layout effect so the scroll starts before RouteReveal (also a layout effect, later in the tree) scans the page;
  // the block then reveals like the others once it lands fully in view.
  useLayoutEffect(() => {
    const element = document.getElementById(blockId);
    if (!element) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' });
  }, [blockId]);
  return null;
}
