import Phaser from "phaser";
import { GAME_WIDTH } from "../config/gameConfig";
import { GameRect } from "../editor/domOverlay";
import { AssetPickerItem, AssetPickerMenu } from "../editor/AssetPickerMenu";
import { FileInputOverlay } from "../editor/FileInputOverlay";
import { Brush, isSkinnable, PALETTE, UP_BASKET_TINT_COLOR } from "../editor/Palette";
import { CustomEntityDef, isCustomEntityId, makeCustomEntityId, newCustomEntityDef, validationError } from "../entities/customEntity";
import { removeCustomEntity, saveCustomEntity } from "../entities/customEntityStorage";
import { drawThingFields } from "../editor/thingFields";
import { ConfirmButton } from "../ui/confirmButton";
import { registerSound, soundKeyFor } from "../audio/soundLoader";
import { playSoundKey } from "../audio/sfx";
import type { SoundSpec } from "../audio/soundSynth";
import { customBrushes } from "../entities/entityRegistry";
import { loadCustomEntities } from "../entities/customEntityStorage";
import { makePagerControls } from "../ui/PagerControls";
import { clampPage, pageSlice } from "../ui/pager";
import { LevelNameInput } from "../editor/LevelNameInput";
import { CanvasView, PixelCanvasOverlay, PixelTool } from "../editor/PixelCanvasOverlay";
import { FIT_INDEX, formatZoom, VIEWPORT_SIZE } from "../editor/canvasZoom";
import { fitWithinTile } from "../editor/spriteFit";
import { loadActiveProfile } from "../profile/Profile";
import { SkinAsset } from "../skins/CustomSkins";
import { cellsFromImageFitted, cellsFromPngDataUrl, cellsToPngDataUrl, hasPaintedCells } from "../skins/pixelSkinCells";
import {
  builtInReferenceSources,
  NO_REFERENCE_ID,
  parseReferenceId,
  ReferenceSource,
  skinReferenceId,
} from "../skins/referenceSources";
import { CharacterSituation, frameFor } from "../gameplay/characterState";
import {
  baseFrameOf,
  CHARACTER_SKIN_ID,
  FrameGroup,
  frameGroupsFor,
  frameLabel,
  framePlanFor,
  gridSizeFor,
  HERO_TEXTURE_KEY,
  paintedGroupFrame,
} from "../skins/spriteFrames";
import { hasFinePointer } from "../ui/pointer";
import { cellHitArgs } from "../ui/touchTarget";
import { DEFAULT_PIXEL_PALETTE_ID, findPalette, PALETTE_SWATCH_NAME, PIXEL_PALETTES, PixelPalette } from "../skins/pixelPalettes";
import { shadeRamp } from "../skins/colorShades";
import { addCustomColor, CUSTOM_PALETTE_ID, loadCustomColors, saveCustomColors } from "../skins/customPalette";
import { resolveSkinThumbnails } from "../skins/skinLoader";
import { planStudioImport, studioImportSummary, studioScaleDown } from "../skins/studioSheet";
import { readSheet } from "../vendor/spriteStudioSheet.js";
import { copySkinName, defaultSkinName, displaySkinName, sanitizeSkinName } from "../skins/skinNames";
import { paletteThumbnail } from "./skin/paletteThumbnail";
import { listPixelSkins, loadCustomSkins, removeCustomSkin, savePixelSkin, setActiveSkin } from "../skins/skinStorage";
import { clearThingDraft, loadThingDraft, saveThingDraft } from "../persistence/draftStore";
import { BUTTON_COLOR, BUTTON_COLOR_NUM, BUTTON_HOVER_COLOR, ROW_BG, SELECTED_COLOR, SELECTED_HOVER_COLOR } from "../ui/theme";
import {
  ARM_TIMEOUT_MS,
  CANVAS_LEFT_X,
  CANVAS_TOP_Y,
  FOOTER_Y,
  GROUP_GAP,
  HEADING_GAP,
  LEFT_COL2_X,
  LEFT_COL_X,
  RAIL_TOP_Y,
  REFERENCE_WIDTH,
  ROW_HEIGHT,
  ROW_START_Y,
  SELECTED_FILL,
  SELECTED_RING_COLOR,
  SHADE_STEP_NAME,
  SMALL_BUTTON_H,
  STACK_STEP,
} from "./skin/layout";


type Mode = "browse" | "pick-brush" | "canvas" | "thing";

/** The two tabs an *invented* thing has. A built-in has only its drawing, so it
 * gets no strip at all — there is nothing to put behind a second tab. */
const TAB_DRAW = "Draw";
const TAB_THING = "What it does";

/** Which brush/skin the canvas mode is currently working on.
 * `existingId` set means Save overwrites that library entry in place
 * (editing never re-assigns a skin to a different brush — see
 * savePixelSkin's docstring); undefined means Save adds a brand new
 * entry. `initialCells` seeds the canvas — from the skin's saved
 * pixelData when re-editing, or re-captured from the live canvas on
 * every palette switch (see the palette button handler below) so
 * changing palettes mid-drawing can't silently discard unsaved strokes,
 * since switching palette forces a full rebuild of this scene's display
 * list the same way switching mode does. */
interface EditingTarget {
  brush: Brush;
  existingId?: string;
  paletteId: string;
  /** What this skin is called. Seeded from the saved skin when re-editing, or
   * from defaultSkinName for a new one, and updated as the name field is
   * committed. Lives on the target rather than in a field of its own so it
   * survives the frame/palette switches that rebuild the whole scene, exactly
   * like frameCells does. */
  name: string;
  /** Every frame's cells, keyed by frame name (see spriteFrames.ts). A
   * single-frame skin has exactly one entry under SINGLE_FRAME. Held here
   * rather than on the canvas because the canvas only ever holds the *one*
   * frame being painted, while Save has to write them all. */
  frameCells: Record<string, (string | null)[] | undefined>;
  /** Which frame the canvas is currently showing. */
  activeFrame: string;
  /**
   * The invented thing this target *is*, when its id is a `custom:` one.
   *
   * Absent for every built-in brush, which is what makes the second tab appear
   * only where it means something. Held on the target for the same reason
   * `frameCells` and `name` are: switching tab or palette rebuilds the whole
   * scene, and an edit made on one tab must survive a trip to the other.
   */
  draft?: CustomEntityDef;
}

/** A pose's name as a child reads it: "Walk", "Win". The state ids are
 * lowercase because they are CharacterSituation values and storage keys; only
 * the button says them out loud. */
function poseLabel(state: string): string {
  return state.charAt(0).toUpperCase() + state.slice(1);
}

/** The frame name a single-frame skin's cells live under — an internal
 * placeholder, never persisted, so the same target shape covers animated and
 * ordinary skins without a second code path through buildCanvas/onSave. */
const SINGLE_FRAME = "single";

/**
 * The player character as a skin target. Shaped as a Brush so it flows through
 * the pick grid, the canvas header and the browse list with no special-casing,
 * but deliberately *not* added to PALETTE: the character isn't something you
 * paint into a level, and putting it there would give the level editor a
 * brush that places nothing. Its textureKey is Grampa's own idle frame, so the
 * pick grid shows the thing you'd be replacing.
 */
const CHARACTER_BRUSH: Brush = {
  id: CHARACTER_SKIN_ID,
  category: "markers",
  kind: "entity",
  label: "Grampa",
  textureKey: HERO_TEXTURE_KEY,
};

/** Every target the Skin Creator can paint: the character first, since it's
 * the one most people are looking for, then every skinnable brush — which as
 * of the block-skin pass includes the Blocks category, so the ground a level is
 * mostly made of can finally be painted here too — and finally the things the
 * player invented in the Thing Maker.
 *
 * Customs go **last** so no existing target shifts position when one exists.
 * They belong here at all because the skins library is keyed by brush id, an
 * arbitrary string, so a custom entity's sprite is simply "the active skin for
 * its own id" — see customEntity.ts on why art is not a field on a definition. */
function skinTargets(customDefs: readonly CustomEntityDef[] = []): Brush[] {
  return [CHARACTER_BRUSH, ...PALETTE.filter(isSkinnable), ...customBrushes(customDefs)];
}

/**
 * **The one list of everything you can paint**, and the painter behind it.
 *
 * Reachable from the Menu's single "Things" chip (see "One list of everything
 * you can paint" under Art) rather than nested in the level Editor — drawing a
 * skin isn't tied to any one level, the same way uploading one already wasn't
 * (skins are a shared, non-profile-scoped library — see skinStorage.ts).
 *
 * Three flat modes rather than sub-scenes:
 *
 * - `pick-brush` — the **front door** since 2026-09-15, and misleadingly named
 *   for what it now is: the grid of every paintable thing, which `skinTargets()`
 *   builds as the hero plus the skinnable built-ins plus everything this child
 *   has invented. It used to be a step *between* `browse` and `canvas`, reached
 *   from "+ New Skin", while invented things had a second list of their own on
 *   the Thing Maker. One grid, one door.
 * - `browse` — "My skins", every skin painted so far. No longer where the screen
 *   opens; a button on the grid.
 * - `canvas` — the painter itself.
 *
 * Each mode's `build*` method fully repopulates the scene's display list —
 * `rebuild()` always clears everything first — rather than showing/hiding three
 * pre-built layers, matching this codebase's existing "throwaway and
 * reconstruct" pattern for infrequent, full-screen mode switches (e.g.
 * EditorScene's own rebuildVisualsFromLevel).
 *
 * - `thing` — "What it does": the name, family, acts-like, speed and sound an
 *   invented thing has and a built-in brush does not. Reached by the tab strip,
 *   which exists only when the target carries a `draft`. Until 2026-09-19 this
 *   was a scene of its own with a second `PixelCanvasOverlay` in it; one door
 *   led to two rooms. Now one screen holds both, and one Save writes both.
 */
export class SkinEditorScene extends Phaser.Scene {
  private mode: Mode = "browse";
  private target?: EditingTarget;
  /**
   * Whether anything has been drawn or typed since the last successful save.
   *
   * This scene has no autosave, no pagehide flush and no dirty tracking — Save
   * is a button and nothing else writes — so before the draft below the only
   * copy of a drawing was the one on screen, for the whole session. Closing the
   * tab lost it outright. This flag is the cheapest honest answer to "is there
   * anything worth rescuing", set from the two places work actually happens
   * (a stroke, and an edit to an invented thing's form) rather than by
   * instrumenting a 2,000-line scene.
   */
  private unsavedWork = false;
  /** A stable bound reference so it can be removed on shutdown — an inline
   * arrow passed to addEventListener can never be un-registered. Mirrors
   * EditorScene's handler, including why the draft is written synchronously:
   * localStorage is the only write that can finish during teardown. */
  private readonly handlePageHide = (): void => {
    this.writeThingDraft();
  };
  private pixelCanvas?: PixelCanvasOverlay;
  private statusText?: Phaser.GameObjects.Text;
  private clearButton?: Phaser.GameObjects.Text;
  private clearArmed = false;
  private clearArmTimer?: Phaser.Time.TimerEvent;
  /** Canvas mode's skin-name field. A DOM element, not a Phaser child, so
   * rebuild() has to tear it down explicitly the way it does pixelCanvas —
   * children.destroy() would leave it floating over the browse list. */
  private nameInput?: LevelNameInput;
  private defaultButton?: Phaser.GameObjects.Text;
  private defaultArmed = false;
  private defaultArmTimer?: Phaser.Time.TimerEvent;
  /**
   * Which build of the screen is currently on display. Incremented by every
   * `rebuild()`, captured by any build that finishes its work asynchronously,
   * and compared before that work touches the display list.
   *
   * The mode alone cannot answer the question. `buildBrowse` used to guard its
   * late append with `if (this.mode !== "browse") return`, which is true again
   * the moment you go browse → canvas → browse — so a chain started by the
   * first browse would append its rows on top of the second one's, over a
   * display list `rebuild()` had already destroyed out from under it.
   */
  private buildId = 0;
  // Every field below is a *tool preference*, not per-skin data — deliberately
  // never reset in create()/rebuild(), same convention currentColor already
  // followed before this pass: picking Fill or zooming in once should still
  // feel that way the next time you open the Skin Creator this session,
  // not silently revert to defaults every time you switch brushes or skins.
  private currentColor: string | null = null;
  /** "Yours" — colours used that no preset palette offered. Mirrors
   * localStorage; see customPalette.ts for why it lives there. */
  private customColors: string[] = [];
  /** Repaints the shade ramp for whatever colour is now selected. Assigned when
   * canvas mode builds it, so anything that changes the colour can call it. */
  private refreshShadeRamp?: () => void;
  private currentTool: PixelTool = "paint";
  private mirrorEnabled = false;
  private gridVisible = false;
  // Zoom level and where the drawing sits inside the window. A tool preference
  // like the fields above, and persisted for a sharper reason than the others:
  // canvas mode is torn down and rebuilt on every frame and palette switch, so
  // without this, zooming into a character's face and stepping to the next
  // frame would dump you back at fit zoom every time — during tracing, which is
  // exactly when you are stepping through frames.
  private view: CanvasView = { zoomIndex: FIT_INDEX, panX: 0, panY: 0 };
  private zoomReadout?: Phaser.GameObjects.Text;
  // Which reference is showing, and the data URL behind it. Both are *tool*
  // state like the fields above — deliberately kept across frame and skin
  // switches, since you generally trace the same guide across several frames
  // of one animation.
  private referenceId: string = NO_REFERENCE_ID;
  private referenceDataUrl: string | null = null;
  private referencePicker?: AssetPickerMenu;
  private referenceSources: ReferenceSource[] = [];
  /** The real <input type=file> over the "Sprite Studio" button — a DOM
   * element, so rebuild() has to remove it explicitly like the other overlays. */
  private studioInput?: FileInputOverlay;
  /** The palette chip above the swatches. A second AssetPickerMenu on one
   * screen, so the two have to know about each other — see buildPalettePicker
   * for why, and rebuild() for the teardown neither can skip. */
  private palettePicker?: AssetPickerMenu;
  /** The character's "Pose: Walk ▾" selector. Only ever built for a plan with
   * more than one frame group — an enemy's single unnamed cycle has no pose to
   * choose, so its strip stays exactly the four rows it has always been. */
  private posePicker?: AssetPickerMenu;
  // Phaser's keyboard queue can re-emit one physical keydown more than
  // once within a single rendered frame under frame stalls — see
  // EditorScene's onceThisFrame for the same guard and why.
  private readonly lastActionFrame = new Map<string, number>();
  /** Things invented in the Thing Maker, so they can be painted here too.
   * Loaded asynchronously and empty until it lands — the same "opens usable,
   * pops in a moment later" tolerance every other library read here has. */
  private customDefs: CustomEntityDef[] = [];
  /** Which page of the pick-brush grid is showing. */
  private pickPage = 0;
  /** Why the last Save was refused, shown on the "What it does" tab. Its words
   * are `validationError`'s verbatim, so what this screen refuses and what
   * storage would refuse cannot drift. */
  private saveError?: string;
  /** Whether the open thing has been written yet — only Delete reads it, since
   * there is nothing to delete about a draft that was never saved. */
  private draftIsNew = false;

