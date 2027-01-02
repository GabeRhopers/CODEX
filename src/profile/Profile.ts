/**
 * The "simple accounts" the project owner asked for: not real
 * authentication (there's still exactly one Google sign-in behind all
 * three — see googleAuth.ts), just a name-tag that scopes which levels/
 * worlds show up. Picking Mike doesn't grant or deny anything Gabriel or
 * Andressa couldn't also see by switching profiles on the same device;
 * it's a filter, not a security boundary.
 */
export const PROFILES = ["Mike", "Gabriel", "Andressa"] as const;
export type Profile = (typeof PROFILES)[number];

const PROFILE_KEY = "rhopers:profile";
/** The key this lived under before the app's 2026-08-16 rename — checked
 * as a fallback in loadActiveProfile so a device that already picked a
 * profile isn't sent back through the picker just because the storage key
 * changed underneath it. */
const LEGACY_PROFILE_KEY = "spellbound:profile";

export function isProfile(value: string): value is Profile {
  return (PROFILES as readonly string[]).includes(value);
}

/**
 * The profile picked during this page load, kept in memory as well as in
 * localStorage. A page inside a sandboxed frame (the tablet preview on a
 * claude.ai link) can find localStorage missing or throwing on every call;
 * without this the picker would throw before drawing, and with it the pick
 * simply lasts for the visit instead of across visits.
 */
let sessionProfile: Profile | null = null;

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function read(key: string): string | null {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    const s = storage();
    if (!s) return;
    if (value === null) s.removeItem(key);
    else s.setItem(key, value);
  } catch {
    // see sessionProfile
  }
}

/** Which of the 3 profiles is active on this device — tiny, so unaffected
 * by the localStorage-quota problem the rest of persistence moved off of. */
export function loadActiveProfile(): Profile | null {
  const raw = read(PROFILE_KEY);
  if (raw && isProfile(raw)) return raw;

  const legacy = read(LEGACY_PROFILE_KEY);
  if (legacy && isProfile(legacy)) {
    write(PROFILE_KEY, legacy);
    return legacy;
  }
  return sessionProfile;
}

export function saveActiveProfile(profile: Profile): void {
  sessionProfile = profile;
  write(PROFILE_KEY, profile);
}

export function clearActiveProfile(): void {
  sessionProfile = null;
  write(PROFILE_KEY, null);
  // Also clear the legacy key — otherwise the next loadActiveProfile call
  // would just migrate it right back in, silently undoing this "Switch
  // profile" click.
  write(LEGACY_PROFILE_KEY, null);
}
