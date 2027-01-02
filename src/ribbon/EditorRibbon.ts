import "./ribbon.css";
import type { Brush, PaletteTab } from "../editor/Palette";
import type { AreaKey, EnemySize } from "../level/LevelSchema";
import type { SaveState } from "../persistence/saveState";
import { iconSvg, IconName } from "./icons";
import {
  chooseRibbonMode,
  confirmTap,
  CONFIRM_WINDOW_MS,
  fitGroups,
  GROUP_LAYOUTS,
  GroupLayout,
  LONG_PRESS_MS,
  MeasuredGroup,
  RIBBON_TABS,
  RibbonMode,
  RibbonStyle,
  RibbonTabId,
} from "./ribbonModel";

/**
 * Everything the ribbon can ask of the level editor. EditorScene implements
 * it by calling the very methods its canvas controls call, so the ribbon is a
 * second way into one editor rather than a second editor.
 */
export interface RibbonHost {
  save(): void;
  undo(): void;
  redo(): void;
  testPlay(): void;
  backToMenu(): void;
  clearLevel(): void;
  levelName(): string;
  renameLevel(name: string): void;

  tool(): "paint" | "erase" | "hand";
  setTool(tool: "paint" | "erase" | "hand"): void;

  area(): AreaKey;
  areasThatExist(): { sub: boolean; up: boolean };
  selectArea(key: AreaKey): void;
  deleteArea(): void;

  brushes(tab: PaletteTab): Brush[];
  selectedBrushId(): string;
  selectBrush(brush: Brush, tab: PaletteTab): void;
  /** A data: URL of the brush's current icon, or null if it can't be drawn. */
  brushIcon(brush: Brush): string | null;

  enemySize(): EnemySize;
  setEnemySize(size: EnemySize): void;

  openBackgroundPicker(): void;
  openMusicPicker(): void;
  openHeroPicker(): void;
  openSkinPicker(): void;
  setSkinAsDefault(): void;

  isRoom(): boolean;
  setRoom(isRoom: boolean): void;

  /** "device", "visit" (device saving that won't outlive the page) or "drive". */
  savingPlace(): Promise<"device" | "visit" | "drive">;
}

interface CommandSpec {
  id: string;
  label: string;
  tip: string;
  icon: IconName;
  run: () => void;
  active?: () => boolean;
  enabled?: () => boolean;
  /** Label to show while a two-tap confirm is armed. */
  confirmLabel?: string;
  accent?: "play" | "danger";
}

type GroupItem = { kind: "command"; spec: CommandSpec } | { kind: "gallery"; tab: () => PaletteTab } | { kind: "custom"; build: () => HTMLElement };

interface GroupSpec {
  id: string;
  label: string;
  items: GroupItem[];
}

const PREF_KEY = "rhopers:ribbon-prefs";

interface Prefs {
  style: RibbonStyle;
  /** null until the person chooses; the first touch turns it on by itself. */
  touch: boolean | null;
  collapsed: boolean;
}

function loadPrefs(): Prefs {
  const fallback: Prefs = { style: "auto", touch: null, collapsed: false };
  try {
    const raw = localStorage.getItem(PREF_KEY);
    return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<Prefs>) } : fallback;
  } catch {
    // A sandboxed frame can refuse storage; the ribbon then just forgets
    // its view choices between visits.
    return fallback;
  }
}

function savePrefs(prefs: Prefs): void {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch {
    // see loadPrefs
  }
}

const OBJECT_KINDS: { id: PaletteTab; label: string }[] = [
  { id: "markers", label: "Markers" },
  { id: "enemies", label: "Enemies" },
  { id: "items", label: "Items" },
  { id: "decor", label: "Decor" },
  { id: "mine", label: "Mine" },
];

const SAVE_TEXT: Record<SaveState, string> = {
  saved: "Saved",
  unsaved: "Unsaved changes",
  saving: "Saving…",
  error: "Save failed",
};