  constructor() {
    super("SkinEditor");
  }

  create(): void {
    // The grid of everything paintable is the front door, not a step on the way
    // to a new skin. Until 2026-09-15 this opened on the saved-skins list and
    // the grid was reached from "+ New Skin" — which meant the Menu had to offer
    // "Skin Creator" and "Thing Maker" as a choice made *before* a child knows
    // which they need. See the class docstring.
    this.mode = "pick-brush";
    this.target = undefined;
    this.pickPage = 0;
    this.unsavedWork = false;
    // Before rebuild(), because adopting sets the target the rebuild draws
    // from. A rescued drawing opens on the canvas rather than the pick grid:
    // the child was drawing when the tab went away, and making them find their
    // way back to it would be a strange way to hand it over.
    const restored = this.adoptThingDraft();
    if (restored) this.mode = "canvas";
    this.rebuild();
    if (restored) this.statusText?.setText("Picked up where you left off — not saved yet").setColor("#facc15");

    window.addEventListener("pagehide", this.handlePageHide);
    this.events.once("shutdown", () => window.removeEventListener("pagehide", this.handlePageHide));

    // Invented things are skinnable targets too, and they arrive asynchronously,
    // so the grid is redrawn once they land rather than rendered without them.
    void loadCustomEntities()
      .catch(() => [] as CustomEntityDef[])
      .then((defs) => {
        if (!this.scene.isActive()) return;
        this.customDefs = defs;
        if (this.mode === "browse" || this.mode === "pick-brush") this.rebuild();
      });

    // Registered once here, not inside buildCanvas() — rebuild() reruns
    // buildCanvas() on every palette switch and browse<->canvas round
    // trip without ever re-running create(), so registering these inside
    // buildCanvas() instead would stack up a fresh duplicate listener on
    // every visit to canvas mode, firing undo/redo multiple times per
    // keypress after a few round trips. The `this.mode !== "canvas"`
    // guard is what actually scopes these to canvas mode instead.
    this.input.keyboard?.on("keydown-Z", (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      if (this.mode !== "canvas") return;
      event.preventDefault();
      if (event.shiftKey) this.onceThisFrame("redo", () => this.performRedo());
      else this.onceThisFrame("undo", () => this.performUndo());
    });
    this.input.keyboard?.on("keydown-Y", (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      if (this.mode !== "canvas") return;
      event.preventDefault();
      this.onceThisFrame("redo", () => this.performRedo());
    });
  }

  /** Decodes a sound and plays it once, so you can hear what you picked.
   * Degrades to silence rather than an error: `registerSound` returns null when
   * the decode fails or there is no Web Audio, and `playSoundKey` no-ops on a
   * key that is not cached. */
  private async previewSound(sound: SoundSpec): Promise<void> {
    const key = await registerSound(this, soundKeyFor(`${this.target?.brush.id ?? "preview"}-preview`), sound);
    if (key) playSoundKey(this, key);
  }

  private onceThisFrame(action: string, fn: () => void): void {
    const frame = this.game.loop.frame;
    if (this.lastActionFrame.get(action) === frame) return;
    this.lastActionFrame.set(action, frame);
    fn();
  }

  private performUndo(): void {
    if (!this.pixelCanvas?.undo()) this.statusText?.setText("Nothing to undo").setColor("#ffeb3b");
  }

  private performRedo(): void {
    if (!this.pixelCanvas?.redo()) this.statusText?.setText("Nothing to redo").setColor("#ffeb3b");
  }

  private rebuild(): void {
    this.pixelCanvas?.destroy();
    this.pixelCanvas = undefined;
    // AssetPickerMenu owns Phaser objects the display-list clear below would
    // orphan rather than destroy (see the comment there) — its own destroy()
    // is what actually unhooks them.
    this.referencePicker?.destroy();
    this.referencePicker = undefined;
    this.studioInput?.destroy();
    this.studioInput = undefined;
    this.palettePicker?.destroy();
    this.palettePicker = undefined;
    this.posePicker?.destroy();
    this.posePicker = undefined;
    this.nameInput?.destroy();
    this.nameInput = undefined;
    this.clearArmTimer?.remove(false);
    this.clearArmed = false;
    // Same for the other two-tap button: a rebuild throws away the Text it
    // armed, so a timer still holding a reference would fire against a
    // destroyed object and leave the flag stuck armed for the new one.
    this.defaultArmTimer?.remove(false);
    this.defaultArmed = false;
    this.defaultButton = undefined;
    // NOT `this.children.removeAll(true)` — that looks right but isn't:
    // `this.children` is the Scene's DisplayList, which extends the base
    // Structs.List directly rather than GameObjects.Container, so its
    // `removeAll` takes a `skipCallback` flag, not a destroy flag (unlike
    // Container.removeAll(destroyChild), the one every other "clear and
    // rebuild" spot in this codebase uses on an actual Container). Passing
    // `true` there only skips List's own removal callback — every old
    // GameObject stays alive with its input listener still registered,
    // just detached from rendering. A stale, invisible "← Back" button
    // from an *earlier* mode sitting at the exact same screen spot as the
    // new one is a real, reproduced bug this caused: both fire on one
    // click, and whichever old handler's `scene.start(...)` wins.
    // Destroying each child explicitly (which also deregisters its input
    // handler via GameObject.destroy()) is what every other scene here
    // actually relies on — copied into an array first since `.destroy()`
    // mutates `this.children.list` out from under a direct iteration.
    for (const child of [...this.children.list]) child.destroy();
    // After the teardown, before the build: anything still in flight from the
    // build being torn down is now stale by definition.
    this.buildId++;

    if (this.mode === "browse") this.buildBrowse();
    else if (this.mode === "pick-brush") this.buildPickBrush();
    else if (this.mode === "thing") this.buildThing();
    else this.buildCanvas();
  }

  private goTo(mode: Mode): void {
    this.mode = mode;
    this.rebuild();
  }

  // --- shared header/button helpers, same shape as TemplateBrowserScene/WorldBrowserScene ---

  /** `y` is the button's top edge. Canvas mode overrides it to put Back on the
   * footer line with the other actions; browse and pick-brush keep the header. */
  private addBackButton(onClick: () => void, y = 20): void {
    this.add
      .text(24, y, "← Back", {
        fontSize: "14px",
        color: "#ffffff",
        backgroundColor: BUTTON_COLOR,
        padding: { x: 10, y: 6 },
      })
      .setInteractive({ useHandCursor: true })
      .on("pointerdown", onClick);
  }

  /**
   * A small text button.
   *
   * `isActive` is what makes selection survive a hover. Without it, pointerout
   * reset the background unconditionally, so pointing at the armed tool and
   * moving away made it look unarmed — see SELECTED_COLOR. Pass it for anything
   * that carries state (the tool row, Grid, Mirror); omit it for plain actions
   * like Save.
   */
  private makeSmallButton(
    x: number,
    yMid: number,
    label: string,
    onClick: () => void,
    isActive?: () => boolean,
  ): Phaser.GameObjects.Text {
    const idle = (): string => (isActive?.() ? SELECTED_COLOR : BUTTON_COLOR);
    const hover = (): string => (isActive?.() ? SELECTED_HOVER_COLOR : BUTTON_HOVER_COLOR);
    const text = this.add
      .text(x, yMid, label, {
        fontSize: "12px",
        color: "#ffffff",
        backgroundColor: idle(),
        padding: { x: 10, y: 6 },
      })
      .setOrigin(0, 0.5)
      .setInteractive({ useHandCursor: true });
    text.on("pointerdown", onClick);
    text.on("pointerover", () => text.setStyle({ backgroundColor: hover() }));
    text.on("pointerout", () => text.setStyle({ backgroundColor: idle() }));
    return text;
  }

  /**
   * Files a colour into "Yours".
   *
   * Called for every colour that isn't in the active palette — eyedropper
   * samples and the shade ramp's steps. Writes through to localStorage
   * immediately rather than on save, because canvas mode is torn down and
   * rebuilt constantly (every frame and palette switch) and there is no other
   * moment that reliably happens.
   */
  private rememberColor(color: string): void {
    const next = addCustomColor(this.customColors, color);
    if (next === this.customColors) return; // already the most recent
    this.customColors = next;
    saveCustomColors(next);
  }

  /** Repaints a stateful button to its resting look — call after the state it
   * reflects changes, since the button only re-reads `isActive` on hover. */
  private refreshButton(button: Phaser.GameObjects.Text, active: boolean): void {
    button.setStyle({ backgroundColor: active ? SELECTED_COLOR : BUTTON_COLOR });
  }

  // --- mode: browse ------------------------------------------------------

  private buildBrowse(): void {
    this.addBackButton(() => this.goTo("pick-brush"));
    this.add.text(GAME_WIDTH / 2, 24, "My skins", { fontSize: "20px", color: "#ffffff" }).setOrigin(0.5, 0);
    this.add
      .text(GAME_WIDTH / 2, 50, "Every skin you have painted, newest last.", {
        fontSize: "12px",
        color: "#a6a6c8",
      })
      .setOrigin(0.5, 0);

    // No "+ New Skin" here any more: painting starts from the Things grid, which
    // is now what Back goes to, so a second route to it would be two buttons one
    // above the other doing the same thing.

    // Browse mode had no status line at all, so anything that went wrong here
    // — most importantly openForEditing failing to decode a skin's PNG — wrote
    // to a `statusText` that only exists in canvas mode, i.e. nowhere. Clicking
    // Edit then did visibly nothing, with the reason only in the console. One
    // line, created in both modes, is what makes that failure sayable.
    this.statusText = this.add.text(GAME_WIDTH / 2, 68, "", { fontSize: "12px", color: "#4ade80" }).setOrigin(0.5, 0);

    const loadingText = this.add
      .text(GAME_WIDTH / 2, ROW_START_Y + 20, "Loading…", { fontSize: "14px", color: "#a6a6c8" })
      .setOrigin(0.5);

    // Captured, not re-read: everything below belongs to *this* build of the
    // browse screen, and must not touch the display list once another build has
    // replaced it. See the note on `buildId`.
    const build = this.buildId;

    void listPixelSkins().then(async (entries) => {
      if (build !== this.buildId) return; // this screen has since been rebuilt
      loadingText.destroy();

      if (entries.length === 0) {
        this.add
          .text(GAME_WIDTH / 2, ROW_START_Y + 20, "No skins yet — go back and tap something to paint it.", {
            fontSize: "14px",
            color: "#a6a6c8",
          })
          .setOrigin(0.5);
        return;
      }

      // skinTargets(), not PALETTE, so a character skin's row resolves to a
      // real target and its Edit button works — the character deliberately
      // isn't a Palette brush (see CHARACTER_BRUSH).
      const brushesById = new Map(skinTargets(this.customDefs).map((b) => [b.id, b]));
      // Thumbnails resolved once per distinct brush (each just replays
      // loadCustomSkins' own in-memory result, not a fresh Drive read)
      // rather than once per skin, mirroring resolveSkinThumbnails' own
      // one-brush-at-a-time shape.
      const thumbsByBrush = new Map<string, Awaited<ReturnType<typeof resolveSkinThumbnails>>>();
      for (const brushId of new Set(entries.map((e) => e.brushId))) {
        thumbsByBrush.set(brushId, await resolveSkinThumbnails(this, brushId));
      }
      if (build !== this.buildId) return;

      entries.forEach((entry, i) => {
        const brush = brushesById.get(entry.brushId);
        const textureKey = thumbsByBrush.get(entry.brushId)?.find((t) => t.id === entry.asset.id)?.textureKey;
        this.addBrowseRow(ROW_START_Y + i * ROW_HEIGHT, brush, entry.brushId, entry.asset, textureKey);
      });
    });
  }

