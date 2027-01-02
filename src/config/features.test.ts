import { describe, expect, it } from "vitest";
import { resolveFeatures } from "./features";

describe("resolveFeatures", () => {
  it("is all off by default, so the live build is unchanged", () => {
    expect(resolveFeatures({ env: {}, search: "" })).toEqual({ ribbon: false, deviceSaving: false });
  });
  it("turns on from the preview build's env vars", () => {
    expect(resolveFeatures({ env: { VITE_RIBBON: "1", VITE_SAVE_TO: "device" }, search: "" })).toEqual({ ribbon: true, deviceSaving: true });
  });
  it("turns on from the query string for one page load", () => {
    expect(resolveFeatures({ env: {}, search: "?ribbon=1&save=device" })).toEqual({ ribbon: true, deviceSaving: true });
  });
  it("ignores other values", () => {
    expect(resolveFeatures({ env: { VITE_RIBBON: "0", VITE_SAVE_TO: "drive" }, search: "?ribbon=yes" })).toEqual({ ribbon: false, deviceSaving: false });
  });
});