/**
 * The Office-style ribbon above the level editor (plan phase 1).
 *
 * Plain DOM, no framework: it is about thirty buttons, and keeping the
 * dependency list unchanged was worth more than Lit's templates here. Mounted
 * into a host element *before* #app, so the page gives the canvas whatever
 * height the ribbon leaves (index.html's `--ribbon-h`) and Phaser's FIT scale
 * does the rest.
 */
export class EditorRibbon {
  private readonly root: HTMLDivElement;
  private readonly bar: HTMLDivElement;
  private readonly panel: HTMLDivElement;
  private readonly tip: HTMLDivElement;
  private readonly statusEl: HTMLSpanElement;
  private readonly tabButtons = new Map<RibbonTabId, HTMLButtonElement>();
  private activeTab: RibbonTabId = "home";
  private objectsKind: PaletteTab = "markers";
  private prefs: Prefs = loadPrefs();
  private mode: RibbonMode = "classic";
  private saveState: SaveState = "saved";
  private savingPlaceText = "";
  private armed = new Map<string, number>();
  private readonly iconCache = new Map<string, string | null>();
  private readonly commandEls: { spec: CommandSpec; el: HTMLButtonElement }[] = [];
  private readonly resizeObserver: ResizeObserver;
  private readonly refreshTimer: number;
  private suppressClick = false;
  private longPressTimer: number | undefined;
  private destroyed = false;

  constructor(
    private readonly host: RibbonHost,
    private readonly onHeightChange: () => void,
  ) {
    this.root = document.createElement("div");
    this.root.id = "ribbon-host";
    this.root.className = "rb";
    this.root.setAttribute("role", "toolbar");
    this.root.setAttribute("aria-label", "Level editor ribbon");

    this.bar = document.createElement("div");
    this.bar.className = "rb-bar";
    this.panel = document.createElement("div");
    this.panel.className = "rb-panel";
    this.panel.setAttribute("role", "tabpanel");
    this.tip = document.createElement("div");
    this.tip.className = "rb-tip";
    this.tip.hidden = true;

    // Quick Access Toolbar: the guidelines' Save and Undo/Redo, plus Play,
    // because testing a level is the thing a child does most after drawing.
    const qat = document.createElement("div");
    qat.className = "rb-qat";
    for (const spec of [this.saveSpec(), this.undoSpec(), this.redoSpec(), this.playSpec("qat-play")]) {
      qat.append(this.makeButton(spec, "qat"));
    }

    const tabs = document.createElement("div");
    tabs.className = "rb-tabs";
    tabs.setAttribute("role", "tablist");
    for (const tab of RIBBON_TABS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "rb-tab";
      button.textContent = tab.label;
      button.setAttribute("role", "tab");
      button.dataset.tab = tab.id;
      button.addEventListener("click", () => this.onTabClick(tab.id));
      this.tabButtons.set(tab.id, button);
      tabs.append(button);
    }

    this.statusEl = document.createElement("span");
    this.statusEl.className = "rb-status";
    this.statusEl.setAttribute("aria-live", "polite");

    this.bar.append(qat, tabs, this.statusEl);
    this.root.append(this.bar, this.panel, this.tip);

    const app = document.getElementById("app");
    document.body.insertBefore(this.root, app);
    document.body.classList.add("has-ribbon");

    void host.savingPlace().then((place) => {
      this.savingPlaceText = place === "device" ? "on this device" : place === "visit" ? "for this visit only" : "to Google Drive";
      this.renderStatus();
    });

    this.resizeObserver = new ResizeObserver(() => this.layout());
    this.resizeObserver.observe(document.body);
    this.resizeObserver.observe(this.root);
    window.addEventListener("pointerdown", this.onFirstTouch, true);
    document.addEventListener("pointerup", this.onAnyPointerUp, true);
    // Cheap (a few class toggles) and it catches every change made on the
    // canvas controls, which tell the ribbon nothing directly.
    this.refreshTimer = window.setInterval(() => this.refresh(), 700);

    this.applyTouch();
    this.renderPanel();
    this.layout();
  }

  setSaveState(state: SaveState): void {
    this.saveState = state;
    this.renderStatus();
  }

