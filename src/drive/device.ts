import { DeviceStore } from "./deviceStore";
import { openDeviceBackend } from "./indexedDbBackend";

let storePromise: Promise<DeviceStore> | null = null;

/** The one device store for this page load, opened on first use. */
export function deviceStore(): Promise<DeviceStore> {
  if (!storePromise) storePromise = openDeviceBackend().then((backend) => new DeviceStore(backend));
  return storePromise;
}
