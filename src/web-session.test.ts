// @vitest-environment jsdom
import {afterEach,describe,it,expect,vi} from "vitest";
import {clearWebSession,restoreWebSession,saveWebSession} from "./web/session-store";
import type {WebSession} from "./web/cloud";

const sample:WebSession={
 accessToken:"access-token",refreshToken:"refresh-token",expiresAt:Math.floor(Date.now()/1000)+3600,
 user:{id:"user-1",email:"owner@example.com"},organizationId:"org-1",role:"owner"
};
afterEach(()=>{clearWebSession();vi.unstubAllGlobals();vi.unstubAllEnvs();});

describe("browser session persistence",()=>{
 it("stores and restores an active owner session in the current browser tab",async()=>{
  saveWebSession(sample);
  const restored=await restoreWebSession();
  expect(restored).toEqual(sample);
 });
 it("refreshes an expiring session and persists the rotated refresh token",async()=>{
  const expiring={...sample,expiresAt:Math.floor(Date.now()/1000)+10};
  saveWebSession(expiring);
  vi.stubEnv("VITE_SUPABASE_URL","https://example.supabase.co");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY","test-publishable-key");
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue({
   ok:true,json:async()=>({access_token:"new-access",refresh_token:"new-refresh",expires_in:3600})
  }));
  const restored=await restoreWebSession();
  expect(restored?.accessToken).toBe("new-access");
  expect(restored?.refreshToken).toBe("new-refresh");
  expect(JSON.parse(sessionStorage.getItem("elitext.web.session.v1")||"{}").refreshToken).toBe("new-refresh");
 });
 it("clears malformed stored session data",async()=>{
  sessionStorage.setItem("elitext.web.session.v1","not-json");
  expect(await restoreWebSession()).toBeNull();
  expect(sessionStorage.getItem("elitext.web.session.v1")).toBeNull();
 });
});
