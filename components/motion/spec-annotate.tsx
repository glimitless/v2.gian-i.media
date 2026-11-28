'use client';

/*
  "Spec annotate" reveal (.design-direction/components/MotionPageLoad). Only clip-path (labels, accent
   wipes) and the nav underline's transform are animated, never with a forwards fill, so every element
   ends on its own CSS and the page is static without JS.
  
   Markup contract (server components only add attributes):
   [data-reveal]           a group; scopes its own labels, each of which reveals when it is fully in view
   [data-reveal="manual"]  a group RouteReveal leaves static, with any groups inside it (ScrollToBlock marks the deep-linked note block)
   [data-annotate]         a label that types in, one step per character
   [data-accent="secondary" | "primary"]  an accentInk element that wipes in over an interim copy of that colour
   [data-collapsed]        a closed Disclosure panel; groups inside it are left static
*/

import { useLayoutEffect, type RefObject } from 'react';
import { usePathname } from 'next/navigation';

const HIDDEN = 'inset(0 100% 0 0)';
const OPEN = 'inset(0 0 0 0)';
// Pre-reveal hold: paints nothing (the even-odd hole is the whole box) but keeps the full box as the clip's
// bounding box. IntersectionObserver clips a target by its own clip-path's bounding box, so an inset(0 100% 0 0)
// hold would report a ratio of 0 forever.
const HOLD = 'polygon(evenodd, 0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%, 0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%)';
const LABEL_CAP = 150; // every label has started by 150ms
const ACCENT_START = 480; // accent marks arrive last
const UNDERLINE_START = 540; // the active nav underline is the final mark

// Interim colour of an accent element before its accentInk wipe.
const INTERIM = {
  secondary: 'text-lmSecondary dark:text-dmSecondary',
  primary: 'text-lmPrimary dark:text-dmPrimary',
} as const;

export const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function tokens() {
  const css = getComputedStyle(document.documentElement);
  // Computed values may come back as "280ms" or "0.28s".
  const ms = (name: string) => {
    const v = css.getPropertyValue(name).trim();
    return parseFloat(v) * (v.endsWith('ms') ? 1 : 1000);
  };
  return { settle: ms('--duration-settle'), stagger: ms('--duration-stagger'), snap: css.getPropertyValue('--ease-snap').trim() };
}

const clip = (el: Element, delay: number, easing: string) =>
  el.animate([{ clipPath: HIDDEN }, { clipPath: OPEN }], { duration: tokens().settle, delay, easing, fill: 'backwards' });

/**
 * Typing: one step per character across the text's own bounds, not the label's box (a stretched grid or flex
 * item can be far wider than its text). The even-odd polygon hides only the slice of text not yet typed, so
 * borders and padding on the label (the sidebar rules) stay put.
 */
const typeIn = (el: Element, delay: number) => {
  const box = el.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(el);
  const text = range.getBoundingClientRect();
  const [w, h] = [box.width, box.height];
  const [left, right, top, bottom] = [text.left - box.left, text.right - box.left, text.top - box.top, text.bottom - box.top];
  const hole = (x: number) =>
    `polygon(evenodd, 0px 0px, ${w}px 0px, ${w}px ${h}px, 0px ${h}px, 0px 0px, ${x}px ${top}px, ${right}px ${top}px, ${right}px ${bottom}px, ${x}px ${bottom}px, ${x}px ${top}px)`;
  return el.animate([{ clipPath: hole(left) }, { clipPath: hole(right) }], {
    duration: tokens().settle,
    delay,
    easing: `steps(${Math.max(1, [...(el.textContent ?? '')].length)})`,
    fill: 'backwards',
  });
};

/** The active nav item's 2px underline (its ::after) draws in last. */
function drawUnderline(link: HTMLElement) {
  const { settle, snap } = tokens();
  return link.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], {
    duration: settle,
    delay: UNDERLINE_START,
    easing: snap,
    fill: 'backwards',
    pseudoElement: '::after',
  });
}

// aria-hidden copy of `el` in its interim colour, painted under `el` at the same spot. Returns an undo.
function addInterimCopy(el: HTMLElement, colour: keyof typeof INTERIM) {
  const parent = el.parentElement!;
  const setParent = getComputedStyle(parent).position === 'static';
  if (setParent) parent.style.position = 'relative';
  const er = el.getBoundingClientRect();
  const pr = parent.getBoundingClientRect();
  const copy = el.cloneNode(true) as HTMLElement;
  ['id', 'data-annotate', 'data-accent'].forEach((a) => copy.removeAttribute(a));
  copy.setAttribute('aria-hidden', 'true');
  copy.className = `${[...copy.classList].filter((c) => !/^(dark:)?text-(lm|dm)/.test(c)).join(' ')} ${INTERIM[colour]}`;
  Object.assign(copy.style, {
    position: 'absolute',
    gridArea: 'auto',
    left: `${er.left - pr.left - parent.clientLeft}px`,
    top: `${er.top - pr.top - parent.clientTop}px`,
    width: `${er.width}px`,
    margin: '0',
    pointerEvents: 'none',
  });
  // An inline span's rect is its content area, so match line-height to keep the baseline. A block label keeps
  // its own wrapping at er.width, so a two-line heading's copy breaks where the real one does.
  if (getComputedStyle(el).display === 'inline') {
    copy.style.lineHeight = copy.style.height = `${er.height}px`;
    copy.style.whiteSpace = 'nowrap';
  }
  el.style.position = 'relative'; // positioned + later in DOM order = paints over the copy
  parent.insertBefore(copy, el);
  return {
    copy,
    undo: () => {
      copy.remove();
      el.style.position = '';
      if (setParent) parent.style.position = '';
      [el, parent].forEach((n) => n.getAttribute('style') === '' && n.removeAttribute('style'));
    },
  };
}

