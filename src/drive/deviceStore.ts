/**
 * A stand-in for the handful of Google Drive calls this app makes (see
 * driveClient.ts), kept in this browser instead of in a Google account.
 *
 * It exists for one reason, measured rather than assumed: a preview link that
 * opens inside another site's frame (a claude.ai page, say) cannot run Google's
 * sign-in at all, so a tablet test of the editor could not save one level. The
 * plan's phase 0 makes saving local-first; this is the first slice of that,
 * switched on by `features().deviceSaving` and off everywhere else.
 *
 * It mirrors Drive at the *file* level (name, parent folder, appProperties,
 * text content, trashed) rather than offering a new storage API, so every
 * library that already speaks driveClient — levels, worlds, skins, things,
 * music, backgrounds, games — works unchanged on top of it. That is the same
 * seam tests/e2e/support/mockDrive.ts mocks at, one layer further in.
 *
 * Phaser-free, and the IndexedDB part sits behind `DeviceBackend`, so the
 * file rules are unit-tested against an in-memory backend.
 */

export interface DeviceFileMeta {
  id: string;
  name: string;
  modifiedTime?: string;
  appProperties?: Record<string, string>;
}

export interface DeviceRecord {
  id: string;
  name: string;
  parent: string;
  appProperties: Record<string, string>;
  content: string;
  trashed: boolean;
  modifiedTime: string;
}

export interface DeviceBackend {
  /** Every record, trashed ones included. */
  loadAll(): Promise<DeviceRecord[]>;
  put(record: DeviceRecord): Promise<void>;
  /** False when nothing outlives this page load. */
  readonly durable: boolean;
}

export const DEVICE_APP_FOLDER_ID = "device-app-folder";

export class MemoryBackend implements DeviceBackend {
  readonly durable = false;
  private readonly records = new Map<string, DeviceRecord>();
  async loadAll(): Promise<DeviceRecord[]> {
    return [...this.records.values()].map((r) => ({ ...r, appProperties: { ...r.appProperties } }));
  }
  async put(record: DeviceRecord): Promise<void> {
    this.records.set(record.id, { ...record, appProperties: { ...record.appProperties } });
  }
}

function toMeta(record: DeviceRecord): DeviceFileMeta {
  return { id: record.id, name: record.name, modifiedTime: record.modifiedTime, appProperties: { ...record.appProperties } };
}

export class DeviceStore {
  private records: Map<string, DeviceRecord> | null = null;
  private loading: Promise<Map<string, DeviceRecord>> | null = null;
  private counter = 0;

  constructor(
    private readonly backend: DeviceBackend,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  get durable(): boolean {
    return this.backend.durable;
  }

  /** Loaded once and then served from memory; every write goes through to the
   * backend before the call resolves, so "saved" is only ever said once the
   * write has landed (CLAUDE.md: never announce a save you have not seen land). */
  private load(): Promise<Map<string, DeviceRecord>> {
    if (this.records) return Promise.resolve(this.records);
    if (!this.loading) {
      this.loading = this.backend.loadAll().then((all) => {
        this.records = new Map(all.map((r) => [r.id, r]));
        return this.records;
      });
    }
    return this.loading;
  }

  private newId(): string {
    this.counter += 1;
    const random = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random()).slice(2);
    return `device-${random}-${this.counter}`;
  }

  ensureAppFolder(): Promise<string> {
    return Promise.resolve(DEVICE_APP_FOLDER_ID);
  }

  async findFileByName(folderId: string, name: string): Promise<DeviceFileMeta | null> {
    const records = await this.load();
    for (const record of records.values()) {
      if (!record.trashed && record.parent === folderId && record.name === name) return toMeta(record);
    }
    return null;
  }

  async listFiles(folderId: string): Promise<DeviceFileMeta[]> {
    const records = await this.load();
    return [...records.values()].filter((r) => !r.trashed && r.parent === folderId).map(toMeta);
  }

  async createFile(folderId: string, name: string, content: string, appProperties: Record<string, string>): Promise<DeviceFileMeta> {
    const records = await this.load();
    const record: DeviceRecord = {
      id: this.newId(),
      name,
      parent: folderId,
      appProperties: { ...appProperties },
      content,
      trashed: false,
      modifiedTime: this.now(),
    };
    await this.backend.put(record);
    records.set(record.id, record);
    return toMeta(record);
  }

  /** Drive's PATCH merges appProperties key by key rather than replacing the
   * set, and the libraries above were written against that, so this does too. */
  async updateFileContent(fileId: string, content: string, appProperties: Record<string, string>): Promise<void> {
    const records = await this.load();
    const existing = records.get(fileId);
    if (!existing) throw new Error(`No file ${fileId} on this device`);
    const next: DeviceRecord = {
      ...existing,
      content,
      appProperties: { ...existing.appProperties, ...appProperties },
      modifiedTime: this.now(),
    };
    await this.backend.put(next);
    records.set(fileId, next);
  }

  async getFileContent(fileId: string): Promise<string> {
    const records = await this.load();
    const record = records.get(fileId);
    if (!record) throw new Error(`No file ${fileId} on this device`);
    return record.content;
  }

  /** Trashed, not removed, the same safety margin Drive's own Trash gives. */
  async trashFile(fileId: string): Promise<void> {
    const records = await this.load();
    const record = records.get(fileId);
    if (!record) return;
    const next = { ...record, trashed: true, modifiedTime: this.now() };
    await this.backend.put(next);
    records.set(fileId, next);
  }
}
