/**
 * The ribbon's icons: simple 24x24 line drawings made for this project, so
 * there is no icon package or licence to track. Each entry is the inside of
 * an <svg viewBox="0 0 24 24">, drawn with currentColor so a button's text
 * colour is also its icon colour.
 */
export const ICONS = {
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h8V3"/><path d="M8 21v-7h8v7"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  play: '<path d="M7 4v16l13-8z"/>',
  back: '<path d="M10 5 3 12l7 7"/><path d="M3 12h18"/>',
  clear: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 14h10l1-14"/><path d="M10 11v6M14 11v6"/>',
  paint: '<path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="m14 7 3 3"/>',
  eraser: '<path d="M8 20h12"/><path d="m3 14 9-9 7 7-7 7H8z"/><path d="m8 9 7 7"/>',
  hand: '<path d="M8 12V5a1.5 1.5 0 0 1 3 0v6"/><path d="M11 11V4a1.5 1.5 0 0 1 3 0v7"/><path d="M14 11V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7h-1a6 6 0 0 1-5-3l-2-4a1.5 1.5 0 0 1 2.6-1.5L8 15"/>',
  area: '<path d="M3 8l9-5 9 5-9 5z"/><path d="m3 13 9 5 9-5"/>',
  areaUp: '<path d="M12 20V6"/><path d="m6 11 6-6 6 6"/><path d="M4 21h16"/>',
  areaDown: '<path d="M12 4v14"/><path d="m6 13 6 6 6-6"/><path d="M4 3h16"/>',
  remove: '<path d="M5 12h14"/><circle cx="12" cy="12" r="9"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="1"/><circle cx="9" cy="10" r="2"/><path d="m4 18 6-5 4 3 3-2 4 3"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  hero: '<circle cx="12" cy="7" r="3.5"/><path d="M5 21c0-4 3-7 7-7s7 3 7 7"/>',
  skin: '<path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 2-2s-1-2 0-3 3 0 4-1 3-2 3-4c0-4.5-4-8-9-8z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7" r="1"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  door: '<path d="M6 21V4h12v17"/><path d="M3 21h18"/><circle cx="15" cy="13" r="1"/>',
  rows: '<rect x="3" y="4" width="18" height="6" rx="1"/><rect x="3" y="14" width="18" height="6" rx="1"/>',
  row: '<rect x="3" y="9" width="18" height="6" rx="1"/>',
  auto: '<path d="M4 12a8 8 0 0 1 14-5"/><path d="M18 3v4h-4"/><path d="M20 12a8 8 0 0 1-14 5"/><path d="M6 21v-4h4"/>',
  touch: '<path d="M9 11V6a2 2 0 0 1 4 0v5"/><path d="M13 10a2 2 0 0 1 4 0v4a7 7 0 0 1-7 7 6 6 0 0 1-5-3l-2-3a1.6 1.6 0 0 1 2.7-1.7L8 15V11"/>',
  collapse: '<path d="m6 15 6-6 6 6"/>',
  expand: '<path d="m6 9 6 6 6-6"/>',
  small: '<circle cx="12" cy="14" r="3"/>',
  medium: '<circle cx="12" cy="13" r="5"/>',
  large: '<circle cx="12" cy="12" r="8"/>',
} as const;

export type IconName = keyof typeof ICONS;

export function iconSvg(name: IconName): string {
  return `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}
