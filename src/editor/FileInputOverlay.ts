import Phaser from "phaser";
import { GameRect, positionOverlay } from "./domOverlay";

/**
 * A real, always-present `<input type="file">`, positioned via CSS
 * (not Phaser) exactly on top of an EditorUI button — invisible
 * (`opacity: 0`) but the actual click target, rather than something a
 * Phaser button handler opens by calling `.click()` on it. Used by both
 * the Upload BG and Upload Music buttons (`accept` picks which).
 *
 * That distinction isn't cosmetic: browsers only open a real file-picker
 * dialog from a call that's a direct, synchronous consequence of a
 * trusted user gesture event. Phaser's own pointer events are captured by
 * a DOM listener but *dispatched* to game-object handlers later, during
 * the engine's own game-loop step — by the time a Phaser button's
 * `pointerdown` callback runs, the call is no longer a direct descendant
 * of the native click event, so `input.click()` from inside it silently
 * no-ops the dialog in Chromium/Firefox instead of opening it (confirmed
 * empirically: the `<input>` element gets created and `.click()`-ed with
 * no error, but no `filechooser`/dialog ever appears). Overlaying the real
 * input directly under the cursor sidesteps the problem entirely — the
 * browser sees an ordinary, unmediated click on a file input, exactly
 * like any other web page's upload button.
 *
 * `rect` is in game (virtual-resolution) coordinates, same space as every
 * other EditorUI layout constant; this class converts to real CSS pixels
 * using the canvas's actual on-screen size, which already accounts for
 * Phaser.Scale.FIT's scaling and CENTER_BOTH's letterboxing (both are
 * plain CSS on the canvas element, so `getBoundingClientRect()` reflects
 * them for free).
 */
export class FileInputOverlay {
  private readonly input: HTMLInputElement;
  private readonly boundReposition = (): void => this.reposition();

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly rect: GameRect,
    accept: string,
    // `all` is every file picked, for an input opened with `multiple` — the
    // Skin Creator's Sprite Studio import takes a sheet's PNG and its JSON in
    // one pick. Single-file callers keep using the first argument only.
    onFile: (file: File, all: File[]) => void,
    onHoverChange: (hovering: boolean) => void,
    multiple = false,
  ) {
    this.input = document.createElement("input");
    this.input.type = "file";
    this.input.accept = accept;
    this.input.multiple = multiple;
    this.input.style.position = "fixed";
    this.input.style.opacity = "0";
    this.input.style.cursor = "pointer";
    this.input.style.margin = "0";
    this.input.style.zIndex = "1000";

    this.input.addEventListener("change", () => {
      const all = Array.from(this.input.files ?? []);
      this.input.value = ""; // so picking the same file again still fires 'change'
      if (all[0]) onFile(all[0], all);
    });
    this.input.addEventListener("mouseenter", () => onHoverChange(true));
    this.input.addEventListener("mouseleave", () => onHoverChange(false));
    document.body.appendChild(this.input);

    this.reposition();
    scene.scale.on(Phaser.Scale.Events.RESIZE, this.boundReposition);
    // EditorScene only *pauses* (not stops) while Test Play is active — the
    // canvas is shared, so without this an invisible, still-clickable
    // input positioned over the Actions panel would sit right on top of
    // PlayScene's own on-screen controls in that same screen region and
    // silently swallow taps meant for them. `display: none` both hides it
    // and removes it from hit-testing.
    scene.events.on(Phaser.Scenes.Events.PAUSE, this.hide, this);
    scene.events.on(Phaser.Scenes.Events.RESUME, this.show, this);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.destroy());
  }

  private hide(): void {
    this.input.style.display = "none";
  }

  private show(): void {
    this.input.style.display = "block";
    this.reposition();
  }

  private reposition(): void {
    positionOverlay(this.scene, this.input, this.rect);
  }

  destroy(): void {
    this.scene.scale.off(Phaser.Scale.Events.RESIZE, this.boundReposition);
    this.scene.events.off(Phaser.Scenes.Events.PAUSE, this.hide, this);
    this.scene.events.off(Phaser.Scenes.Events.RESUME, this.show, this);
    this.input.remove();
  }
}