  /** Test Play pauses the editor and shows the game full size; the ribbon
   * steps out of its way and comes back on resume. */
  setVisible(visible: boolean): void {
    if (this.destroyed) return;
    this.root.hidden = !visible;
    document.body.classList.toggle("has-ribbon", visible);
    this.hideTip();
    this.layout();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.resizeObserver.disconnect();
    window.clearInterval(this.refreshTimer);
    window.removeEventListener("pointerdown", this.onFirstTouch, true);
    document.removeEventListener("pointerup", this.onAnyPointerUp, true);
    this.root.remove();
    document.body.classList.remove("has-ribbon");
    document.documentElement.style.removeProperty("--ribbon-h");
    this.onHeightChange();
  }

  // --- Layout ---------------------------------------------------------------

  private layout(): void {
    if (this.destroyed) return;
    const width = document.documentElement.clientWidth || window.innerWidth;
    const nextMode = chooseRibbonMode(width, this.prefs.style);
    if (nextMode !== this.mode) {
      this.mode = nextMode;
      this.renderPanel();
    }
    this.root.classList.toggle("rb-single", this.mode === "single");
    this.root.classList.toggle("rb-classic", this.mode === "classic");
    this.root.classList.toggle("rb-collapsed", this.prefs.collapsed);
    if (this.mode === "classic") this.fitClassicGroups();
    const height = this.root.hidden ? 0 : this.root.getBoundingClientRect().height;
    const prev = document.documentElement.style.getPropertyValue("--ribbon-h");
    const next = `${Math.round(height)}px`;
    if (prev !== next) {
      document.documentElement.style.setProperty("--ribbon-h", next);
      this.onHeightChange();
    }
  }

  /** Measures each group at each of its three layouts, then lets
   * ribbonModel.fitGroups pick. Measured rather than estimated, because a
   * label's width depends on the font the tablet actually has. */
  private fitClassicGroups(): void {
    const groups = [...this.panel.querySelectorAll<HTMLElement>(".rb-group")];
    if (groups.length === 0) return;
    const measured: MeasuredGroup[] = groups.map((group) => {
      const widths = {} as Record<GroupLayout, number>;
      for (const layout of GROUP_LAYOUTS) {
        group.dataset.layout = layout;
        widths[layout] = group.getBoundingClientRect().width;
      }
      return { widths };
    });
    const gap = parseFloat(getComputedStyle(this.panel).columnGap || "0") || 0;
    const available = this.panel.clientWidth - 16;
    const layouts = fitGroups(measured, available, gap);
    groups.forEach((group, i) => (group.dataset.layout = layouts[i]));
  }

  // --- Tabs -----------------------------------------------------------------

  private onTabClick(tab: RibbonTabId): void {
    // Tapping the tab that is already open hides the commands, as Office
    // does; tapping any tab while hidden brings them back.
    if (tab === this.activeTab && !this.prefs.collapsed) {
      this.prefs.collapsed = true;
    } else {
      this.prefs.collapsed = false;
      this.activeTab = tab;
      this.renderPanel();
    }
    savePrefs(this.prefs);
    this.layout();
  }

  private renderPanel(): void {
    for (const [id, button] of this.tabButtons) {
      const selected = id === this.activeTab;
      button.classList.toggle("is-active", selected);
      button.setAttribute("aria-selected", String(selected));
    }
    this.panel.replaceChildren();
    this.commandEls.length = 0;
    for (const group of this.groupsFor(this.activeTab)) this.panel.append(this.makeGroup(group));
    this.refresh();
  }

