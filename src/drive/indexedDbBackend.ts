import { DeviceBackend, DeviceRecord, MemoryBackend } from "./deviceStore";

const DB_NAME = "rhopers-game-maker-device";
const STORE = "files";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

class IndexedDbBackend implements DeviceBackend {
  readonly durable = true;
  constructor(private readonly db: IDBDatabase) {}

  async loadAll(): Promise<DeviceRecord[]> {
    const tx = this.db.transaction(STORE, "readonly");
    return request(tx.objectStore(STORE).getAll() as IDBRequest<DeviceRecord[]>);
  }

  put(record: DeviceRecord): Promise<void> {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(record);
      // Resolved on the transaction's complete, not the request's success: a
      // request can succeed and its transaction still abort (quota), and only
      // `complete` means the write is on disk.
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("Device save was aborted"));
    });
  }
}

/**
 * IndexedDB where the browser allows it, else memory for this visit only.
 *
 * The fallback is not hypothetical: a page inside a sandboxed frame can find
 * `indexedDB` missing or throwing on open. An editor that saves for this visit
 * and says so is better than one that cannot open; `durable` is how the editor
 * knows which of the two it is running.
 */
export async function openDeviceBackend(): Promise<DeviceBackend> {
  try {
    if (typeof indexedDB === "undefined") return new MemoryBackend();
    const openReq = indexedDB.open(DB_NAME, 1);
    openReq.onupgradeneeded = () => {
      if (!openReq.result.objectStoreNames.contains(STORE)) openReq.result.createObjectStore(STORE, { keyPath: "id" });
    };
    const db = await request(openReq);
    // Best effort: on iPad, Safari can clear site data after a week without a
    // visit unless storage is persistent (WebKit storage policy). A refusal
    // changes nothing here; it only means the export reminder matters more.
    void navigator.storage?.persist?.().catch(() => false);
    return new IndexedDbBackend(db);
  } catch {
    return new MemoryBackend();
  }
}
