import {afterEach,describe,it,expect,vi} from "vitest";
import {authenticateSupabase,refreshSupabaseSession,signOutSupabase} from "./cloud-auth";

const config={url:"https://example.supabase.co/",publishableKey:"publishable-test-key"};
const authData={access_token:"access-1",refresh_token:"refresh-1",expires_in:3600,user:{id:"user-1",email:"owner@example.com"}};
const response=(body:any,status=200)=>({ok:status>=200&&status<300,status,json:async()=>body});
afterEach(()=>vi.unstubAllGlobals());

describe("shared Supabase authentication for desktop and web",()=>{
 it("uses one password sign-in and resolves the same active organisation membership",async()=>{
  const fetchMock=vi.fn()
   .mockResolvedValueOnce(response(authData))
   .mockResolvedValueOnce(response([{organization_id:"org-1",role:"owner",active:true}]));
  vi.stubGlobal("fetch",fetchMock);
  const result=await authenticateSupabase(" Owner@Example.com ","secret",{url:config.url,publishableKey:config.publishableKey});
  expect(result.session.user.id).toBe("user-1");
  expect(result.membership).toEqual({organizationId:"org-1",role:"owner",active:true});
  expect(fetchMock.mock.calls[0][0]).toBe("https://example.supabase.co/auth/v1/token?grant_type=password");
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({email:"owner@example.com",password:"secret"});
  expect(fetchMock.mock.calls[1][0]).toContain("/rest/v1/elitext_memberships?");
 });
 it("rejects accounts with multiple active organisations rather than choosing one silently",async()=>{
  vi.stubGlobal("fetch",vi.fn()
   .mockResolvedValueOnce(response(authData))
   .mockResolvedValueOnce(response([{organization_id:"org-1",role:"owner",active:true},{organization_id:"org-2",role:"admin",active:true}])));
  await expect(authenticateSupabase("owner@example.com","secret",config)).rejects.toThrow(/multiple organisations/i);
 });
 it("refreshes tokens through the shared auth implementation",async()=>{
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(response({...authData,access_token:"access-2",refresh_token:"refresh-2"})));
  const result=await refreshSupabaseSession("refresh-1",config);
  expect(result.accessToken).toBe("access-2");
  expect(result.refreshToken).toBe("refresh-2");
 });
 it("signs out through the shared auth implementation",async()=>{
  const fetchMock=vi.fn().mockResolvedValue(response(null,204));
  vi.stubGlobal("fetch",fetchMock);
  await signOutSupabase("access-1",config);
  expect(fetchMock.mock.calls[0][0]).toBe("https://example.supabase.co/auth/v1/logout?scope=local");
  expect(fetchMock.mock.calls[0][1].headers.get("Authorization")).toBe("Bearer access-1");
 });
});
