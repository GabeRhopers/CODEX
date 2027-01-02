import { expect, Page, test } from "@playwright/test";
import { clickScenePoint, startEditorWithLevel, tileCenter, waitForGame } from "./support/coords";
import { makeArea, makeLevel } from "./support/levels";

/**
 * The HTML ribbon over the level editor (src/ribbon/), at tablet sizes and
 * with touch, as the plan's phase 1 gate asks: every control reachable, taps
 * that land, a canvas that fits under it.
 *
 * Reached through the two feature switches' query parameters rather than a
 * preview build, so this runs on the same dev server as every other spec.
 * `save=device` also means no mocked Drive is needed: the editor saves to
 * IndexedDB, which is part of what is being checked.
 */

const TABLETS = [
  { name: "iPad landscape", width: 1024, height: 768, mode: "classic" },
  { name: "iPad Pro 12.9 landscape", width: 1366, height: 1024, mode: "classic" },
  { name: "iPad portrait", width: 768, height: 1024, mode: "single" },
  { name: "Android tablet portrait", width: 800, height: 1280, mode: "single" },
] as const;

async function openRibbonEditor(page: Page, level = makeLevel(makeArea(20, 12, 10, [{ type: "player-spawn", x: 2, y: 9 }, { type: "goal", x: 17, y: 9 }]))) {
  await page.addInitScript(() => localStorage.setItem("rhopers:profile", "Mike"));
  await page.goto("/?ribbon=1&save=device");
  await waitForGame(page);
  await page.waitForFunction(() => window.__debugGame!.scene.isActive("Menu"));
  await startEditorWithLevel(page, level);
  await expect(page.locator("#ribbon-host")).toBeVisible();
}

async function groundAt(page: Page, x: number, y: number): Promise<number> {
  return page.evaluate(
    ({ x, y }) => (window.__debugGame!.scene.getScene("Editor") as unknown as { level: { layers: { ground: number[][] } } }).level.layers.ground[y][x],
    { x, y },
  );
}

for (const tablet of TABLETS) {
  test.describe(tablet.name, () => {
    test.use({ viewport: { width: tablet.width, height: tablet.height }, hasTouch: true, isMobile: false });

    test(`shows the ${tablet.mode} ribbon above a canvas that fits, with 44px targets`, async ({ page }, testInfo) => {
      await openRibbonEditor(page);
      const ribbon = page.locator("#ribbon-host");
      await expect(ribbon).toHaveClass(new RegExp(`rb-${tablet.mode}`));

      const ribbonBox = (await ribbon.boundingBox())!;
      const canvasBox = (await page.locator("canvas").boundingBox())!;
      // The canvas starts below the ribbon and stays on screen.
      expect(canvasBox.y).toBeGreaterThanOrEqual(ribbonBox.y + ribbonBox.height - 1);
      expect(canvasBox.y + canvasBox.height).toBeLessThanOrEqual(tablet.height + 1);
      expect(canvasBox.x + canvasBox.width).toBeLessThanOrEqual(tablet.width + 1);
      // The page itself never scrolls sideways; only the ribbon row may.
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);

      for (const tab of ["File", "Home", "Tiles", "Objects", "Play", "View"]) {
        await page.getByRole("tab", { name: tab }).tap();
        const sizes = await page.$$eval("#ribbon-host .rb-cmd:not([hidden]), #ribbon-host .rb-tab, #ribbon-host .rb-brush, #ribbon-host .rb-chip", (els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect();
            return { label: el.getAttribute("aria-label") ?? el.textContent ?? "", w: r.width, h: r.height };
          }),
        );
        for (const size of sizes) {
          expect.soft(Math.min(size.w, size.h), `${tab}: ${size.label}`).toBeGreaterThanOrEqual(44);
        }
        await testInfo.attach(`${tablet.name} ${tab}`, { body: await page.screenshot(), contentType: "image/png" });
      }
    });
  });
}

