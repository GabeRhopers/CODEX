/**
 * The ribbon's rules, kept free of Phaser and of the DOM so they unit-test
 * without a window (CLAUDE.md: keep rules Phaser-free). EditorRibbon.ts draws
 * what these functions decide.
 *
 * The rules follow Microsoft's own ribbon guidelines (Windows ribbon design
 * guidelines), as the plan doc lays out: at most seven core tabs, Home first,
 * groups that shrink through fixed layouts as the window narrows, and a
 * single-line ribbon on small screens the way Word for the web does it.
 */

export type RibbonTabId = "file" | "home" | "tiles" | "objects" | "play" | "view";

/** Every label starts with a different letter, as the guidelines ask, so the
 * tabs stay readable when shortened. That is why the test tab is "Play": Tiles
 * already takes T. */
export const RIBBON_TABS: readonly { id: RibbonTabId; label: string }[] = [
  { id: "file", label: "File" },
  { id: "home", label: "Home" },
  { id: "tiles", label: "Tiles" },
  { id: "objects", label: "Objects" },
  { id: "play", label: "Play" },
  { id: "view", label: "View" },
];

export type RibbonStyle = "auto" | "classic" | "single";
export type RibbonMode = "classic" | "single";

/**
 * Below this width the classic two-row ribbon costs more height than the
 * level it sits over can spare, so it becomes one line. 900 is the plan's
 * figure, taken from where Word for the web switches.
 */
export const SINGLE_LINE_BELOW_WIDTH = 900;

export function chooseRibbonMode(width: number, style: RibbonStyle): RibbonMode {
  if (style !== "auto") return style;
  if (width < SINGLE_LINE_BELOW_WIDTH) return "single";
  return "classic";
}

/** Each group's three layouts, largest first, as the guidelines describe. */
export type GroupLayout = "large" | "small" | "icons";
export const GROUP_LAYOUTS: readonly GroupLayout[] = ["large", "small", "icons"];

export interface MeasuredGroup {
  /** The group's width at each layout, in CSS pixels, largest first. */
  widths: Record<GroupLayout, number>;
}

/**
 * Picks the biggest layout for each group so the row fits `available` pixels.
 *
 * Groups shrink from the right end first, one step at a time, because the
 * left end of the Home tab is where the most-used commands live and should be
 * the last thing to lose its labels (guidelines: reduce groups in a set order,
 * least important first). When every group is at its smallest and the row is
 * still too wide, it stays at the smallest and the ribbon scrolls sideways;
 * that is the caller's business, not a failure here.
 */
export function fitGroups(groups: readonly MeasuredGroup[], available: number, gap = 0): GroupLayout[] {
  const layouts: GroupLayout[] = groups.map(() => "large");
  const total = () => layouts.reduce((sum, layout, i) => sum + groups[i].widths[layout], 0) + gap * Math.max(0, groups.length - 1);
  // One pass per layout step: every group (right to left) takes one step
  // before any group takes a second, so no single group collapses to icons
  // while its neighbour still shows large labels.
  for (let step = 1; step < GROUP_LAYOUTS.length; step++) {
    for (let i = groups.length - 1; i >= 0; i--) {
      if (total() <= available) return layouts;
      layouts[i] = GROUP_LAYOUTS[step];
    }
  }
  return layouts;
}

/** Long enough that a tap never shows a tooltip, short enough that a child
 * holding a finger down to ask "what is this" gets an answer. */
export const LONG_PRESS_MS = 500;

/** Apple's minimum tap target is 44x44 points; Android's is 48x48 dp. The
 * ribbon uses 44 by default and 48 with Touch spacing on. */
export const TARGET_SIZE = { normal: 44, touch: 48 } as const;

/**
 * A two-tap confirm for the commands that destroy work (Clear level, Delete
 * area, Set as default), the same shape the canvas editor already uses: the
 * first tap arms it, a second tap inside the window does it, and the arm
 * lapses on its own.
 */
export const CONFIRM_WINDOW_MS = 3000;

export function confirmTap(armedAt: number | null, now: number): { run: boolean; armedAt: number | null } {
  if (armedAt !== null && now - armedAt <= CONFIRM_WINDOW_MS) return { run: true, armedAt: null };
  return { run: false, armedAt: now };
}
