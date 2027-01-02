import { describe, expect, it } from "vitest";
import { DEVICE_APP_FOLDER_ID, DeviceStore, MemoryBackend } from "./deviceStore";

function store() {
  let t = 0;
  return new DeviceStore(new MemoryBackend(), () => `2027-01-02T00:00:0${t++}Z`);
}

describe("DeviceStore", () => {
  it("finds a created file by name in its folder, and not in another", async () => {
    const s = store();
    const folder = await s.ensureAppFolder();
    expect(folder).toBe(DEVICE_APP_FOLDER_ID);
    await s.createFile(folder, "level-a.json", "{}", { kind: "level" });
    expect((await s.findFileByName(folder, "level-a.json"))?.appProperties).toEqual({ kind: "level" });
    expect(await s.findFileByName("other", "level-a.json")).toBeNull();
  });

  it("merges appProperties on update, as Drive's PATCH does", async () => {
    const s = store();
    const meta = await s.createFile(DEVICE_APP_FOLDER_ID, "a", "one", { kind: "level", profile: "mike" });
    await s.updateFileContent(meta.id, "two", { profile: "gabriel" });
    expect(await s.getFileContent(meta.id)).toBe("two");
    expect((await s.listFiles(DEVICE_APP_FOLDER_ID))[0].appProperties).toEqual({ kind: "level", profile: "gabriel" });
  });

  it("hides a trashed file from list and find but keeps its content readable", async () => {
    const s = store();
    const meta = await s.createFile(DEVICE_APP_FOLDER_ID, "a", "kept", {});
    await s.trashFile(meta.id);
    expect(await s.listFiles(DEVICE_APP_FOLDER_ID)).toEqual([]);
    expect(await s.findFileByName(DEVICE_APP_FOLDER_ID, "a")).toBeNull();
    expect(await s.getFileContent(meta.id)).toBe("kept");
  });

  it("reads back what an earlier store wrote to the same backend", async () => {
    const backend = new MemoryBackend();
    const first = new DeviceStore(backend);
    await first.createFile(DEVICE_APP_FOLDER_ID, "world.json", "w", {});
    const second = new DeviceStore(backend);
    expect((await second.listFiles(DEVICE_APP_FOLDER_ID)).map((f) => f.name)).toEqual(["world.json"]);
  });

  it("does not record a save whose backend write failed", async () => {
    const backend = new MemoryBackend();
    const s = new DeviceStore(backend);
    await s.listFiles(DEVICE_APP_FOLDER_ID);
    backend.put = () => Promise.reject(new Error("quota"));
    await expect(s.createFile(DEVICE_APP_FOLDER_ID, "a", "x", {})).rejects.toThrow("quota");
    expect(await s.listFiles(DEVICE_APP_FOLDER_ID)).toEqual([]);
  });

  it("throws when updating a file that does not exist", async () => {
    await expect(store().updateFileContent("nope", "x", {})).rejects.toThrow();
  });
});
