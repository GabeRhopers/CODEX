/**
 * Switches for work that is being built in the open but is not yet the
 * default. Each one is off in a normal build, so the live site and the whole
 * e2e suite keep running exactly the code they ran before the switch existed
 * ("the suite is the spec", CLAUDE.md). A preview build turns them on at build
 * time with Vite env vars; a developer can also turn them on for one page load
 * with a query parameter, which is how the ribbon's own e2e spec reaches them.
 *
 * Phaser-free on purpose, so the rules below unit-test without a window.
 */

export interface FeatureInputs {
  /** `import.meta.env` values, as strings or undefined. */
  env: { VITE_RIBBON?: string; VITE_SAVE_TO?: string };
  /** `location.search`, e.g. "?ribbon=1&save=device". */
  search: string;
}

export interface Features {
  /** The Office-style HTML ribbon above the level editor (plan phase 1). */
  ribbon: boolean;
  /**
   * Save to this browser instead of Google Drive (plan phase 0, first slice).
   * A preview link opened inside another site's frame cannot run Google's
   * sign-in at all, so without this a test build could not save anything.
   */
  deviceSaving: boolean;
}

export function resolveFeatures({ env, search }: FeatureInputs): Features {
  const params = new URLSearchParams(search);
  return {
    ribbon: env.VITE_RIBBON === "1" || params.get("ribbon") === "1",
    deviceSaving: env.VITE_SAVE_TO === "device" || params.get("save") === "device",
  };
}

let cached: Features | null = null;

/** Read once per page load: a switch that flipped halfway through a session
 * would leave some scenes saving to Drive and others to the device. */
export function features(): Features {
  if (cached) return cached;
  const search = typeof location === "undefined" ? "" : location.search;
  cached = resolveFeatures({
    env: { VITE_RIBBON: import.meta.env.VITE_RIBBON, VITE_SAVE_TO: import.meta.env.VITE_SAVE_TO },
    search,
  });
  return cached;
}
