import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const capabilities = JSON.parse(
  readFileSync(resolve(process.cwd(), "src-tauri/capabilities/default.json"), "utf8"),
);
const tauri = JSON.parse(
  readFileSync(resolve(process.cwd(), "src-tauri/tauri.conf.json"), "utf8"),
);

describe("desktop security boundaries", () => {
  it("limits filesystem scope to application backups and configuration", () => {
    const scopes = capabilities.permissions.filter(
      (permission: any) => permission && typeof permission === "object" && permission.identifier === "fs:scope",
    );
    expect(scopes).toHaveLength(1);
    expect(scopes[0].allow).toEqual(
      expect.arrayContaining([{ path: "$APPCONFIG" }, { path: "$APPCONFIG/**" }]),
    );
    expect(scopes[0].allow).not.toContainEqual({ path: "**" });
  });

  it("does not grant unrestricted opening of arbitrary filesystem paths", () => {
    expect(
      capabilities.permissions.some(
        (permission: any) =>
          permission === "opener:allow-open-path" ||
          (permission && typeof permission === "object" && permission.identifier === "opener:allow-open-path"),
      ),
    ).toBe(false);
  });

  it("sets a restrictive production CSP and limits network connections to Supabase", () => {
    const csp = tauri.app.security.csp;
    expect(csp["default-src"]).toEqual(["'self'"]);
    expect(csp["connect-src"]).toContain("https://tcccvqwwpyecnoasoqmg.supabase.co");
    expect(csp["connect-src"]).toContain("wss://tcccvqwwpyecnoasoqmg.supabase.co");
    expect(csp["connect-src"]).not.toContain("https:");
    expect(csp["form-action"]).toEqual(["'self'"]);
    expect(csp["frame-src"]).toEqual(["'self'", "data:", "blob:"]);
    expect(tauri.app.security.devCsp["frame-src"]).toEqual(["'self'", "data:", "blob:"]);
  });

  it("does not automatically open export paths outside the app-controlled scope", () => {
    const source = readFileSync(resolve(process.cwd(), "src/lib.ts"), "utf8");
    expect(source).not.toContain("openPath(");
  });
});
