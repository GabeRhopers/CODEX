// Types for spriteStudioSheet.js, copied from GabeRhopers/sprite-studio (sheet.d.ts).
// Types for sheet.js, so TypeScript projects can `import { readSheet, cutFrames } from 'sprite-studio/sheet'`.
export const FORMAT: 'sprite-studio-sheet';
export const VERSION: 1;
export function frameKey(pose: string, index: number): string;

export interface SheetFrameRect { key: string; x: number; y: number; w: number; h: number }
export interface SheetPose { name: string; fps: number; frames: SheetFrameRect[] }
export interface Sheet {
  /** 1 for current exports, 0 for exports made before the format had a version. */
  version: number;
  /** The Sprite Studio profile it was drawn for (ce, jv, sb, my, gm...), or null. */
  game: string | null;
  image: string | null;
  size: { w: number; h: number } | null;
  frameSize: { w: number; h: number } | null;
  /** Drawing markers in drawing pixels, before scale: framework, mouth, bodyRadius, pixelScale. */
  markers: Record<string, unknown> | null;
  poses: SheetPose[];
}
export interface SheetJson {
  frames: Record<string, { frame: { x: number; y: number; w: number; h: number }; rotated: false; trimmed: false;
    spriteSourceSize: { x: number; y: number; w: number; h: number }; sourceSize: { w: number; h: number } }>;
  meta: { app: string; format: 'sprite-studio-sheet'; version: 1; image: string; size: { w: number; h: number }; scale: string;
    frameSize: { w: number; h: number }; animations: Record<string, { frames: string[]; fps: number }>;
    game?: string; markers?: Record<string, unknown> };
}
export function sheetData(options: {
  poses: { name: string; fps: number; count: number }[];
  frameW: number; frameH: number; columns: number;
  app?: string; image?: string; scale?: number; game?: string; markers?: Record<string, unknown>;
}): SheetJson;
/** Throws an Error with a plain message when the file cannot be used. */
export function readSheet(input: string | object): Sheet;
type Drawable = CanvasImageSource;
export function cutFrames<C extends { getContext(id: '2d'): unknown } = HTMLCanvasElement>(
  image: Drawable, sheet: Sheet, makeCanvas?: (w: number, h: number) => C): Record<string, C[]>;