test.describe("commands", () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true });

  test("a block picked in Tiles paints on the canvas, and the toolbar's Undo takes it back", async ({ page }) => {
    await openRibbonEditor(page);
    await page.getByRole("tab", { name: "Tiles" }).tap();
    await page.locator('.rb-brush[data-brush="brick"]').tap();
    expect(await page.evaluate(() => (window.__debugGame!.scene.getScene("Editor") as unknown as { currentBrush: { id: string } }).currentBrush.id)).toBe("brick");

    expect(await groundAt(page, 8, 5)).toBe(-1);
    const point = tileCenter(8, 5);
    await clickScenePoint(page, point.x, point.y);
    await expect.poll(() => groundAt(page, 8, 5)).toBe(4); // BRICK_TILE

    await page.locator('.rb-qat [data-cmd="qat-undo"]').tap();
    await expect.poll(() => groundAt(page, 8, 5)).toBe(-1);
  });

  test("the tool buttons are the editor's own Eraser and Hand, one at a time", async ({ page }) => {
    await openRibbonEditor(page);
    const flags = () =>
      page.evaluate(() => {
        const s = window.__debugGame!.scene.getScene("Editor") as unknown as { eraserActive: boolean; handActive: boolean };
        return { erase: s.eraserActive, hand: s.handActive };
      });
    await page.locator('[data-cmd="erase"]').tap();
    expect(await flags()).toEqual({ erase: true, hand: false });
    await expect(page.locator('[data-cmd="erase"]')).toHaveClass(/is-active/);
    await page.locator('[data-cmd="hand"]').tap();
    expect(await flags()).toEqual({ erase: false, hand: true });
    await page.locator('[data-cmd="paint"]').tap();
    expect(await flags()).toEqual({ erase: false, hand: false });
  });

  test("Clear level needs a second tap", async ({ page }) => {
    await openRibbonEditor(page);
    await page.getByRole("tab", { name: "File" }).tap();
    const clear = page.locator('[data-cmd="clear-level"]');
    expect(await groundAt(page, 0, 10)).not.toBe(-1);
    await clear.tap();
    await expect(clear).toHaveClass(/is-armed/);
    expect(await groundAt(page, 0, 10)).not.toBe(-1);
    await clear.tap();
    await expect.poll(() => groundAt(page, 0, 10)).toBe(-1);
  });

  test("Play hides the ribbon for the game and it comes back after", async ({ page }) => {
    await openRibbonEditor(page);
    await page.locator('.rb-qat [data-cmd="qat-play"]').tap();
    await page.waitForFunction(() => window.__debugGame!.scene.isActive("Play"));
    await expect(page.locator("#ribbon-host")).toBeHidden();
    await page.evaluate(() => {
      const game = window.__debugGame!;
      game.scene.stop("Play");
      game.scene.resume("Editor");
    });
    await expect(page.locator("#ribbon-host")).toBeVisible();
  });

  test("Save writes the level to this device", async ({ page }) => {
    await openRibbonEditor(page);
    const storedLevels = () =>
      page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const req = indexedDB.open("rhopers-game-maker-device", 1);
            req.onupgradeneeded = () => req.result.createObjectStore("files", { keyPath: "id" });
            req.onsuccess = () => {
              const all = req.result.transaction("files", "readonly").objectStore("files").getAll();
              all.onsuccess = () => {
                const count = (all.result as { name: string }[]).filter((f) => f.name.startsWith("level-")).length;
                req.result.close();
                resolve(count);
              };
            };
            req.onerror = () => resolve(-1);
          }),
      );
    // Precondition: nothing saved yet, so the count below can only come from
    // this Save.
    expect(await storedLevels()).toBe(0);
    await page.locator('.rb-qat [data-cmd="qat-save"]').tap();
    await expect.poll(storedLevels).toBe(1);
    await expect(page.locator(".rb-status")).toHaveText("Saved on this device");
  });

  test("leaving the editor takes the ribbon away", async ({ page }) => {
    await openRibbonEditor(page);
    // Through the ribbon's own Menu button, which is the editor's leaveToMenu:
    // it starts Menu from the Editor's scene plugin, and that is what shuts
    // the Editor down. (The game-level scene.start used here first only
    // started Menu alongside a still-running Editor.)
    await page.getByRole("tab", { name: "File" }).tap();
    await page.locator('[data-cmd="menu"]').tap();
    await page.waitForFunction(() => window.__debugGame!.scene.isActive("Menu") && !window.__debugGame!.scene.isActive("Editor"));
    await expect(page.locator("#ribbon-host")).toHaveCount(0);
    expect(await page.evaluate(() => document.body.classList.contains("has-ribbon"))).toBe(false);
  });
});