  private addBrowseRow(y: number, brush: Brush | undefined, brushId: string, asset: SkinAsset, textureKey: string | undefined): void {
    this.add.rectangle(40, y, GAME_WIDTH - 80, ROW_HEIGHT - 8, 0x16213e).setOrigin(0, 0);
    if (textureKey) {
      const icon = this.add.image(66, y + (ROW_HEIGHT - 8) / 2, textureKey).setOrigin(0.5);
      fitWithinTile(icon, 28);
    }
    // The skin's own name leads the row. It used to be the *brush* label, so
    // three Ghost skins were three rows all reading "Ghost" and telling them
    // apart meant opening each one. The brush moves to a secondary label,
    // right-aligned before the frame count, since it is still worth knowing
    // what a skin is for.
    this.add
      .text(90, y + (ROW_HEIGHT - 8) / 2, displaySkinName(asset, brush?.label ?? brushId), {
        fontSize: "15px",
        color: "#ffffff",
      })
      .setOrigin(0, 0.5);
    this.add
      .text(GAME_WIDTH - 470, y + (ROW_HEIGHT - 8) / 2, brush?.label ?? brushId, {
        fontSize: "11px",
        color: "#a6a6c8",
      })
      .setOrigin(0, 0.5);

    // Frame count for animated skins only, so an ordinary one-off skin's row
    // is unchanged rather than gaining a redundant "1 frame".
    const frameCount = Object.keys(asset.frames ?? {}).length;
    if (frameCount > 0) {
      this.add
        .text(GAME_WIDTH - 380, y + (ROW_HEIGHT - 8) / 2, `${frameCount} frame${frameCount === 1 ? "" : "s"}`, {
          fontSize: "11px",
          color: "#a6a6c8",
        })
        .setOrigin(0, 0.5);
    }

    const midY = y + (ROW_HEIGHT - 8) / 2;
    this.makeSmallButton(GAME_WIDTH - 290, midY, "Edit", () => {
      if (!brush) return;
      void this.openForEditing(brush, asset);
    });
    // Opens the same decoded frames as Edit but forgets which skin they came
    // from, so Save writes a new entry and this one is left exactly as it is.
    this.makeSmallButton(GAME_WIDTH - 240, midY, "Copy", () => {
      if (!brush) return;
      void this.openForEditing(brush, asset, { asCopy: true });
    });
    this.makeSmallButton(GAME_WIDTH - 178, midY, "Delete", () => {
      void removeCustomSkin(brushId, asset.id).then(() => this.rebuild());
    });
  }

  /** Loads a saved skin back into the canvas. Skins written before
   * 2026-08-21 carry their own `cells` array and open straight from it;
   * everything since is decoded from the skin's PNG instead, which holds
   * exactly the same grid (see PixelSkinData.cells). Async purely because
   * decoding an image is — hence the guard against the user having
   * navigated away in the meantime, matching how buildBrowse handles its
   * own awaits.
   *
   * `paletteId` now comes from the skin itself rather than always
   * defaulting: it was being written on every save and then never read, so
   * re-opening a Game Boy skin silently presented PICO-8's swatches. */
  private async openForEditing(brush: Brush, asset: SkinAsset, options?: { asCopy?: boolean }): Promise<void> {
    const gridSize = gridSizeFor(brush.id);
    const plan = framePlanFor(brush.id);
    const frameCells: Record<string, (string | null)[] | undefined> = {};

    try {
      if (!plan) {
        // Single-frame skin, unchanged: the legacy `cells` array when a skin
        // predates 2026-08-21, otherwise decoded straight from its own PNG.
        frameCells[SINGLE_FRAME] = asset.pixelData?.cells ?? (await cellsFromPngDataUrl(asset.imageData, gridSize));
      } else {
        // Only frames that were actually painted are decoded. Leaving the rest
        // undefined is what keeps "unpainted" distinguishable from "painted
        // blank" all the way through to Save.
        //
        // **This loop is the migration.** Reading each slot through
        // `paintedGroupFrame` finds a skin saved under the old names — a
        // character's `walk1` answers for `walk.0`, `walk2` for `walk.1` — so
        // artwork painted before frame groups opens under the right pose with
        // no separate migration step to get wrong. `paintedGroupFrame` and not
        // `resolveGroupFrame` precisely because the latter falls back: it would
        // fill all seven poses with the idle art, and Save would write every
        // one of them as real.
        const painted = asset.frames ?? { [baseFrameOf(plan)]: asset.imageData };
        for (const group of frameGroupsFor(plan)) {
          for (const key of group.frames) {
            const dataUrl = paintedGroupFrame(painted, key);
            if (dataUrl) frameCells[key] = await cellsFromPngDataUrl(dataUrl, gridSize);
          }
        }
      }
    } catch (err) {
      console.error("Couldn't rebuild that skin's pixels:", err);
      // Reaches the browse-mode status line added above — before that this
      // wrote to a Text that only canvas mode ever created, so a skin that
      // wouldn't decode made Edit look like a dead button.
      this.statusText?.setText(`Couldn't open that skin: ${String(err)}`).setColor("#ff6666");
      return;
    }

    if (this.mode !== "browse") return; // navigated away while decoding
    const existingName = displaySkinName(asset, brush.label);
    this.target = {
      brush,
      // Dropping the id is the entire difference between Edit and Copy: Save
      // adds a new library entry instead of overwriting, so the skin this was
      // based on survives untouched.
      existingId: options?.asCopy ? undefined : asset.id,
      // A copy needs its own name for the same reason it needs its own id —
      // two rows reading "Ghost 1" would be exactly the confusion names were
      // added to remove.
      name: options?.asCopy ? await this.nextCopyName(brush, existingName) : existingName,
      paletteId: asset.pixelData?.paletteId ?? DEFAULT_PIXEL_PALETTE_ID,
      frameCells,
      activeFrame: plan ? baseFrameOf(plan) : SINGLE_FRAME,
    };
    this.goTo("canvas");
    if (options?.asCopy) {
      this.statusText?.setText("Copy — saving adds a new skin, the original is untouched").setColor("#4ade80");
    }
  }

  /** Every name already used by this brush's skins, so a new one can avoid
   * them. Reads the library rather than the browse list, which only shows
   * pixel-drawn skins — an uploaded skin's name still counts as taken. */
  private async existingNamesFor(brush: Brush): Promise<string[]> {
    try {
      const skins = await loadCustomSkins();
      return (skins[brush.id]?.items ?? []).map((item) => displaySkinName(item, brush.label));
    } catch (err) {
      // A name clash is a cosmetic problem; failing to open the canvas over one
      // would not be. Fall back to the un-deduplicated default.
      console.error("Couldn't read existing skin names:", err);
      return [];
    }
  }

  private async nextDefaultName(brush: Brush): Promise<string> {
    return defaultSkinName(brush.label, await this.existingNamesFor(brush));
  }

  private async nextCopyName(brush: Brush, sourceName: string): Promise<string> {
    return copySkinName(sourceName, await this.existingNamesFor(brush));
  }

  // --- mode: pick-brush ----------------------------------------------------

  /**
   * Every thing you can paint, in one grid: the hero, the built-ins, and
   * whatever this child has invented.
   *
   * This *was* "choose what a new skin is for", a step between the saved-skins
   * list and the canvas. It is now the front door, because the union it already
   * built — `skinTargets()` — is exactly the one list the app was missing.
   * Invented things sit among the built-ins rather than on a screen of their
   * own, which is what closes the "two doors to one sprite" hole: they used to
   * be listed both here and on the Thing Maker.
   */
  private buildPickBrush(): void {
    this.addBackButton(() => this.scene.start("Menu"));
    this.add.text(GAME_WIDTH / 2, 18, "Things", { fontSize: "20px", color: "#ffffff" }).setOrigin(0.5, 0);
    this.add
      .text(GAME_WIDTH / 2, 44, "Paint any of these, or invent one of your own.", {
        fontSize: "12px",
        color: "#a6a6c8",
      })
      .setOrigin(0.5, 0);

    // Inventing is an addition to this list, so it sits with the list rather
    // than on a screen you have to choose first.
    this.makeSmallButton(GAME_WIDTH - 24 - 108, 30, "+ New Thing", () => this.startNewThing()).setOrigin(0, 0.5);
    this.makeSmallButton(24 + 86, 30, "My skins", () => this.goTo("browse")).setOrigin(0, 0.5);

    const skinnable = skinTargets(this.customDefs);
    // 8 columns of 125 rather than 6 of 150. Adding the ten block brushes took
    // the grid from 28 targets to 38, which at 6 columns is 7 rows — and row 6
    // starts at y=474 on a 468-tall canvas, i.e. the last six targets would
    // simply not be on screen. 8 x 125 is 1000 wide (inside GAME_WIDTH) and
    // brings it back to 5 rows, ending well clear of the bottom edge.
    const columns = 8;
    const cellW = 125;
    const cellH = 64;
    // Five rows is all that fits: a sixth row's labels end at y=470 on a
    // 468-tall canvas. That capped the grid at 40 targets while 38 already
    // existed, so the very first invented thing would have been drawn off the
    // bottom — hence paging, once there is more than a page to show. Unlike the
    // editor's 190px palette panel, this screen is full width, so the shared
    // pager row fits as-is.
    const rows = 5;
    const perPage = columns * rows;
    this.pickPage = clampPage(this.pickPage, skinnable.length, perPage);
    const shown = pageSlice(skinnable, this.pickPage, perPage);
    const gridWidth = columns * cellW;
    const x0 = (GAME_WIDTH - gridWidth) / 2;
    const y0 = ROW_START_Y;

    shown.forEach((brush, i) => {
      const col = i % columns;
      const row = Math.floor(i / columns);
      const cx = x0 + col * cellW + cellW / 2;
      const cy = y0 + row * cellH;

      const icon = this.add.image(cx, cy + 22, brush.textureKey).setInteractive({ useHandCursor: true });
      fitWithinTile(icon, 36);
      // Always the brush's own built-in art here (this grid is "which
      // brush is a *new* skin for," never a skin-resolved render), so
      // unlike EntityPlacer/EditorUI's own basket-up tint this needs no
      // custom-skin guard — see UP_BASKET_TINT_COLOR's docstring.
      if (brush.id === "basket-up") icon.setTint(UP_BASKET_TINT_COLOR);
      const label = this.add.text(cx, cy + 46, brush.label, { fontSize: "11px", color: "#c8c8e0" }).setOrigin(0.5, 0);

      // Every tile opens the same screen. An invented one arrives with a second
      // tab for what it *does*; a built-in has nothing to put behind one.
      const onClick = () => void this.openCanvasFor(brush);
      icon.on("pointerdown", onClick);
      label.setInteractive({ useHandCursor: true }).on("pointerdown", onClick);
    });

    // Built through scene.add.*, so these are already on the display list;
    // nothing to reparent here, unlike the browsers that keep their rows in a
    // container. Returns nothing at all while everything fits on one page.
    makePagerControls({
      scene: this,
      x: x0,
      // Below the last row's labels, which end at y0 + rows*cellH - 18. At -6
      // the pager's top edge touched them; the canvas floor is 468 and this row
      // is ~32 tall, so 422 clears both.
      y: y0 + rows * cellH + 12,
      page: this.pickPage,
      total: skinnable.length,
      perPage,
      onChange: (page) => {
        this.pickPage = page;
        this.rebuild();
      },
    });
  }

  /** The skin a brush is currently wearing, if it has one. Its *active* skin
   * rather than its first: that is what the game draws, so it is what opening
   * the thing should show you. */
  private async activeSkinFor(brushId: string): Promise<SkinAsset | undefined> {
    const entry = await loadCustomSkins()
      .then((skins) => skins[brushId])
      .catch(() => undefined);
    if (!entry) return undefined;
    return entry.items.find((item) => item.id === entry.activeId) ?? entry.items[0];
  }

  /**
   * Invents a thing and opens it on the tab that asks what it is.
   *
   * Not the drawing tab: a new thing has no name yet, and naming it is the one
   * field Save refuses to do without. The brush it becomes is built the same
   * way `customBrushes` builds the grid's, so the tile it will appear as and
   * the target being edited cannot disagree.
   */
  private startNewThing(): void {
    const draft = newCustomEntityDef(makeCustomEntityId(crypto.randomUUID()), "items");
    this.draftIsNew = true;
    this.saveError = undefined;
    // Which frame the first stroke lands in, asked of the plan rather than
    // assumed — the same question `openCanvasFor` and the browse path already
    // ask. This said SINGLE_FRAME outright until 2026-09-20, which was correct
    // only for as long as an invented thing had no frame plan. Once it gained
    // one, the first stroke went to a slot the loop does not contain, `onSave`
    // found frame "0" empty and refused the save with "Paint the 0 frame
    // first" — art drawn and silently not kept.
    const plan = framePlanFor(draft.id);
    this.target = {
      brush: { id: draft.id, category: "items", kind: "entity", label: draft.name, textureKey: "", entityType: draft.id },
      existingId: undefined,
      name: draft.name,
      paletteId: DEFAULT_PIXEL_PALETTE_ID,
      frameCells: {},
      activeFrame: plan ? baseFrameOf(plan) : SINGLE_FRAME,
      draft,
    };
    this.goTo("thing");
  }