  private groupsFor(tab: RibbonTabId): GroupSpec[] {
    const h = this.host;
    const cmd = (spec: CommandSpec): GroupItem => ({ kind: "command", spec });
    switch (tab) {
      case "file":
        return [
          { id: "name", label: "Level", items: [{ kind: "custom", build: () => this.nameField() }, cmd(this.saveSpec("file-save"))] },
          {
            id: "leave",
            label: "Go to",
            items: [cmd({ id: "menu", label: "Menu", tip: "Save and go back to the main menu", icon: "back", run: () => h.backToMenu() })],
          },
          {
            id: "clear",
            label: "Start over",
            items: [
              cmd({
                id: "clear-level",
                label: "Clear level",
                confirmLabel: "Tap again",
                tip: "Removes every block and object in this area. Tap twice to confirm.",
                icon: "clear",
                accent: "danger",
                run: () => h.clearLevel(),
              }),
            ],
          },
        ];
      case "home":
        return [
          {
            id: "tools",
            label: "Tools",
            items: [
              cmd({ id: "paint", label: "Paint", tip: "Place the selected block or object", icon: "paint", run: () => h.setTool("paint"), active: () => h.tool() === "paint" }),
              cmd({ id: "erase", label: "Eraser", tip: "Remove whatever you touch", icon: "eraser", run: () => h.setTool("erase"), active: () => h.tool() === "erase" }),
              cmd({ id: "hand", label: "Move", tip: "Drag a placed thing to a new spot", icon: "hand", run: () => h.setTool("hand"), active: () => h.tool() === "hand" }),
            ],
          },
          { id: "history", label: "History", items: [cmd(this.undoSpec("home-undo")), cmd(this.redoSpec("home-redo"))] },
          {
            id: "areas",
            label: "Areas",
            items: [
              cmd({ id: "area-main", label: "Main", tip: "Edit the main area", icon: "area", run: () => h.selectArea("main"), active: () => h.area() === "main" }),
              cmd({
                id: "area-sub",
                label: "Sub",
                tip: "Edit the area below, reached by a Basket (Down). Made the first time you open it.",
                icon: "areaDown",
                run: () => h.selectArea("sub"),
                active: () => h.area() === "sub",
              }),
              cmd({
                id: "area-up",
                label: "Up",
                tip: "Edit the area above, reached by a Basket (Up). Made the first time you open it.",
                icon: "areaUp",
                run: () => h.selectArea("up"),
                active: () => h.area() === "up",
              }),
              cmd({
                id: "area-delete",
                label: "Delete area",
                confirmLabel: "Tap again",
                tip: "Deletes the Sub or Up area you are in. Tap twice to confirm.",
                icon: "remove",
                accent: "danger",
                run: () => h.deleteArea(),
                enabled: () => h.area() !== "main",
              }),
            ],
          },
          { id: "test", label: "Test", items: [cmd(this.playSpec("home-play"))] },
        ];
      case "tiles":
        return [
          { id: "blocks", label: "Blocks", items: [{ kind: "gallery", tab: () => "blocks" }] },
          {
            id: "look",
            label: "Look",
            items: [
              cmd({ id: "background", label: "Background", tip: "Pick or upload this area's background", icon: "image", run: () => h.openBackgroundPicker() }),
              cmd({ id: "music", label: "Music", tip: "Pick or upload this area's music", icon: "music", run: () => h.openMusicPicker() }),
            ],
          },
        ];
      case "objects":
        return [
          { id: "kind", label: "Kind", items: [{ kind: "custom", build: () => this.kindChips() }] },
          { id: "things", label: "Things", items: [{ kind: "gallery", tab: () => this.objectsKind }] },
          {
            id: "size",
            label: "Enemy size",
            items: (["small", "medium", "large"] as EnemySize[]).map((size) =>
              cmd({
                id: `size-${size}`,
                label: size[0].toUpperCase() + size.slice(1),
                tip: `The next enemy you place is ${size}`,
                icon: size,
                run: () => h.setEnemySize(size),
                active: () => h.enemySize() === size,
              }),
            ),
          },
          {
            id: "skins",
            label: "Look",
            items: [
              cmd({ id: "hero", label: "Hero", tip: "Who this level is played as", icon: "hero", run: () => h.openHeroPicker() }),
              cmd({ id: "reskin", label: "Reskin", tip: "Change how the selected thing looks in this level", icon: "skin", run: () => h.openSkinPicker() }),
              cmd({
                id: "skin-default",
                label: "Set as default",
                confirmLabel: "Tap again",
                tip: "Makes this look the default in every level. Tap twice to confirm.",
                icon: "star",
                run: () => h.setSkinAsDefault(),
              }),
            ],
          },
          {
            id: "room",
            label: "Room",
            items: [
              cmd({
                id: "room",
                label: "Room",
                tip: "Make this level a room in a world with doors. Turns on the Door marker.",
                icon: "door",
                run: () => h.setRoom(!h.isRoom()),
                active: () => h.isRoom(),
              }),
            ],
          },
        ];
      case "play":
        return [{ id: "play", label: "Test", items: [cmd(this.playSpec("play-play", "Play from start"))] }];
      case "view":
        return [
          {
            id: "style",
            label: "Ribbon",
            items: [
              cmd({ id: "style-auto", label: "Auto", tip: "One line on narrow screens, two rows on wide ones", icon: "auto", run: () => this.setStyle("auto"), active: () => this.prefs.style === "auto" }),
              cmd({ id: "style-classic", label: "Classic", tip: "Always the full ribbon", icon: "rows", run: () => this.setStyle("classic"), active: () => this.prefs.style === "classic" }),
              cmd({ id: "style-single", label: "Single line", tip: "Always one line, to give the level more room", icon: "row", run: () => this.setStyle("single"), active: () => this.prefs.style === "single" }),
              cmd({ id: "collapse", label: "Hide", tip: "Show only the tabs. Tap a tab to bring the ribbon back.", icon: "collapse", run: () => this.collapse() }),
            ],
          },
          {
            id: "touch",
            label: "Touch",
            items: [
              cmd({
                id: "touch-spacing",
                label: "Touch spacing",
                tip: "Bigger buttons, farther apart. Turns on by itself the first time you touch the screen.",
                icon: "touch",
                run: () => this.setTouch(!this.touchOn()),
                active: () => this.touchOn(),
              }),
            ],
          },
        ];
    }
  }