/**
 * Hides the group's own visible [data-annotate] labels and [data-accent] marks now (each paused on its hidden
 * frame), then reveals each one the first time it is fully in view, so a label below the fold waits for the
 * reader. Labels entering in the same observer callback type in at 30 + n × stagger (capped at 150ms), in DOM
 * order; accents wipe from 480ms after they enter, stagger apart. Text bounds and interim copies are measured
 * on entry, not here, because a label can move (fonts, images) before it's scrolled to.
 * Returns a cleanup that undoes everything.
 */
function observeReveal(group: HTMLElement) {
  const own = (el: Element) => el.closest('[data-reveal]') === group && el.getClientRects().length > 0;
  const targets = [...group.querySelectorAll<HTMLElement>('[data-annotate], [data-accent]')].filter(own);
  if (!targets.length) return () => {};

  const holds = new Map(targets.map((el) => [el, el.animate([{ clipPath: HOLD }, { clipPath: HOLD }], { duration: tokens().settle, fill: 'backwards' })]));
  holds.forEach((hold) => hold.pause());
  const anims: Animation[] = [];
  const undos: (() => void)[] = [];

  const reveal = (entered: HTMLElement[]) => {
    const { stagger, snap } = tokens();
    const labels = entered.filter((el) => el.hasAttribute('data-annotate'));
    const slot = (el: HTMLElement) => Math.min(stagger * (labels.indexOf(el) + 1), LABEL_CAP);
    entered.forEach((el) => holds.get(el)!.cancel()); // swapped in the same task, so nothing paints unclipped
    labels.filter((el) => !el.hasAttribute('data-accent')).forEach((el) => anims.push(typeIn(el, slot(el))));
    entered
      .filter((el) => el.hasAttribute('data-accent'))
      .forEach((el, k) => {
        const delay = ACCENT_START + k * stagger;
        const wipe = clip(el, delay, snap);
        const { copy, undo } = addInterimCopy(el, el.dataset.accent === 'primary' ? 'primary' : 'secondary');
        undos.push(undo);
        if (el.hasAttribute('data-annotate')) anims.push(typeIn(copy, slot(el)));
        // The copy retreats behind the wipe edge, so no interim colour sits under the accentInk glyphs.
        // No fill: a backwards one would override typeIn's clip during the delay.
        const retreat = copy.animate([{ clipPath: OPEN }, { clipPath: 'inset(0 0 0 100%)' }], { duration: tokens().settle, delay, easing: snap });
        anims.push(wipe, retreat);
        wipe.finished.then(undo, () => {}); // cancel() rejects; the cleanup undoes then
      });
  };

  const io = new IntersectionObserver(
    (entries) => {
      // The first callback reports every target, partly visible ones included, so check the ratio.
      const entered = new Set(entries.filter((e) => e.isIntersecting && e.intersectionRatio >= 1).map((e) => e.target));
      if (!entered.size) return;
      entered.forEach((el) => io.unobserve(el));
      reveal(targets.filter((el) => entered.has(el))); // DOM order
    },
    { threshold: 1 },
  );
  targets.forEach((el) => io.observe(el));
  return () => {
    io.disconnect();
    [...holds.values(), ...anims].forEach((a) => a.cancel());
    undos.forEach((undo) => undo());
  };
}

/** Mounted once in the root layout: replays the reveal for the page's [data-reveal] groups on every route change. */
export default function RouteReveal() {
  const pathname = usePathname();
  // Layout effect: pre-hide before the new page paints on a client-side navigation.
  useLayoutEffect(() => {
    if (prefersReducedMotion()) return;
    // Skip groups in a closed Disclosure, and groups inside a manual one (e.g. the deep-linked note block).
    const stops = [...document.querySelectorAll<HTMLElement>('main [data-reveal]:not([data-reveal="manual"])')]
      .filter((group) => !group.closest('[data-collapsed]') && !group.parentElement?.closest('[data-reveal="manual"]'))
      .map((group) => observeReveal(group));
    return () => stops.forEach((stop) => stop());
  }, [pathname]);
  return null;
}

/**
 * Header part of the reveal, on the first document load only (SiteHeader persists across client-side
 * navigations): nav labels type in at 150ms (Menu at 90ms below 640px), then the active underline draws in.
 * Later route changes use navLinkClass's own CSS underline transition.
 */
export function useNavReveal(nav: RefObject<HTMLElement | null>, menu: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    if (prefersReducedMotion()) return;
    const links = [...(nav.current?.querySelectorAll<HTMLAnchorElement>('a') ?? [])];
    const desktop = matchMedia('(min-width: 640px)').matches;
    const anims = desktop ? links.map((a) => typeIn(a, 150)) : menu.current ? [typeIn(menu.current, 90)] : [];
    const active = links.find((a) => a.getAttribute('aria-current') === 'page');
    if (desktop && active) anims.push(drawUnderline(active));
    return () => anims.forEach((a) => a.cancel());
  }, [nav, menu]);
}