  /**
   * Starts a *new* skin for `brush` and opens the canvas on it.
   *
   * Reached from the pick grid. It used to be shared with the Thing Maker's
   * "Save & draw sprite" handoff; since 2026-09-12 that screen draws its own
   * sprites and the handoff is gone, along with the `targetBrushId` plumbing
   * that served it.
   */
  private async openCanvasFor(brush: Brush): Promise<void> {
    const plan = framePlanFor(brush.id);
    // Async only to read the brush's existing names, so the default is
    // "Ghost 2" rather than a second "Ghost 1". The canvas opens either
    // way — existingNamesFor swallows a failed read.
    const name = await this.nextDefaultName(brush);
    if (!this.scene.isActive()) return;
    // An invented thing carries its definition along, which is what gives it a
    // second tab. `customDefs` is already loaded for the grid, so this costs no
    // read; a built-in simply has none.
    const draft = isCustomEntityId(brush.id) ? this.customDefs.find((def) => def.id === brush.id) : undefined;
    this.draftIsNew = false;
    this.saveError = undefined;

    // **An invented thing re-opens the skin it already has**, rather than
    // starting a blank one the way a built-in does. A built-in can wear any
    // number of skins and this is how you add another; a thing has exactly one,
    // so "new" would mean opening an empty canvas over your own artwork and
    // writing the blank back on the next Save. That is the failure
    // `loadSprite`'s docstring warned about on the screen this replaces.
    let existingId: string | undefined;
    let frameCells: EditingTarget["frameCells"] = {};
    if (draft) {
      const existing = await this.activeSkinFor(brush.id);
      if (!this.scene.isActive()) return;
      if (existing) {
        existingId = existing.id;
        // **Every frame, not just the representative one.** This decoded only
        // `imageData` into a single slot until 2026-09-20, which was right
        // while a thing had exactly one pose. Now it can have four, and
        // restoring one of them would mean re-opening a walk cycle, seeing its
        // first pose, and writing that back over the rest on the next Save —
        // the same shape of quiet data loss this branch already exists to
        // prevent, one level down.
        //
        // The `?? { [base]: imageData }` is what keeps every thing saved before
        // today readable: no `frames` map at all reads as a one-pose skin.
        const base = plan ? baseFrameOf(plan) : SINGLE_FRAME;
        const painted = existing.frames ?? { [base]: existing.imageData };
        for (const [frame, dataUrl] of Object.entries(painted)) {
          const cells = await cellsFromPngDataUrl(dataUrl, gridSizeFor(brush.id)).catch(() => null);
          if (!this.scene.isActive()) return;
          if (cells) frameCells[frame] = cells;
        }
      }
    }

    this.target = {
      brush,
      existingId,
      name,
      paletteId: DEFAULT_PIXEL_PALETTE_ID,
      frameCells,
      activeFrame: plan ? baseFrameOf(plan) : SINGLE_FRAME,
      draft,
    };
    this.goTo("canvas");
  }

  // --- mode: thing ---------------------------------------------------------

  /**
   * What an invented thing *is*, on the same screen as its drawing.
   *
   * The second of the two tabs a `custom:` target has. The fields themselves
   * are `editor/thingFields.ts`, shared with nothing else now that the Thing
   * Maker is gone — kept as a module because a form drawn into a scene is
   * easier to place than a form that owns one, and because this file is long
   * enough already.
   */
  private buildThing(): void {
    const target = this.target;
    const draft = target?.draft;
    if (!target || !draft) {
      this.goTo("pick-brush");
      return;
    }

    this.drawTabs(target);
    this.statusText = this.add.text(GAME_WIDTH / 2, 44, "", { fontSize: "12px", color: "#4ade80" }).setOrigin(0.5, 0);

    const fields = drawThingFields({
      scene: this,
      x: 60,
      y: 96,
      draft,
      onChange: (update, redraw) => {
        if (!this.target?.draft) return;
        this.target = { ...this.target, draft: update(this.target.draft) };
        this.saveError = undefined;
        // The form is work too — a name, a sound, what it copies. Cheaper to
        // redo than a drawing, but there is no reason to lose it either.
        this.unsavedWork = true;
        if (redraw) this.rebuild();
      },
      onPreviewSound: (sound) => void this.previewSound(sound),
    });
    this.nameInput = fields.nameInput;

    if (this.saveError) {
      this.add.text(60, fields.bottomY, this.saveError, { fontSize: "12px", color: "#ff9d9d" }).setOrigin(0, 0.5);
    }

    // Save sits on the footer line at the right, exactly where the Draw tab
    // puts it, so it does not move when you change tab. It also cannot be
    // placed under the fields: the block's height depends on the family — an
    // Enemy has a Speed row an Item does not — and at Enemy's height a Save
    // under the fields landed on top of "← Back".
    const save = this.makeSmallButton(GAME_WIDTH - 24 - 60, FOOTER_Y, "Save", () => this.onSave());

    // Deleting a thing deletes the thing, not the drawing — so it belongs on
    // this tab and not beside Save on the canvas. Absent for one that has never
    // been saved: there is nothing to delete, and leaving a draft needs no
    // cleanup.
    if (!this.draftIsNew) {
      new ConfirmButton({
        scene: this,
        x: save.x - 12 - 96,
        y: FOOTER_Y,
        label: "Delete",
        armedLabel: "Delete? Tap again",
        onConfirm: () => void this.deleteThing(draft),
      });
    }

    this.addBackButton(() => this.goTo("pick-brush"), FOOTER_Y - 13);
  }

  /**
   * The tab strip, for an invented thing only.
   *
   * It heads the second left column, above FRAMES, because the two are the
   * same kind of question one level apart: which *view* of this thing am I on,
   * and then which *pose* am I painting. Coarser choice first.
   *
   * It used to sit exactly where FRAMES sits, on the reasoning that a `custom:`
   * id had no frame plan so the slot was free precisely when the tabs needed
   * it. That stopped being true on 2026-09-20, when invented things gained a
   * walk cycle — so the two stack now, which the column has comfortable room
   * for (see the measurement where they are drawn). Anchored at `RAIL_TOP_Y`
   * rather than taking a y, so the strip never moves between the two tabs.
   */
  private drawTabs(target: EditingTarget): void {
    if (!target.draft) return;
    const tabs: { label: string; mode: Mode }[] = [
      { label: TAB_DRAW, mode: "canvas" },
      { label: TAB_THING, mode: "thing" },
    ];
    let x = LEFT_COL2_X;
    for (const tab of tabs) {
      const button = this.makeSmallButton(x, RAIL_TOP_Y + SMALL_BUTTON_H / 2, tab.label, () => {
        if (this.mode === tab.mode) return;
        // Capture before leaving: the canvas holds the only copy of the strokes
        // made since the last rebuild, and switching tab destroys it.
        if (this.mode === "canvas" && this.pixelCanvas) this.target = this.captureActiveFrame();
        this.goTo(tab.mode);
      });
      this.refreshButton(button, this.mode === tab.mode);
      x += button.width + 6;
    }
  }

  private async deleteThing(draft: CustomEntityDef): Promise<void> {
    await removeCustomEntity(draft.id);
    this.customDefs = this.customDefs.filter((def) => def.id !== draft.id);
    this.goTo("pick-brush");
  }

  // --- mode: canvas --------------------------------------------------------

