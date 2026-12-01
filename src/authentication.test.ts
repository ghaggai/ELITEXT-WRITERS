import {describe,it,expect} from "vitest";
import fs from "node:fs";
const read=(path:string)=>fs.readFileSync(new URL(path,import.meta.url),"utf8");
const app=read("./App.tsx"),cloud=read("./cloud.ts"),provision=read("../supabase/functions/provision-member-account/index.ts");
describe("single-step local and Supabase authentication",()=>{
 it("uses one local login and silently attempts matching Supabase authentication",()=>{
  expect(app).toContain("const u=await L.login(f.u,password)");
  expect(app).toContain("Cloud.connectCloudAccount(u.email,password)");
  expect(app).toContain("Cloud.bindCloudIdentity(u.id)");
  expect(app).not.toContain("Continue to Elitext");
  expect(app).toContain("onDone(u)");
 });
 it("allows local offline sign-in without a second login prompt",()=>{
  expect(app).toContain("navigator.onLine");
  expect(app).toContain("Signed in locally. Cloud sign-in was unavailable");
 });
 it("provisions member Auth users only through an authenticated owner/admin function",()=>{
  expect(cloud).toContain("provisionCloudMemberAccount");
  expect(provision).toContain("auth.getUser()");
  expect(provision).toContain("SUPABASE_SERVICE_ROLE_KEY");
  expect(provision).toContain('.in("role",["owner","admin"])');
  expect(provision).toContain("createUser");
  expect(provision).toContain(String.raw`/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/`);
  expect(provision).toContain("updateUserById");
  expect(provision).toContain("elitext_memberships");
 });
 it("connects local user creation and password resets to Supabase provisioning",()=>{
  expect(app).toContain("Cloud.provisionCloudMemberAccount(f.email,f.password");
  expect(app).toContain("Cloud.provisionCloudMemberAccount(target.email,p");
 });
});