  // --- Specs shared by more than one place -----------------------------------

  private saveSpec(id = "qat-save"): CommandSpec {
    return { id, label: "Save", tip: "Save this level now", icon: "save", run: () => this.host.save() };
  }
  private undoSpec(id = "qat-undo"): CommandSpec {
    return { id, label: "Undo", tip: "Undo the last change (Ctrl+Z)", icon: "undo", run: () => this.host.undo() };
  }
  private redoSpec(id = "qat-redo"): CommandSpec {
    return { id, label: "Redo", tip: "Redo (Ctrl+Y)", icon: "redo", run: () => this.host.redo() };
  }
  private playSpec(id: string, label = "Play"): CommandSpec {
    return { id, label, tip: "Play this level now (Space). Needs a Spawn and a Goal.", icon: "play", accent: "play", run: () => this.host.testPlay() };
  }

  // --- Builders -----------------------------------------------------------

  private makeGroup(group: GroupSpec): HTMLElement {
    const el = document.createElement("div");
    el.className = "rb-group";
    el.dataset.group = group.id;
    el.dataset.layout = "large";
    const items = document.createElement("div");
    items.className = "rb-items";
    for (const item of group.items) {
      if (item.kind === "command") items.append(this.makeButton(item.spec, "group"));
      else if (item.kind === "gallery") items.append(this.makeGallery(item.tab()));
      else items.append(item.build());
    }
    const label = document.createElement("div");
    label.className = "rb-group-label";
    label.textContent = group.label;
    el.append(items, label);
    return el;
  }