  private buildCanvas(): void {
    const target = this.target;
    if (!target) {
      this.goTo("browse");
      return;
    }

    // --- the footer: one line, everything you *do* to the skin ---------------
    //
    // The whole layout of this mode follows from this row existing (2026-09-05).
    // Before it, four stacked full-width rows — name and Save, the status line,
    // the palette selector, the swatches-and-tools row — held the painting
    // window's top edge at y=132. That is 28% of a 468px scene spent on about
    // 96px of content, with the gaps between rows costing more than the rows.
    //
    // So actions went here, controls went to the side columns, and the drawing
    // got the middle: 320px square to 384px, 44% more area. The columns are free
    // to run *past* the bottom of the canvas down to this line, which is where
    // the height to stack them vertically comes from.
    //
    // Laid out from both ends inwards: Back and the brush name from the left,
    // Save/Redo/Undo from the right (each placed from its own rendered `.width`,
    // right-to-left, since makeSmallButton has no fixed-width rectangle the way
    // EditorUI's header buttons do), the name field centred, and the status text
    // in the gap that leaves.
    // Back to the Things grid, which is where the canvas is entered from. It
    // used to go to the saved-skins list, which was the entry point before the
    // grid became the front door — landing somewhere you did not come from.
    this.addBackButton(() => this.goTo("pick-brush"), FOOTER_Y - 13);
    const footerMidY = FOOTER_Y;
    this.add
      .text(110, footerMidY, `Editing: ${target.brush.label}`, { fontSize: "13px", color: "#a6a6c8" })
      .setOrigin(0, 0.5);

    const saveButton = this.makeSmallButton(GAME_WIDTH - 24 - 60, footerMidY, "Save", () => this.onSave());
    const redoButton = this.makeSmallButton(0, footerMidY, "↷ Redo", () => this.performRedo());
    redoButton.setX(saveButton.x - 8 - redoButton.width);
    const undoButton = this.makeSmallButton(0, footerMidY, "↶ Undo", () => this.performUndo());
    undoButton.setX(redoButton.x - 8 - undoButton.width);

    // Labelled, because without it the field reads as a button: LevelNameInput
    // paints itself in the same `#0f3460` as every button in the app, centres
    // its text and rounds its corners, and here — unlike the Editor's header,
    // which has always had a "Name:" beside it — it sat unlabelled in the middle
    // of a row of actual buttons. The iPad screenshot on 2026-09-11 showed it
    // between "Editing: Ghost" and "↶ Undo" looking exactly like a third
    // control you could press.
    //
    // The neighbouring "Editing: <brush>" stays. It was down as a duplicate of
    // this field and is not one: that is which *brush* the skin is for, this is
    // the skin's own name, and they only coincide while the name is still the
    // default. On a skin called "Blue Ghost" deleting it would lose the only
    // thing on screen saying it is a ghost.
    //
    // **An invented thing has no skin name of its own.** It is one thing with
    // one name, and that name lives on the "What it does" tab where you gave it
    // — showing a second, differently-worded "Grumble Bug 1" here would be two
    // names for one object, and the one the child typed would not be either of
    // them. `onSave` writes the thing's name through as the skin's.
    // The name field and the status line used to sit here, centred. They are in
    // the right rail now (see the NAME group below): at 448 the drawing runs
    // from x=306 to x=754 and from y=10 to y=458, straight through where both
    // of them were. Everything else on this line was always outside that
    // column and so has not moved a pixel — which matters most for Save, whose
    // whole point is being in the same place on both of an invented thing's
    // tabs.

    // Created here, positioned by the rail below — the band it used to live in,
    // between the drawing and the footer, no longer exists.
    //
    // **Wrapped, and that is not decoration.** The longest message it shows,
    // "Copy — saving adds a new skin, the original is untouched", measures about
    // 280px against a 260px rail. It was already too long for the footer's own
    // free space, which is why it was never put there; in a column it simply
    // takes two lines. assertLayoutSound cannot help either way, since this is
    // a label rather than an interactive object.
    this.statusText = this.add
      .text(0, 0, "", { fontSize: "12px", color: "#4ade80", wordWrap: { width: REFERENCE_WIDTH } })
      .setOrigin(0, 0);

    // --- the three regions -------------------------------------------------
    //
    //   left column 1 (x=16)    VIEW, then TOOLS
    //   left column 2 (x=120)   [tabs], FRAMES, the palette chip, its colours
    //   the drawing (x=333)     384x384, dead centre
    //   right rail (x=766)      THIS SKIN
    //
    // The rail used to open with five stacked palette rows, a whole column away
    // from the swatches they fill. They are one group under one chip now (see
    // buildPalettePicker), which is what leaves the rail as short as it looks.
    //
    // Each column is a running y rather than a list of literals, so inserting a
    // control is one line and cannot silently land on top of its neighbour. The
    // right rail keeps the x it always had — GAME_WIDTH - 24 - REFERENCE_WIDTH,
    // set by the reference picker, which is the widest thing in the scene that
    // is not the drawing (see buildReferenceControls).
    const railX = GAME_WIDTH - 24 - REFERENCE_WIDTH;
    let leftY = RAIL_TOP_Y;
    let left2Y = RAIL_TOP_Y;
    let railY = RAIL_TOP_Y;

    // Every cursor above is the **top edge** of the next thing to place, all the
    // way down a column. makeSmallButton takes a middle instead, so its callers
    // add half a button; nothing else has to think about it.
    /** Draws a group's heading and returns the top edge of its first row. */
    const heading = (x: number, y: number, text: string): number => {
      this.add.text(x, y, text.toUpperCase(), { fontSize: "10px", color: "#8a8ab0", fontStyle: "bold" });
      return y + HEADING_GAP;
    };
    /** Closes a stacked group. A stack loop leaves the cursor one whole step
     * past the last row's top, which is 6px below its bottom edge; back up to
     * that edge and add the space between groups. */
    const endGroup = (y: number): number => y - (STACK_STEP - SMALL_BUTTON_H) + GROUP_GAP;

    // --- WHICH PALETTE -------------------------------------------------------
    // "Yours" is offered alongside the presets rather than as a separate
    // control: it *is* a palette, it just fills itself from the colours you
    // used that no preset had (see customPalette.ts). Built fresh here because
    // canvas mode is rebuilt on every frame and palette switch, so it always
    // reflects the latest picks — a cached list would show yesterday's colours.
    //
    // Resolved here but *drawn* further down, with the colours it produces:
    // until 2026-09-20 this was five stacked rows on the right rail, a whole
    // column away from the swatches they fill. One idea, at opposite edges of
    // the screen. It is a dropdown above the swatches now.
    this.customColors = loadCustomColors();
    const yours: PixelPalette = { id: CUSTOM_PALETTE_ID, name: "Yours", colors: this.customColors };
    const paletteChoices = [...PIXEL_PALETTES, yours];
    // The ternary is load-bearing: `findPalette` answers PIXEL_PALETTES[0] for
    // any id it does not know, and it does not know "yours" — so without this,
    // picking your own palette would silently paint from PICO-8.
    const palette = target.paletteId === CUSTOM_PALETTE_ID ? yours : findPalette(target.paletteId);

    // The second left column, top down: the tab strip if this is an invented
    // thing, then FRAMES if it has more than one pose, then COLOURS — each
    // returning where it finished so the next follows it.
    //
    // These used to be alternatives, because an invented thing had no frame
    // plan and the slot was therefore free exactly when the tabs wanted it. As
    // of 2026-09-20 an invented thing has four frames like any other enemy, so
    // both are drawn and they stack. Measured before it was written: tabs plus
    // a four-row strip plus the colour block ends at y=326 against a floor of
    // 421, and the character's own five-row strip already reaches 318 with no
    // tabs at all — so this is 8px taller than something that already ships.
    if (target.draft) {
      this.drawTabs(target);
      left2Y += SMALL_BUTTON_H + GROUP_GAP;
    }
    left2Y = this.buildFrameStrip(target, LEFT_COL2_X, left2Y, heading);

    // --- TOOLS ---------------------------------------------------------------
    // Declared before the swatches below, since a swatch click resumes Paint
    // mode (see setTool inside the swatch handler), same "eyedropper is
    // momentary" reasoning the onColorPicked callback further down uses.
    //
    // A vertical stack in the first left column. It used to be a row
    // right-aligned across the top of the scene, closing on the centred swatch
    // row from the opposite direction — with a measured 4px between them at the
    // widest palette, which is why the labels carried no icons and why
    // skin-erase.spec.ts had a test guarding the gap. In separate columns there
    // is no gap to defend: a sixth tool lengthens this stack and touches
    // nothing. Order reads top-to-bottom as listed.
    const toolButtons: { tool: PixelTool; button: Phaser.GameObjects.Text }[] = [];
    // A ring around the armed tool, so which one is live is a shape and not
    // only a fill colour. Sized and placed by refreshToolHighlight once the
    // buttons exist and have rendered widths.
    const toolRing = this.add
      .rectangle(0, 0, 10, 10)
      .setOrigin(0, 0.5)
      .setStrokeStyle(2, SELECTED_RING_COLOR)
      .setFillStyle()
      .setVisible(false);
    const refreshToolHighlight = (): void => {
      for (const { tool, button } of toolButtons) {
        const active = tool === this.currentTool;
        this.refreshButton(button, active);
        if (!active) continue;
        toolRing.setPosition(button.x - 2, button.y).setSize(button.width + 4, button.height + 4).setVisible(true);
      }
    };
    const setTool = (tool: PixelTool): void => {
      this.currentTool = tool;
      this.pixelCanvas?.setTool(tool);
      refreshToolHighlight();
    };
    // Erase and Pan are both here because a touchscreen can reach neither
    // otherwise: erasing is right-click and panning is the wheel or the middle
    // button, and a finger has none of the three. Listed in the order they read
    // down the column, commonest first.
    const toolSpecs: { tool: PixelTool; label: string }[] = [
      { tool: "paint", label: "Paint" },
      { tool: "erase", label: "Erase" },
      { tool: "fill", label: "Fill" },
      { tool: "eyedropper", label: "Pick" },
      { tool: "pan", label: "Pan" },
    ];
    leftY = heading(LEFT_COL_X, leftY, "Tools");
    for (const { tool, label } of toolSpecs) {
      const button = this.makeSmallButton(
        LEFT_COL_X,
        leftY + SMALL_BUTTON_H / 2,
        label,
        () => setTool(tool),
        () => this.currentTool === tool,
      );
      toolButtons.push({ tool, button });
      leftY += STACK_STEP;
    }
    leftY = endGroup(leftY);
    refreshToolHighlight();

    // --- COLOURS: the palette's colours plus a transparent "eraser" ----------
    //
    // A six-wide grid in the second left column, not the single centred row it
    // used to be. The row was the reason for a lot of measured fiddling — the
    // swatch gap cut from 6 to 4 to buy 20px of clearance against the tool row
    // approaching from the right, and a guard test to keep a sixth tool from
    // landing on top of it. A grid in its own column ends all of that.
    //
    // Six columns because the widest case is bounded and known: every preset
    // palette tops out at 16 colours and MAX_CUSTOM_COLORS caps "Yours" at 16
    // too, so with the transparent swatch it is never more than 17 — three rows
    // of six, 164px wide, comfortably inside this column.
    const swatchSize = 24;
    const swatchGap = 4;
    const swatchStep = swatchSize + swatchGap;
    const SWATCH_COLS = 6;
    const swatchColors: (string | null)[] = [...palette.colors, null];
    // The palette chip heads this group instead of a "COLOUR" label, because it
    // says the same thing and more: these are the colours, and *that* is where
    // they came from. A label above a chip above the swatches would have spent
    // a heading on a word the chip already carries.
    left2Y = this.buildPalettePicker(paletteChoices, palette, left2Y);
    const swatchTop = left2Y;
    let sx = LEFT_COL2_X;
    let sy = swatchTop;
    // A colour the active palette doesn't contain used to be replaced by
    // palette.colors[0] right here — and since canvas mode is rebuilt on every
    // frame and palette switch, sampling a colour off a traced reference and
    // then stepping to the next frame silently lost it. Keep it instead, and
    // put it somewhere it survives (see rememberColor). Only a genuinely unset
    // colour falls back now.
    if (this.currentColor === null) {
      this.currentColor = palette.colors[0] ?? "#ffffff";
    } else if (!palette.colors.includes(this.currentColor)) {
      this.rememberColor(this.currentColor);
    }
    const swatchNodes: { color: string | null; bg: Phaser.GameObjects.Rectangle }[] = [];
    const refreshSwatchHighlight = (): void => {
      for (const node of swatchNodes) {
        const selected = node.color === this.currentColor;
        node.bg.setStrokeStyle(selected ? 3 : 1, selected ? 0xffeb3b : 0x000000, selected ? 1 : 0.4);
      }
    };
    for (const color of swatchColors) {
      const bg = this.add
        .rectangle(sx, sy, swatchSize, swatchSize, color ? Phaser.Display.Color.HexStringToColor(color).color : 0x333333)
        .setOrigin(0, 0)
        .setStrokeStyle(1, 0x000000, 0.4)
        // Taps land on the whole cell, not just the 24px of paint. This scene
        // was the only interactive one that never adopted ui/touchTarget.ts, and
        // it is the one a child spends longest on placing single pixels: on a
        // phone held sideways a swatch met a thumb at 19.3 CSS px, under half
        // the 44px guideline.
        //
        // The cell is the ceiling and this does not reach the guideline —
        // `hitRectFor` caps at the cell on purpose, because a hit area wider
        // than its pitch would sit on its neighbour's and a tap aimed at red
        // would pick orange, which is worse than a small target. Reaching 44
        // needs a 55px cell, and six columns of those are 328px against the
        // ~213px this column has. Recorded rather than designed around, exactly
        // as the palette brushes' own 0.6px shortfall is.
        .setInteractive(
          new Phaser.Geom.Rectangle(
            ...cellHitArgs({ width: swatchSize, height: swatchSize }, { width: swatchStep, height: swatchStep }),
          ),
          Phaser.Geom.Rectangle.Contains,
        )
        // Named so tests can find these without guessing from geometry — see
        // SHADE_STEP_NAME's note below.
        .setName(PALETTE_SWATCH_NAME);
      bg.input!.cursor = "pointer";
      if (!color) {
        this.add.text(sx + swatchSize / 2, sy + swatchSize / 2, "✕", { fontSize: "13px", color: "#ffffff" }).setOrigin(0.5);
      }
      bg.on("pointerdown", () => {
        this.currentColor = color;
        this.pixelCanvas?.setCurrentColor(color);
        this.refreshShadeRamp?.();
        // Eyedropper auto-reverts — it's a momentary "sample and get back to
        // work" gesture, so picking a color instead of clicking the canvas
        // still counts as "done sampling." So does Erase, but only for a real
        // color: reaching for red while erasing means you want to draw in red.
        // Reaching for the transparent ✕ does not — it would swap the
        // highlighted tool out from under you for no change in behaviour,
        // since Paint with no color erases anyway.
        //
        // Fill is the opposite of both: a deliberate, sticky mode (fill one
        // region, pick a different color, fill another, repeat) — forcing it
        // back to Paint on every color change would silently break that
        // workflow before a fill click ever lands (a real bug caught in
        // testing: Fill -> pick a color -> click the canvas only ever painted
        // one cell, because this handler had already switched the tool back to
        // Paint out from under the click).
        if (this.currentTool === "eyedropper" || (this.currentTool === "erase" && color !== null)) setTool("paint");
        refreshSwatchHighlight();
      });
      swatchNodes.push({ color, bg });
      sx += swatchStep;
      if (sx >= LEFT_COL2_X + SWATCH_COLS * swatchStep) {
        sx = LEFT_COL2_X;
        sy += swatchStep;
      }
    }
    refreshSwatchHighlight();
    // One row past whichever row the last swatch landed on — `sx` back at the
    // column's left edge means the loop already wrapped and `sy` is that row.
    left2Y = (sx === LEFT_COL2_X ? sy : sy + swatchStep) - swatchGap + GROUP_GAP;

    // "Yours" starts empty, and an empty grid is indistinguishable from a broken
    // one — say what fills it instead. Below the swatches rather than beside
    // them: with no colours the grid *is* the single transparent swatch, and
    // this column is not wide enough to put a sentence next to it.
    //
    // Its own height is added to the column, which is the whole reason it is
    // placed here rather than with the swatches: an empty palette leaves the
    // grid one row tall, and a two-line hint hanging off the bottom of a
    // one-row grid ran straight through the SHADES heading below. Not caught by
    // assertLayoutSound — it only compares *interactive* text, and this is a
    // label — so it took reading a screenshot.
    if (palette.colors.length === 0) {
      const hint = this.add
        .text(LEFT_COL2_X, left2Y - GROUP_GAP + 4, "Colours you\npick land here", {
          fontSize: "11px",
          color: "#8a8ab0",
          lineSpacing: 2,
        })
        .setOrigin(0, 0);
      left2Y = hint.y + hint.height + GROUP_GAP;
    }

    // --- SHADES: one step darker and one step lighter than the selected colour,
    // directly under the swatches it derives from.
    //
    // Deliberately a ramp for the *selected* colour rather than a darker and
    // lighter row stacked around every swatch. Shading only ever needs the
    // neighbours of the colour in your hand, and three swatches say that as well
    // as thirty-two do while leaving this column short enough to hold FRAMES
    // above it.
    const rampSize = 24;
    const rampGap = 4;
    const rampX = LEFT_COL2_X;
    // No heading of its own since 2026-09-12: the ramp is three more swatches
    // of the colour already selected, sitting directly beneath the grid it
    // derives from, and each one is marked "−" or "+". A "SHADES" label above
    // them was a fifth of a heading per control.
    // `left2Y` already carries one GROUP_GAP out of the swatch loop, so adding
    // another here pushed the ramp away from the grid it belongs to — which is
    // the opposite of what dropping its heading was for.
    const rampY = left2Y;
    const rampNodes: { bg: Phaser.GameObjects.Rectangle; label: Phaser.GameObjects.Text }[] = [];
    for (let i = 0; i < 3; i++) {
      const x = rampX + i * (rampSize + rampGap);
      const bg = this.add
        .rectangle(x, rampY, rampSize, rampSize, 0x333333)
        .setOrigin(0, 0)
        .setStrokeStyle(1, 0x000000, 0.4)
        // Same cell-capped target as the palette swatches above — these are the
        // same 24px art on the same pitch, and are if anything tapped more
        // often, since shading is one press per step.
        .setInteractive(
          new Phaser.Geom.Rectangle(
            ...cellHitArgs({ width: rampSize, height: rampSize }, { width: rampSize + rampGap, height: rampSize + rampGap }),
          ),
          Phaser.Geom.Rectangle.Contains,
        )
        .setName(SHADE_STEP_NAME);
      bg.input!.cursor = "pointer";
      const label = this.add
        .text(x + rampSize / 2, rampY + rampSize / 2, "", { fontSize: "11px", color: "#ffffff" })
        .setOrigin(0.5);
      rampNodes.push({ bg, label });
    }
    this.refreshShadeRamp = (): void => {
      const ramp = this.currentColor ? shadeRamp(this.currentColor) : { darker: null, base: null, lighter: null };
      // Middle is always the colour itself, so the ramp reads as "darker · this
      // · lighter" rather than two mystery swatches.
      const steps: (string | null)[] = [ramp.darker, ramp.base, ramp.lighter];
      const marks = ["−", "", "+"];
      rampNodes.forEach(({ bg, label }, i) => {
        const color = steps[i];
        // A step that would do nothing (black cannot darken) is hidden rather
        // than shown as a duplicate that ignores clicks.
        bg.setVisible(color !== null);
        label.setVisible(color !== null && i !== 1);
        if (color === null) return;
        bg.setFillStyle(Phaser.Display.Color.HexStringToColor(color).color);
        bg.setStrokeStyle(i === 1 ? 3 : 1, i === 1 ? 0xffeb3b : 0x000000, i === 1 ? 1 : 0.4);
        label.setText(marks[i]);
      });
    };
    rampNodes.forEach(({ bg }, i) => {
      bg.on("pointerdown", () => {
        const ramp = this.currentColor ? shadeRamp(this.currentColor) : null;
        const picked = ramp ? [ramp.darker, ramp.base, ramp.lighter][i] : null;
        if (picked === null) return;
        this.currentColor = picked;
        this.pixelCanvas?.setCurrentColor(picked);
        // A shade step is off-palette by construction — this is the other half
        // of what "Yours" is for.
        if (!palette.colors.includes(picked)) this.rememberColor(picked);
        refreshSwatchHighlight();
        this.refreshShadeRamp?.();
      });
    });
    this.refreshShadeRamp();

    // --- the painting window itself. Fixed size and position: at fit zoom the
    // drawing fills it exactly, and zooming in grows the drawing inside it
    // rather than the window (see canvasZoom.ts for why the old grow-the-canvas
    // model could never exceed a 1.6x range in a 468px-tall scene). ---
    const canvasRect: GameRect = {
      x: CANVAS_LEFT_X,
      y: CANVAS_TOP_Y,
      width: VIEWPORT_SIZE,
      height: VIEWPORT_SIZE,
    };
    this.pixelCanvas = new PixelCanvasOverlay({
      scene: this,
      viewport: canvasRect,
      initialCells: target.frameCells[target.activeFrame],
      onPaint: () => {
        /* live strokes need no per-cell UI feedback beyond the canvas's own
         * redraw — but they are the work this scene can lose, so this is where
         * "there is something worth rescuing" becomes true. */
        this.unsavedWork = true;
      },
      onColorPicked: (picked) => {
        // Eyedropper is momentary — sampling a color resumes Paint with
        // it immediately rather than requiring a manual switch back, same
        // "pick a color, keep working" flow every other pixel-art tool
        // gives this gesture.
        this.currentColor = picked;
        // The eyedropper is where off-palette colours come from — a traced
        // reference is a photograph, not a 16-colour palette.
        if (picked !== null && !palette.colors.includes(picked)) this.rememberColor(picked);
        refreshSwatchHighlight();
        this.refreshShadeRamp?.();
        setTool("paint");
      },
      gridSize: gridSizeFor(target.brush.id),
      initialView: this.view,
      // Fires for the wheel and drag gestures too, not just the buttons, so the
      // readout can never disagree with what is on screen.
      onViewChange: (view) => {
        this.view = view;
        this.zoomReadout?.setText(formatZoom(view.zoomIndex));
      },
    });
    this.pixelCanvas.setCurrentColor(this.currentColor);
    this.pixelCanvas.setTool(this.currentTool);
    this.pixelCanvas.setMirrorX(this.mirrorEnabled);
    this.pixelCanvas.setGridVisible(this.gridVisible);
    // The canvas is thrown away and rebuilt on every frame and palette switch,
    // so the reference has to be re-applied rather than set once.
    this.pixelCanvas.setReferenceImage(this.referenceDataUrl);

    // --- the rest of TOOLS: looking at the drawing --------------------------
    // Built here rather than up with the painting tools because these buttons
    // all reach into `this.pixelCanvas`, which only exists from the line above;
    // `leftY` has carried the column's position down to meet them.
    //
    // Under the same heading since 2026-09-12. "View" was a second label on the
    // same column for four more buttons, and the distinction it drew — tools
    // that change the drawing versus tools that change your view of it — is one
    // a child has no reason to care about while looking for the zoom.
    this.makeSmallButton(LEFT_COL_X, leftY + SMALL_BUTTON_H / 2, "＋ Zoom", () => this.adjustZoom(1));
    leftY += STACK_STEP;
    this.makeSmallButton(LEFT_COL_X, leftY + SMALL_BUTTON_H / 2, "－ Zoom", () => this.adjustZoom(-1));
    leftY += STACK_STEP;
    this.makeSmallButton(LEFT_COL_X, leftY + SMALL_BUTTON_H / 2, "Fit", () => {
      this.pixelCanvas?.fitToViewport();
    });
    leftY += STACK_STEP;
    const gridButton = this.makeSmallButton(
      LEFT_COL_X,
      leftY + SMALL_BUTTON_H / 2,
      this.gridVisible ? "Grid: On" : "Grid: Off",
      () => {
        this.gridVisible = !this.gridVisible;
        this.pixelCanvas?.setGridVisible(this.gridVisible);
        gridButton.setText(this.gridVisible ? "Grid: On" : "Grid: Off");
        this.refreshButton(gridButton, this.gridVisible);
      },
      () => this.gridVisible,
    );
    leftY += STACK_STEP;
    // Where you are on the ladder, in plain multiples of "the whole sprite" —
    // without it, three clicks of Zoom + and three of Zoom − are indistinguishable
    // from having done nothing.
    this.zoomReadout = this.add
      .text(LEFT_COL_X, leftY + 2, formatZoom(this.view.zoomIndex), { fontSize: "13px", color: "#ffffff" })
      .setOrigin(0, 0);
    // The gestures the buttons above have no equivalent for, kept at the foot
    // of the group they belong to rather than floating mid-column.
    //
    // Only where they are true. There is no Ctrl key on a tablet and "scroll"
    // is not a gesture a finger makes, so on touch this was two lines of
    // instructions for controls that do not exist — printed unconditionally
    // since the day it was written, and plainly visible in the first iPad
    // screenshot anyone took (2026-09-11). Pan and zoom are reachable there by
    // the Pan tool and the Zoom buttons directly above.
    if (hasFinePointer()) {
      this.add.text(LEFT_COL_X, leftY + 22, "Scroll to pan", { fontSize: "10px", color: "#8a8ab0" });
      this.add.text(LEFT_COL_X, leftY + 36, "Ctrl+scroll zooms", { fontSize: "10px", color: "#8a8ab0" });
    }

    // --- DRAWING, REFERENCE, THIS SKIN — continuing the right rail under
    // PALETTE. One left edge for the whole rail: the reference picker is the
    // widest thing in it (260px — its dropdown labels need the room, see
    // buildReferenceControls) and has to end at the right margin, so its left
    // edge is what everything else aligns to; three different x values read as
    // ragged rather than as a column.
    // One heading for the rest of the rail, where there were three.
    //
    // "Drawing" held two buttons, "Reference" held two, and "This skin" held
    // one — three labels to name five controls, each costing a heading plus its
    // 18px gap in the column this file already calls the tight one ("PALETTE
    // (5 rows), DRAWING, REFERENCE and THIS SKIN have to finish above the
    // footer at y=421, and at 22/16 the last button ended at 426, measurably on
    // top of Undo"). Merging them buys back about 60px there, which is the
    // difference between a column that fits and one that only just does.
    //
    // They also all say the same thing: every one of these acts on the skin
    // currently open. Mirror and Clear draw on it, the reference is traced into
    // it, "Set as default" is about it.
    // --- NAME ----------------------------------------------------------------
    //
    // Moved off the footer on 2026-09-24, because at 448 the drawing runs
    // through where it used to sit. The rail is the right home for it rather
    // than merely a free one: this is what the skin is *called*, and everything
    // under the heading below acts on that same skin. It also reads better
    // first — "Ghost 1" names the thing, then come the five things you can do
    // to it.
    //
    // **An invented thing has no skin name of its own.** It is one thing with
    // one name, and that name lives on the "What it does" tab where you gave
    // it; a second, differently-worded "Grumble Bug 1" here would be two names
    // for one object, and the one the child typed would be neither. `onSave`
    // writes the thing's name through as the skin's.
    //
    // The neighbouring "Editing: <brush>" on the footer stays where it is and
    // is not a duplicate of this: that is which *brush* the skin is for, this
    // is the skin's own name, and they coincide only while the name is still
    // the default. On a skin called "Blue Ghost", losing it would take away the
    // only thing on screen saying it is a ghost.
    if (!target.draft) {
      railY = heading(railX, railY, "Name");
      // Reuses LevelNameInput rather than a second DOM input of its own: that
      // class carries the capture-phase blur that makes clicking Save commit an
      // in-progress edit (rather than saving the previous name), and the keydown
      // stopPropagation that stops a space in a name reaching Phaser's
      // shortcuts. Both were found the hard way; a copy would lose them.
      this.nameInput = new LevelNameInput(
        this,
        { x: railX, y: railY, width: REFERENCE_WIDTH, height: SMALL_BUTTON_H },
        target.name,
        (value) => {
          if (this.target) this.target.name = value;
        },
        { fallback: target.name, placeholder: "Skin name" },
      );
      railY += STACK_STEP + GROUP_GAP;
    }

    // Bottom-anchored, just above the Undo/Redo/Save line at y=421, so the
    // message about saving sits next to the button that causes it — and so a
    // two-line message grows upward into the rail's empty middle instead of
    // down onto the buttons. See statusText's own note for why it wraps.
    this.statusText.setPosition(railX, 404).setOrigin(0, 1);

    railY = heading(railX, railY, "This skin");
    const mirrorButton = this.makeSmallButton(
      railX,
      railY + SMALL_BUTTON_H / 2,
      this.mirrorEnabled ? "Mirror: On" : "Mirror: Off",
      () => {
        this.mirrorEnabled = !this.mirrorEnabled;
        this.pixelCanvas?.setMirrorX(this.mirrorEnabled);
        mirrorButton.setText(this.mirrorEnabled ? "Mirror: On" : "Mirror: Off");
        this.refreshButton(mirrorButton, this.mirrorEnabled);
      },
      () => this.mirrorEnabled,
    );
    railY += STACK_STEP;
    // Clear (two-tap confirm, same shape as EditorUI's Clear/Delete Area)
    this.clearButton = this.makeSmallButton(railX, railY + SMALL_BUTTON_H / 2, "Clear", () => this.onClearClicked());
    railY += STACK_STEP;

    // The reference controls carry their own meaning in their labels — the
    // picker reads "Trace: None ▾" and the button "Trace in" — so they needed a
    // heading saying "Reference" above them least of all.
    this.buildReferenceControls(target, railY + 13);
    railY += STACK_STEP * 2;

    // "Set as default" lives here as well as in the level editor because the
    // player character is only reachable from this scene — it is deliberately
    // not a Palette brush (see CHARACTER_BRUSH), so it has no picker over
    // there, and without this a painted character could be saved and never
    // worn by anything. Two-tap confirmed, same as Clear, since it reaches
    // every level that hasn't chosen for itself.
    //
    // Not offered for an invented thing. A default is "which of this brush's
    // skins do levels that have not chosen wear" — and an invented thing has
    // exactly one skin, adopted as its default the moment it is first saved
    // (`adoptsFirstSkin`). The button would be asking a question with one
    // answer, already given.
    if (target.draft) return;
    this.defaultButton = this.makeSmallButton(railX, railY + SMALL_BUTTON_H / 2, "Set as default", () =>
      this.onSetDefaultClicked(),
    );
  }

