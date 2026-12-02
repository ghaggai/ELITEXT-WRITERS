// @vitest-environment jsdom
import {afterEach,describe,it,expect,vi} from "vitest";
import {clearWebSession,requestWebPasswordReset,restoreWebSession,saveWebSession} from "./web/session-store";
import type {WebSession} from "./web/cloud";

const sample:WebSession={
 accessToken:"access-token",refreshToken:"refresh-token",expiresAt:Math.floor(Date.now()/1000)+3600,
 user:{id:"user-1",email:"owner@example.com"},organizationId:"org-1",role:"owner"
};
afterEach(()=>{clearWebSession();vi.unstubAllGlobals();});

describe("browser session persistence",()=>{
 it("stores and restores an active owner session in the current browser tab",async()=>{
  saveWebSession(sample);
  const restored=await restoreWebSession();
  expect(restored).toEqual(sample);
 });
 it("restores an active staff session for the read-only browser workspace",async()=>{
  const staff={...sample,role:"staff"};
  saveWebSession(staff);
  expect(await restoreWebSession()).toEqual(staff);
 });
 it("rejects unsupported membership roles",async()=>{
  saveWebSession({...sample,role:"client"});
  expect(await restoreWebSession()).toBeNull();
  expect(sessionStorage.getItem("elitext.web.session.v1")).toBeNull();
 });
 it("refreshes an expiring session and persists the rotated refresh token",async()=>{
  const expiring={...sample,expiresAt:Math.floor(Date.now()/1000)+10};
  saveWebSession(expiring);
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue({
   ok:true,json:async()=>({access_token:"new-access",refresh_token:"new-refresh",expires_in:3600})
  }));
  const restored=await restoreWebSession({supabaseUrl:"https://example.supabase.co",publishableKey:"test-publishable-key"});
  expect(restored?.accessToken).toBe("new-access");
  expect(restored?.refreshToken).toBe("new-refresh");
  expect(JSON.parse(sessionStorage.getItem("elitext.web.session.v1")||"{}").refreshToken).toBe("new-refresh");
 });
 it("requests recovery email with the dedicated password reset page as redirect",async()=>{
  const fetchMock=vi.fn().mockResolvedValue({ok:true,json:async()=>null});
  vi.stubGlobal("fetch",fetchMock);
  await requestWebPasswordReset("owner@example.com",{supabaseUrl:"https://example.supabase.co",publishableKey:"test-publishable-key"});
  expect(fetchMock).toHaveBeenCalledWith(
   "https://example.supabase.co/auth/v1/recover?redirect_to="+encodeURIComponent(window.location.origin+"/password-reset.html"),
   expect.objectContaining({method:"POST",body:JSON.stringify({email:"owner@example.com"})})
  );
 });
 it("clears malformed stored session data",async()=>{
  sessionStorage.setItem("elitext.web.session.v1","not-json");
  expect(await restoreWebSession()).toBeNull();
  expect(sessionStorage.getItem("elitext.web.session.v1")).toBeNull();
 });
});