  private makeButton(spec: CommandSpec, where: "qat" | "group"): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `rb-cmd${where === "qat" ? " rb-qat-cmd" : ""}${spec.accent ? ` rb-${spec.accent}` : ""}`;
    button.dataset.cmd = spec.id;
    button.title = spec.tip;
    button.setAttribute("aria-label", spec.label);
    button.innerHTML = `${iconSvg(spec.icon)}<span class="rb-label"></span>`;
    (button.querySelector(".rb-label") as HTMLElement).textContent = spec.label;
    this.wireLongPress(button, spec);
    button.addEventListener("click", () => {
      if (this.suppressClick) {
        this.suppressClick = false;
        return;
      }
      this.runCommand(spec);
      // Keep keyboard focus off the ribbon: a focused button would take the
      // next Space as a click, and Space is also Test Play on the canvas.
      button.blur();
    });
    this.commandEls.push({ spec, el: button });
    return button;
  }

  private runCommand(spec: CommandSpec): void {
    if (spec.enabled && !spec.enabled()) return;
    if (spec.confirmLabel) {
      const result = confirmTap(this.armed.get(spec.id) ?? null, Date.now());
      if (!result.run) {
        this.armed.set(spec.id, result.armedAt!);
        window.setTimeout(() => this.refresh(), CONFIRM_WINDOW_MS + 50);
        this.refresh();
        return;
      }
      this.armed.delete(spec.id);
    }
    spec.run();
    this.refresh();
  }

  private makeGallery(tab: PaletteTab): HTMLElement {
    const gallery = document.createElement("div");
    gallery.className = "rb-gallery";
    gallery.dataset.tab = tab;
    const brushes = this.host.brushes(tab);
    if (brushes.length === 0) {
      const empty = document.createElement("div");
      empty.className = "rb-empty";
      empty.textContent = tab === "mine" ? "Things you make in the Thing Maker show up here" : "Nothing here yet";
      gallery.append(empty);
      return gallery;
    }
    for (const brush of brushes) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "rb-brush";
      button.dataset.brush = brush.id;
      button.title = brush.label;
      button.setAttribute("aria-label", brush.label);
      const src = this.icon(brush);
      if (src) {
        const img = document.createElement("img");
        img.src = src;
        img.alt = "";
        img.draggable = false;
        button.append(img);
      } else {
        button.textContent = brush.label.slice(0, 2);
      }
      const name = document.createElement("span");
      name.className = "rb-brush-name";
      name.textContent = brush.label;
      button.append(name);
      this.wireLongPress(button, { id: brush.id, label: brush.label, tip: `Paint with ${brush.label}`, icon: "paint", run: () => {} });
      button.addEventListener("click", () => {
        if (this.suppressClick) {
          this.suppressClick = false;
          return;
        }
        this.host.selectBrush(brush, tab);
        // Picking something to paint with means painting, not erasing.
        if (this.host.tool() !== "paint") this.host.setTool("paint");
        this.refresh();
        button.blur();
      });
      gallery.append(button);
    }
    return gallery;
  }

  private icon(brush: Brush): string | null {
    const key = `${brush.id}`;
    if (!this.iconCache.has(key)) this.iconCache.set(key, this.host.brushIcon(brush));
    return this.iconCache.get(key) ?? null;
  }

  private kindChips(): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "rb-chips";
    for (const kind of OBJECT_KINDS) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "rb-chip";
      chip.dataset.kind = kind.id;
      chip.textContent = kind.label;
      chip.addEventListener("click", () => {
        this.objectsKind = kind.id;
        this.renderPanel();
        this.layout();
        chip.blur();
      });
      wrap.append(chip);
    }
    return wrap;
  }

  private nameField(): HTMLElement {
    const label = document.createElement("label");
    label.className = "rb-name";
    const caption = document.createElement("span");
    caption.textContent = "Name";
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = 40;
    input.value = this.host.levelName();
    input.placeholder = "Level name";
    input.enterKeyHint = "done";
    const commit = () => {
      const value = input.value.trim() || "Untitled Level";
      input.value = value;
      if (value !== this.host.levelName()) this.host.renameLevel(value);
    };
    input.addEventListener("change", commit);
    // Typed letters must not reach the canvas's key bindings (Space is
    // Test Play) while the field has focus.
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") input.blur();
    });
    label.append(caption, input);
    return label;
  }

  // --- State ------------------------------------------------------------------

  /** Re-reads the editor's state into every button's look. */
  private refresh(): void {
    if (this.destroyed || this.root.hidden) return;
    const now = Date.now();
    const areas = this.host.areasThatExist();
    for (const { spec, el } of this.commandEls) {
      el.classList.toggle("is-active", !!spec.active?.());
      const enabled = spec.enabled ? spec.enabled() : true;
      el.disabled = !enabled;
      const armedAt = this.armed.get(spec.id);
      const isArmed = armedAt !== undefined && now - armedAt <= CONFIRM_WINDOW_MS;
      if (!isArmed && armedAt !== undefined) this.armed.delete(spec.id);
      el.classList.toggle("is-armed", isArmed);
      let label = isArmed && spec.confirmLabel ? spec.confirmLabel : spec.label;
      if (spec.id === "area-sub" && !areas.sub) label = "+ Sub";
      if (spec.id === "area-up" && !areas.up) label = "+ Up";
      const labelEl = el.querySelector(".rb-label");
      if (labelEl && labelEl.textContent !== label) labelEl.textContent = label;
    }
    const selected = this.host.selectedBrushId();
    for (const brush of this.panel.querySelectorAll<HTMLElement>(".rb-brush")) {
      brush.classList.toggle("is-active", brush.dataset.brush === selected && this.host.tool() === "paint");
    }
    for (const chip of this.panel.querySelectorAll<HTMLElement>(".rb-chip")) {
      chip.classList.toggle("is-active", chip.dataset.kind === this.objectsKind);
    }
  }

  private renderStatus(): void {
    const where = this.saveState === "saved" && this.savingPlaceText ? ` ${this.savingPlaceText}` : "";
    this.statusEl.textContent = `${SAVE_TEXT[this.saveState]}${where}`;
    this.statusEl.dataset.state = this.saveState;
  }

  private setStyle(style: RibbonStyle): void {
    this.prefs.style = style;
    savePrefs(this.prefs);
    this.layout();
    this.refresh();
  }

  private collapse(): void {
    this.prefs.collapsed = true;
    savePrefs(this.prefs);
    this.layout();
  }

  private touchOn(): boolean {
    return this.prefs.touch === true;
  }

  private setTouch(on: boolean): void {
    this.prefs.touch = on;
    savePrefs(this.prefs);
    this.applyTouch();
    this.layout();
  }

  private applyTouch(): void {
    this.root.classList.toggle("rb-touch", this.touchOn());
  }

  private readonly onFirstTouch = (e: PointerEvent): void => {
    if (e.pointerType !== "touch" || this.prefs.touch !== null) return;
    this.setTouch(true);
    this.refresh();
  };

  private readonly onAnyPointerUp = (): void => {
    window.requestAnimationFrame(() => this.refresh());
  };

  // --- Long-press tooltips ----------------------------------------------------

  /** Tablets have no hover, so a press held for LONG_PRESS_MS shows what a
   * button does, and the lift that follows does not also press it. */
  private wireLongPress(el: HTMLElement, spec: CommandSpec): void {
    let startX = 0;
    let startY = 0;
    const cancel = () => {
      if (this.longPressTimer !== undefined) window.clearTimeout(this.longPressTimer);
      this.longPressTimer = undefined;
    };
    el.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse") return;
      startX = e.clientX;
      startY = e.clientY;
      cancel();
      this.longPressTimer = window.setTimeout(() => {
        this.suppressClick = true;
        this.showTip(el, spec);
      }, LONG_PRESS_MS);
    });
    el.addEventListener("pointermove", (e) => {
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) cancel();
    });
    el.addEventListener("pointerup", () => {
      cancel();
      if (!this.tip.hidden) window.setTimeout(() => this.hideTip(), 1800);
    });
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  private showTip(el: HTMLElement, spec: CommandSpec): void {
    this.tip.replaceChildren();
    const title = document.createElement("strong");
    title.textContent = spec.label;
    const body = document.createElement("span");
    body.textContent = spec.tip;
    this.tip.append(title, body);
    this.tip.hidden = false;
    const rect = el.getBoundingClientRect();
    const tipWidth = Math.min(260, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - tipWidth - 8));
    this.tip.style.left = `${left}px`;
    this.tip.style.top = `${rect.bottom + 6}px`;
    this.tip.style.width = `${tipWidth}px`;
  }

  private hideTip(): void {
    this.tip.hidden = true;
  }
}