  /** Makes the skin currently open the library default for its brush — see
   * skinStorage.setActiveSkin, the only thing that moves a default. Requires a
   * save first: an unsaved drawing has no library entry to point at. */
  private onSetDefaultClicked(): void {
    if (!this.target || !this.defaultButton) return;
    if (!this.target.existingId) {
      this.statusText?.setText("Save it first, then it can become the default").setColor("#ffeb3b");
      return;
    }
    if (!this.defaultArmed) {
      this.defaultArmed = true;
      this.defaultButton.setText("For every level?").setStyle({ backgroundColor: "#aa3333" });
      this.defaultArmTimer = this.time.delayedCall(ARM_TIMEOUT_MS, () => {
        this.defaultArmed = false;
        this.defaultButton?.setText("Set as default").setStyle({ backgroundColor: BUTTON_COLOR });
      });
      return;
    }
    this.defaultArmTimer?.remove(false);
    this.defaultArmed = false;
    this.defaultButton.setText("Set as default").setStyle({ backgroundColor: BUTTON_COLOR });
    const { brush, existingId } = this.target;
    void setActiveSkin(brush.id, existingId)
      .then(() => this.statusText?.setText(`${brush.label}: default set for every level`).setColor("#4ade80"))
      .catch((err: unknown) => {
        console.error("Setting the default skin failed:", err);
        this.statusText?.setText("Couldn't set that default").setColor("#ff6666");
      });
  }

  /** One step on the zoom ladder, about the middle of the window. Pure CSS
   * inside PixelCanvasOverlay — no scene rebuild, so it can't disturb the
   * undo/redo history or drop an in-progress stroke the way routing this
   * through goTo("canvas") (like the palette switcher does) would. `this.view`
   * is updated by the overlay's own onViewChange rather than here, so the
   * persisted copy reflects the *clamped* result and matches what the wheel and
   * drag gestures produce. */
  private adjustZoom(delta: number): void {
    this.pixelCanvas?.zoomBy(delta);
  }

