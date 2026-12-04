import { describe, it, expect } from "vitest";
import fs from "node:fs";

const read = (path: string) => fs.readFileSync(new URL(path, import.meta.url), "utf8");
const tauri = JSON.parse(read("../src-tauri/tauri.conf.json"));
const capabilities = JSON.parse(read("../src-tauri/capabilities/default.json"));
const appSource = read("./lib.ts");
const onboarding = read("../supabase/functions/submit-onboarding/index.ts");
const dbHardening = read("../supabase/migrations/20261204081207_v1_release_security_hardening.sql");

describe("V1.0.0 release security hardening", () => {
  it("enforces CSP in production and Tauri development", () => {
    const production = tauri.app.security.csp;
    const development = tauri.app.security.devCsp;
    expect(production).not.toBeNull();
    expect(development).not.toBeNull();
    expect(production["default-src"]).toContain("'self'");
    expect(production["connect-src"]).toContain("ipc:");
    expect(production["connect-src"]).toContain("https://tcccvqwwpyecnoasoqmg.supabase.co");
    expect(production["object-src"]).toContain("'none'");
    expect(development["connect-src"]).toContain("ws://localhost:1420");
  });

  it("does not grant unrestricted filesystem access", () => {
    const fsScope = capabilities.permissions.find((item: any) => item?.identifier === "fs:scope");
    expect(fsScope).toBeTruthy();
    expect(fsScope.allow.map((item: any) => item.path).sort()).toEqual(["$APPCONFIG", "$APPCONFIG/**"]);
    expect(JSON.stringify(capabilities.permissions)).not.toContain('"path": "**"');
    expect(capabilities.permissions.some((item: any) =>
      item === "opener:allow-open-path" || item?.identifier === "opener:allow-open-path")).toBe(false);
    expect(appSource).not.toContain("openPath(");
  });

  it("requires organisation owners to configure payment details locally", () => {
    const start = appSource.indexOf("const DEF:any=");
    const end = appSource.indexOf("};", start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const defaults = appSource.slice(start, end + 2);
    const value = (key: string) => new RegExp(key + ':"([^"]*)"').exec(defaults)?.[1];
    for (const key of ["email", "bank_holder", "bank_name", "bank_account", "bank_routing", "bank_swift", "bank_address", "remitly_name", "remitly_phone"]) {
      expect(value(key)).toBe("");
    }
  });

  it("uses compare-and-set semantics for stale onboarding submissions", () => {
    expect(onboarding).toContain('.lt("processing_at",staleBefore)');
    expect(onboarding).toContain('.eq("status","processing")');
  });

  it("moves security-definer permission checks behind private-schema wrappers", () => {
    expect(dbHardening).toContain("private.elitext_has_permission");
    expect(dbHardening).toContain("private.elitext_is_org_admin");
    expect(dbHardening).toContain("security invoker");
    expect(dbHardening).toContain("regexp_replace");
  });
});