  private onClearClicked(): void {
    if (!this.clearButton) return;
    if (this.clearArmed) {
      this.clearArmTimer?.remove(false);
      this.clearArmed = false;
      this.clearButton.setText("Clear").setStyle({ backgroundColor: BUTTON_COLOR });
      this.pixelCanvas?.clearAll();
      return;
    }
    this.clearArmed = true;
    this.clearButton.setText("Clear?").setStyle({ backgroundColor: "#aa3333" });
    this.clearArmTimer = this.time.delayedCall(ARM_TIMEOUT_MS, () => {
      this.clearArmed = false;
      this.clearButton?.setText("Clear").setStyle({ backgroundColor: BUTTON_COLOR });
    });
  }

  /**
   * A square thumbnail of a palette's own colours, for its row in the dropdown.
   *
   * **The thumbnail is what pays for the dropdown.** Five always-visible rows
   * became one chip, which trades seeing every choice for a click — a plain
   * loss unless the menu shows something the list never did. The old rows were
   * names alone, so "DawnBringer 16" told you nothing about what you were
   * choosing. These show the actual colours.
   *
   * Square, and a grid rather than a strip, because AssetPickerMenu draws every
   * tile with `setDisplaySize(itemSize, itemSize)` — sixteen colours in a row
   * squashed to 30px would be sixteen two-pixel smears.
   *
   * **Keyed by content, not by id.** "Yours" changes the moment you sample a
   * colour (see rememberColor), so `palette-thumb-yours` would be a cache of
   * whatever it held the first time this scene opened, shown ever after. Keying
   * by the colours themselves means a changed palette is simply a different
   * texture, and `exists` keeps each one generated once.
   */

  /**
   * The palette chip, and the colours it chooses between.
   *
   * Returns the top edge of the next thing in the column, like `heading` did
   * before it — it stands in for that heading rather than sitting above one.
   *
   * Two AssetPickerMenus now share this screen, so each closes the other on
   * open: two dropdowns hanging open at once would overlap, and the second
   * would take clicks meant for the first. EditorUI does the same for its three.
   */
  private buildPalettePicker(choices: PixelPalette[], active: PixelPalette, y: number): number {
    // Clear of the canvas's left edge at 333, with the column's own margin.
    const width = 190;
    const height = 26;

    this.palettePicker = new AssetPickerMenu({
      scene: this,
      trigger: { x: LEFT_COL2_X, y, width, height },
      // Two across: one column made the panel tall enough to run off the
      // bottom of a screen this chip already sits low on, and three left
      // "DawnBringer 16" wrapping to three lines in a 60px cell.
      columns: 2,
      itemSize: 30,
      triggerDepth: 10,
      dropdownDepth: 20,
      onToggleOpen: (open) => {
        if (open) this.referencePicker?.close();
      },
      onSelect: (id) => this.selectPalette(id),
    });
    this.palettePicker.setTriggerLabel(`Palette: ${active.name} ▾`);
    this.palettePicker.setItems(
      choices.map((p) => ({ id: p.id, label: p.name, textureKey: paletteThumbnail(this, p) })),
      active.id,
    );
    return y + height + GROUP_GAP;
  }

  /**
   * Switches palette, keeping whatever is on the canvas.
   *
   * `captureActiveFrame` first, and that is the whole reason this is not a
   * one-liner: canvas mode is rebuilt on palette switch, and rebuilding reloads
   * the frame's *original* cells — so without folding the live drawing back in,
   * changing palette halfway through would throw away every stroke since the
   * last frame change. Inherited verbatim from the row handler this replaced.
   */
  private selectPalette(id: string): void {
    if (!this.target || !this.pixelCanvas || id === this.target.paletteId) return;
    this.target = { ...this.captureActiveFrame(), paletteId: id };
    this.goTo("canvas");
  }

  /**
   * The tracing controls: a picker of everything available to trace, and a
   * button that stamps the chosen one in as a starting point.
   *
   * Reuses AssetPickerMenu — the same trigger-plus-thumbnail-grid the level
   * editor already uses for skins, backgrounds and music — so this needs no
   * new UI vocabulary and behaves exactly like the pickers next door.
   */
  private buildReferenceControls(target: EditingTarget, y: number): void {
    // Wide enough that four tiles' labels ("Grampa walk1") don't run into each
    // other, and far enough left to clear the canvas's own right edge at every
    // zoom level. A narrow trigger was tried first: the dropdown inherits the
    // trigger's width, so its labels collided and its rows ran off the bottom.
    const width = REFERENCE_WIDTH;
    const x = GAME_WIDTH - 24 - width;

    this.referencePicker = new AssetPickerMenu({
      scene: this,
      trigger: { x, y: y - 13, width, height: 26 },
      columns: 4,
      itemSize: 30,
      triggerDepth: 10,
      dropdownDepth: 20,
      // The other half of the pair — see buildPalettePicker. Both directions,
      // or opening this one while the palette menu is down leaves two panels
      // overlapping and the click going to whichever drew last.
      onToggleOpen: (open) => {
        if (open) this.palettePicker?.close();
      },
      onSelect: (id) => void this.selectReference(id),
    });
    this.setReferenceLabel();

    // Resolved when the dropdown is built rather than up front: the saved-skin
    // half needs a Drive read, and canvas mode is rebuilt on every frame and
    // palette switch.
    void this.refreshReferenceItems();

    const traceButton = this.makeSmallButton(x, y + 32, "Trace in", () => void this.traceReferenceIn(target));

    // Bringing in a whole drawing from Sprite Studio sits beside Trace in
    // because it does the same kind of thing — fills the canvas from outside,
    // still to be saved — only for every frame at once. On the same row, and
    // meant to stay inside the rail's REFERENCE_WIDTH, so the rail gains no
    // row. The click itself lands on the file input laid over the
    // button (FileInputOverlay), which is what lets a phone or iPad open its
    // file picker; the Text's own handler is a no-op for that reason.
    const studioX = x + traceButton.width + 8;
    const studioButton = this.makeSmallButton(studioX, y + 32, "Sprite Studio", () => undefined);
    this.studioInput = new FileInputOverlay(
      this,
      { x: studioX, y: y + 32 - studioButton.height / 2, width: studioButton.width, height: studioButton.height },
      ".png,.json,image/png,application/json",
      (_first, files) => void this.importFromStudio(files),
      (hovering) => studioButton.setStyle({ backgroundColor: hovering ? BUTTON_HOVER_COLOR : BUTTON_COLOR }),
      true,
    );
  }

  /**
   * Fills this skin's frames from a Sprite Studio export: its sheet PNG and
   * frames JSON, picked together. Where each frame goes is decided by
   * planStudioImport (unit-tested); this only reads the files, cuts the
   * frames out and hands them to the canvas.
   *
   * Like Trace in, it changes the canvas and nothing else — no save happens
   * here, and the status line says a Save is still needed. That keeps the
   * one path that writes to Drive (onSave) the only one, with its failure
   * handling, instead of adding a second.
   */
  private async importFromStudio(files: readonly File[]): Promise<void> {
    const target = this.target;
    if (!target || !this.pixelCanvas) return;
    const jsonFile = files.find((file) => /\.json$/i.test(file.name) || file.type === "application/json");
    const pngFile = files.find((file) => /\.png$/i.test(file.name) || file.type === "image/png");
    if (!jsonFile || !pngFile) {
      this.statusText?.setText("Pick both files Sprite Studio exported: the .png and the .json").setColor("#ffeb3b");
      return;
    }
    const build = this.buildId;
    try {
      const sheet = readSheet(await jsonFile.text());
      const image = await createImageBitmap(pngFile);
      const gridSize = gridSizeFor(target.brush.id);
      const plan = planStudioImport(sheet, framePlanFor(target.brush.id), SINGLE_FRAME);
      const imported: Record<string, (string | null)[]> = {};
      for (const { slot, rect } of plan.slots) {
        // Shrunk by the export's pixel size with smoothing off first, so a 3x
        // export comes back as its own pixels — see studioScaleDown.
        const factor = studioScaleDown(rect, gridSize);
        const frame = document.createElement("canvas");
        frame.width = rect.w / factor;
        frame.height = rect.h / factor;
        const ctx = frame.getContext("2d");
        if (!ctx) throw new Error("2D canvas context unavailable");
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(image, rect.x, rect.y, rect.w, rect.h, 0, 0, frame.width, frame.height);
        imported[slot] = await cellsFromImageFitted(frame.toDataURL("image/png"), gridSize);
      }
      image.close();
      // The screen may have moved on while the files were read — the same
      // staleness guard refreshReferenceItems uses.
      if (build !== this.buildId || this.mode !== "canvas" || this.target?.brush.id !== target.brush.id) return;
      if (plan.slots.length > 0) {
        const current = this.captureActiveFrame();
        this.target = { ...current, frameCells: { ...current.frameCells, ...imported } };
        this.goTo("canvas");
      }
      this.statusText?.setText(studioImportSummary(plan)).setColor(plan.slots.length > 0 ? "#4ade80" : "#ffeb3b");
    } catch (err) {
      console.error("Couldn't bring in that Sprite Studio sheet:", err);
      // readSheet's messages are written for people ("That file has no
      // frames..."), so they are shown as they are.
      this.statusText?.setText(err instanceof Error ? err.message : "Couldn't read that sheet").setColor("#ff6666");
    }
  }

  private setReferenceLabel(): void {
    const source = this.referenceSources.find((candidate) => candidate.id === this.referenceId);
    this.referencePicker?.setTriggerLabel(`Trace: ${source?.label ?? "None"} ▾`);
  }

  /** Built-in art first, then every saved pixel skin. Thumbnails for the
   * built-ins are their own already-loaded textures; saved skins reuse
   * resolveSkinThumbnails, exactly as the browse list does. */
  private async refreshReferenceItems(): Promise<void> {
    // Same reason as buildBrowse's: `this.mode === "canvas"` is true again
    // after canvas → browse → canvas, and this list is built for one specific
    // brush, so a stale chain would offer the *previous* character's traces.
    const build = this.buildId;
    const sources: ReferenceSource[] = [...builtInReferenceSources(this.target?.brush.id)];
    try {
      const saved = await listPixelSkins();
      const thumbsByBrush = new Map<string, Awaited<ReturnType<typeof resolveSkinThumbnails>>>();
      for (const brushId of new Set(saved.map((entry) => entry.brushId))) {
        thumbsByBrush.set(brushId, await resolveSkinThumbnails(this, brushId));
      }
      for (const { brushId, asset } of saved) {
        const textureKey = thumbsByBrush.get(brushId)?.find((thumb) => thumb.id === asset.id)?.textureKey;
        if (!textureKey) continue;
        // The skin's own name, not "Ghost skin" for every one of them — a
        // trace list of three identical labels is no more use than a browse
        // list of three identical rows was.
        const brushLabel = skinTargets(this.customDefs).find((brush) => brush.id === brushId)?.label ?? brushId;
        sources.push({
          id: skinReferenceId(brushId, asset.id),
          label: displaySkinName(asset, brushLabel),
          textureKey,
          kind: "skin",
        });
      }
    } catch (err) {
      // The built-in half still works offline, which is the half that matters
      // most, so this degrades rather than failing the whole picker.
      console.error("Couldn't list saved skins for tracing:", err);
    }
    if (build !== this.buildId) return;

    this.referenceSources = sources;
    const items: AssetPickerItem[] = [
      { id: NO_REFERENCE_ID, label: "None", textureKey: "marker-spawn" },
      ...sources.map((source) => ({ id: source.id, label: source.label, textureKey: source.textureKey })),
    ];
    this.referencePicker?.setItems(items, this.referenceId);
    this.setReferenceLabel();
  }

  /** Resolves a picked source to a data URL and shows it under the canvas. */
  private async selectReference(id: string): Promise<void> {
    this.referenceId = id;
    this.referenceDataUrl = await this.resolveReferenceDataUrl(id);
    this.pixelCanvas?.setReferenceImage(this.referenceDataUrl);
    this.setReferenceLabel();
    this.referencePicker?.setItems(
      [
        { id: NO_REFERENCE_ID, label: "None", textureKey: "marker-spawn" },
        ...this.referenceSources.map((s) => ({ id: s.id, label: s.label, textureKey: s.textureKey })),
      ],
      this.referenceId,
    );
  }

  private async resolveReferenceDataUrl(id: string): Promise<string | null> {
    const parsed = parseReferenceId(id);
    if (!parsed) return null;
    if (parsed.kind === "builtin") {
      // Phaser can hand back a data URL for any loaded texture, which is what
      // makes the built-in art usable here at all — verified against the real
      // frames before this was built on.
      return this.textures.exists(parsed.parts[0]) ? this.textures.getBase64(parsed.parts[0]) : null;
    }
    const [brushId, assetId] = parsed.parts;
    const skins = await loadCustomSkins();
    const asset = skins[brushId]?.items.find((item) => item.id === assetId);
    return asset?.imageData ?? null;
  }

  private async traceReferenceIn(target: EditingTarget): Promise<void> {
    if (!this.referenceDataUrl || !this.pixelCanvas) {
      this.statusText?.setText("Pick something to trace first").setColor("#ffeb3b");
      return;
    }
    try {
      // Fitted, not stretched: the built-in art isn't square (29x48 for
      // Grampa's idle), so a plain scale-to-fill would distort what you traced
      // relative to what the reference layer showed you.
      const cells = await cellsFromImageFitted(this.referenceDataUrl, gridSizeFor(target.brush.id));
      if (this.mode !== "canvas") return;
      this.pixelCanvas.stampCells(cells);
      this.statusText?.setText("Traced in — Undo to take it back").setColor("#4ade80");
    } catch (err) {
      console.error("Couldn't trace that reference in:", err);
      this.statusText?.setText("Couldn't trace that in").setColor("#ff6666");
    }
  }

  /**
   * One button per frame for an animated target, heading the left column it
   * shares with the colours. A painted frame is filled and labelled plainly; an
   * unpainted one is dimmed and marked with a dot, so "which poses have I
   * actually done" is answerable at a glance rather than by clicking through
   * all five.
   *
   * Nothing at all for a single-frame skin — no strip, no heading, and the
   * colours below simply start higher, so an ordinary coin skin loses no room.
   *
   * Returns where the column has reached, so the caller can carry on beneath it
   * without knowing whether anything was drawn.
   */
  /**
   * "Pose: Walk ▾" — the character's seven frame groups as a dropdown.
   *
   * The same AssetPickerMenu the palette and trace pickers already use, so a
   * child who has met one has met all three. Thumbnails are Grampa's own
   * shipped pose for each state (`frameFor`), which is the one picture
   * guaranteed to exist whatever this skin has painted so far — a pose is
   * chosen by looking at it rather than by reading a word.
   */
  private buildPoseSelector(
    active: FrameGroup,
    groups: readonly FrameGroup[],
    x: number,
    y: number,
    width: number,
  ): number {
    const height = SMALL_BUTTON_H;
    this.posePicker = new AssetPickerMenu({
      scene: this,
      trigger: { x, y, width, height },
      columns: 2,
      itemSize: 30,
      triggerDepth: 10,
      dropdownDepth: 20,
      onToggleOpen: (open) => {
        if (open) {
          this.palettePicker?.close();
          this.referencePicker?.close();
        }
      },
      onSelect: (id) => this.selectPose(id),
    });
    this.posePicker.setTriggerLabel(`Pose: ${poseLabel(active.state)} ▾`);
    this.posePicker.setItems(
      groups.map((group) => ({
        id: group.state,
        label: poseLabel(group.state),
        textureKey: frameFor(group.state as CharacterSituation, 0),
      })),
      active.state,
    );
    return y + height + 6;
  }

  private buildFrameStrip(
    target: EditingTarget,
    x: number,
    top: number,
    heading: (x: number, y: number, text: string) => number,
  ): number {
    const plan = framePlanFor(target.brush.id);
    if (!plan) return top;

    const buttonWidth = 96;
    const rowHeight = 30;
    const groups = frameGroupsFor(plan);

    // Which pose is being painted, *derived* from the active slot rather than
    // stored beside it. One source of truth, and it costs nothing: switching
    // frame already rebuilds this whole column, so there is no second thing to
    // keep in step. CLAUDE.md's "derive, don't store" applied to a selection.
    const group = groups.find((candidate) => target.activeFrame.startsWith(`${candidate.state}.`)) ?? groups[0];

    let y = heading(x, top, groups.length > 1 ? "Pose" : "Frames");
    if (groups.length > 1 && group) y = this.buildPoseSelector(group, groups, x, y, buttonWidth);

    // An enemy's one unnamed cycle has no pose to pick, so `names` is simply
    // its four frames and the strip below is unchanged from before groups
    // existed — which is what keeps every invented-thing test passing as-is.
    const names = group ? group.frames : plan.frames;

    for (const name of names) {
      const painted = hasPaintedCells(target.frameCells[name]);
      const active = name === target.activeFrame;
      const bg = this.add
        .rectangle(x, y, buttonWidth, 26, active ? SELECTED_FILL : painted ? BUTTON_COLOR_NUM : ROW_BG)
        .setOrigin(0, 0)
        .setInteractive({ useHandCursor: true });
      // Same ring as the armed tool and the open palette — the frame you are
      // drawing on used to be marked with the hover blue alone.
      if (active) bg.setStrokeStyle(2, SELECTED_RING_COLOR);
      // An unpainted frame is dimmed and dotted, so "which poses have I
      // actually drawn" is answerable at a glance instead of by clicking
      // through all five.
      const shown = frameLabel(plan, name);
      this.add
        .text(x + 10, y + 13, painted ? shown : `${shown} ·`, {
          fontSize: "12px",
          // Dimmed while unpainted, but never on the selected row: grey on the
          // amber selected fill is unreadable.
          color: active || painted ? "#ffffff" : "#8a8ab0",
        })
        .setOrigin(0, 0.5);
      bg.on("pointerdown", () => this.switchFrame(name));
      y += rowHeight;
    }
    // The loop leaves y one row past the last button's top, i.e. 4px below its
    // bottom edge; back up to that edge before adding the gap to the next group.
    return y - (rowHeight - 26) + GROUP_GAP;
  }

  /** Folds whatever is on the live canvas back into the target's own frame
   * map. Every path that tears the canvas down — switching frame, switching
   * palette, saving — has to go through this first, or that frame's unsaved
   * strokes die with the canvas. */
  /** The work is in the library, so there is nothing left to rescue. Clears
   * both the stored draft and the flag, so a pagehide immediately afterwards
   * writes nothing. */
  private clearDraftNowSaved(): void {
    this.unsavedWork = false;
    const storage = this.draftStorage;
    if (storage) clearThingDraft(storage);
  }

  /** Where drafts live, or null when the browser refuses storage outright —
   * Safari in private mode throws on access, not just on write. */
  private get draftStorage(): Storage | null {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }

  /**
   * Best-effort local copy of whatever is being drawn.
   *
   * Folds the live canvas in first: `pixelCanvas` holds the only copy of the
   * strokes made since the last rebuild, which is exactly what `onSave` has to
   * do before it writes, and for the same reason.
   *
   * Silent, and gated on `unsavedWork` so a child who opens a saved thing,
   * looks at it and closes the tab is not offered their own untouched drawing
   * back on the next visit.
   */
  private writeThingDraft(): void {
    const storage = this.draftStorage;
    if (!storage || !this.unsavedWork || !this.target) return;
    saveThingDraft(storage, this.pixelCanvas ? this.captureActiveFrame() : this.target);
  }

  /**
   * Picks a draft back up, if one is waiting.
   *
   * Restores straight into the canvas rather than asking. A draft only exists
   * when work never reached storage, so the alternative to restoring is losing
   * it, and the saved thing it was based on is untouched in the library either
   * way — `existingId` rides along in the draft, so saving still updates the
   * same entry rather than making a duplicate.
   */
  private adoptThingDraft(): boolean {
    const storage = this.draftStorage;
    if (!storage) return false;
    const draft = loadThingDraft<EditingTarget>(storage);
    // A draft written by an older version may not have a brush any more; its
    // id is what every downstream lookup (framePlanFor, gridSizeFor) needs, so
    // anything without one is unusable rather than half-restorable.
    if (!draft?.brush?.id) return false;
    this.target = draft;
    this.unsavedWork = true; // still unsaved — restoring is not saving
    return true;
  }

  private captureActiveFrame(): EditingTarget {
    const target = this.target!;
    if (!this.pixelCanvas) return target;
    return {
      ...target,
      frameCells: { ...target.frameCells, [target.activeFrame]: this.pixelCanvas.getCells() },
    };
  }

  private switchFrame(name: string): void {
    if (!this.target || name === this.target.activeFrame) return;
    this.target = { ...this.captureActiveFrame(), activeFrame: name };
    this.goTo("canvas");
  }

  /**
   * Switches which pose is being painted, landing on that pose's first frame.
   *
   * Goes through switchFrame rather than setting activeFrame itself, so the
   * live drawing is folded back in first — selectPalette's docstring explains
   * what forgetting that costs: canvas mode rebuilds from the frame's *stored*
   * cells, so every stroke since the last switch would be thrown away.
   */
  private selectPose(state: string): void {
    this.switchFrame(`${state}.0`);
  }

  /**
   * One Save for the whole thing.
   *
   * For an invented thing that means the definition *and* the drawing: a child
   * who renamed it on one tab and painted on the other pressed Save once, and
   * expects one thing saved. The definition goes first because it is the half
   * that cannot be redrawn from memory, and `validationError`'s words are used
   * verbatim so what this refuses and what storage would refuse cannot drift.
   *
   * Reachable from both tabs, which is why it does not require a live canvas
   * any more — on the "What it does" tab there is none.
   *
   * **Nothing here announces a save it has not seen land.** Until 2026-09-25 the
   * definition went out as a bare `void saveCustomEntity(draft).then(...)` with
   * no `.catch`, while `Saved "<name>"` was printed from the synchronous branch
   * below — so a Drive outage produced a green "Saved" over an empty library,
   * and the thing was simply not in the editor afterwards. That is the exact
   * shape `drive-failure.spec.ts` already calls Tier 1 for the level editor; it
   * had never been asked of this screen.
   */
  private onSave(): void {
    if (!this.target) return;
    const draft = this.target.draft;
    if (draft) {
      const reason = validationError(draft);
      if (reason) {
        this.saveError = reason;
        this.goTo("thing");
        return;
      }
      this.saveError = undefined;
    }
    // Folded in before anything asynchronous starts: the live canvas holds the
    // only copy of the strokes made since the last rebuild.
    if (this.pixelCanvas) this.target = this.captureActiveFrame();
    void this.persist(draft);
  }

  /**
   * The two halves of a Save, in order, each one waited for.
   *
   * The definition goes first and a failure stops here: a drawing saved against
   * a thing that is not in the library is an orphan, and the canvas is still on
   * screen, so pressing Save again after the outage saves both.
   */
  private async persist(draft?: CustomEntityDef): Promise<void> {
    if (draft) {
      try {
        await saveCustomEntity(draft);
      } catch (err) {
        console.error("Thing save failed:", err);
        this.statusText?.setText("Couldn't save that thing — try again in a moment").setColor("#ff6666");
        return;
      }
      this.draftIsNew = false;
      // The grid reads labels off these, so a rename has to reach it.
      this.customDefs = this.customDefs.some((def) => def.id === draft.id)
        ? this.customDefs.map((def) => (def.id === draft.id ? draft : def))
        : [...this.customDefs, draft];
    }

    // Nothing has been painted yet — which is a perfectly good state for a
    // thing, since it wears the art of whatever it copies until you draw it.
    if (!this.pixelCanvas) {
      this.clearDraftNowSaved();
      this.statusText?.setText(draft ? `Saved "${draft.name}".` : "").setColor("#4ade80");
      return;
    }
    const target = this.target!;
    const plan = framePlanFor(target.brush.id);
    const uploadedBy = loadActiveProfile() ?? "unknown";

    // Only PNGs are persisted — a PNG already *is* the cell grid, one canvas
    // pixel per cell (see PixelSkinData.cells for the measured reasoning
    // behind dropping the second copy). Frames other than the one on screen
    // have no live canvas to export from, so they're rendered from their
    // cells instead; the two paths produce byte-identical output by
    // construction (see cellsToPngDataUrl).
    let imageData: string;
    let frames: Record<string, string> | undefined;

    if (!plan) {
      imageData = this.pixelCanvas.exportPngDataUrl();
    } else {
      const gridSize = gridSizeFor(target.brush.id);
      const base = baseFrameOf(plan);
      frames = {};
      // Slots, not the old flat list — so a character writes "walk.0" and the
      // legacy names it was loaded from simply are not written back. Each skin
      // migrates itself the first time it is saved, which is the shape
      // `pixelData.cells` already set for this problem.
      const names = frameGroupsFor(plan).flatMap((group) => [...group.frames]);
      for (const name of names.length > 0 ? names : plan.frames) {
        const cells = target.frameCells[name];
        // An all-blank frame is "not painted yet", not "painted invisible" —
        // writing it would give the skin a blank pose and make resolveFrame's
        // fallback unreachable for it.
        if (!hasPaintedCells(cells)) continue;
        frames[name] = cellsToPngDataUrl(cells!, gridSize);
      }
      if (!frames[base]) {
        this.statusText?.setText(`Paint the ${base} frame first — the others fall back to it`).setColor("#ffeb3b");
        return;
      }
      imageData = frames[base];
    }

    // Sanitized here rather than in storage: this is the layer that knows what
    // a blank should fall back to for *this* skin (its own current name, or the
    // brush's default), the same way LevelNameInput knows about "Untitled
    // Level". Storage just persists what it is handed.
    // An invented thing's skin is named after the thing, not separately: one
    // object, one name, wherever you look at it.
    const name = sanitizeSkinName(target.draft?.name ?? target.name, defaultSkinName(target.brush.label, []));

    void savePixelSkin(target.brush.id, target.existingId, imageData, { paletteId: target.paletteId }, uploadedBy, frames, name)
      .then((id) => {
        this.target = { ...target, existingId: id, name };
        // Only here, inside the `then` — the drawing is in the library now, so
        // the draft has stopped being unsent mail. Clearing on the way *into*
        // a save would throw the rescue copy away at the exact moment the save
        // might fail, which is the one thing it exists for.
        this.clearDraftNowSaved();
        const painted = frames ? ` (${Object.keys(frames).length} frame${Object.keys(frames).length === 1 ? "" : "s"})` : "";
        // Says where it went, because as of 2026-08-23 saving deliberately
        // changes nothing anyone can see yet. Before that it silently became
        // the look of this brush in every level; now it joins the library and
        // waits to be picked. Without this line that reads as a broken Save.
        this.statusText
          ?.setText(`Saved${painted} — pick it in a level's Skin menu to use it`)
          .setColor("#4ade80");
      })
      .catch((err: unknown) => {
        console.error("Pixel skin save failed:", err);
        this.statusText?.setText("Couldn't save that skin").setColor("#ff6666");
      });
  }
}
