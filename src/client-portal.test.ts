import {describe,it,expect} from "vitest";
import fs from "node:fs";
const read=(path:string)=>fs.readFileSync(new URL(path,import.meta.url),"utf8");
const migration=read("../supabase/migrations/20261201000600_client_portal.sql");
const invite=read("../supabase/functions/create-client-portal-invite/index.ts");
const data=read("../supabase/functions/client-portal-data/index.ts");
const portal=read("./web/Portal.tsx");
const admin=read("./web/MasterDataWorkspace.tsx");
const cloud=read("./web/cloud.ts");
const vite=read("../vite.config.ts");
const config=read("../supabase/config.toml");
const workflow=read("../.github/workflows/v311-validation.yml");

describe("V3.11 isolated client portal",()=>{
 it("keeps portal membership separate from staff roles and restricts membership management",()=>{
  expect(migration).toContain("elitext_client_portal_memberships");
  expect(migration).toContain("role in ('owner','admin')");
  expect(migration).toContain("revoke all on public.elitext_client_portal_memberships from anon,authenticated");
  expect(migration).toContain("grant all on public.elitext_client_portal_memberships to service_role");
 });
 it("sends invitations only after verifying an active owner/admin and a client email",()=>{
  expect(invite).toContain('in("role",["owner","admin"])');
  expect(invite).toContain('eq("active",true)');
  expect(invite).toContain("client.email");
  expect(invite).toContain("inviteUserByEmail");
  expect(invite).toContain("/portal.html");
 });
 it("returns only the signed-in client's safe profile and order progress",()=>{
  expect(data).toContain('eq("user_id",authData.user.id).eq("active",true)');
  expect(data).toContain('select("id,name,email,phone,city,country,client_type")');
  expect(data).toContain('select("id,order_number,title,service_name_snapshot,pages,deadline,priority,status,created_at,updated_at")');
  expect(data).not.toContain("writer_id");
  expect(data).not.toContain("invoice_id");
  expect(data).not.toContain("instructions");
  expect(data).not.toContain("rate_cents");
 });
 it("supports invite activation, password login and own-project display without storing tokens",()=>{
  expect(portal).toContain("grant_type=password");
  expect(portal).toContain("Activate portal");
  expect(portal).toContain("/functions/v1/client-portal-data");
  expect(portal).toContain("Your orders");
  expect(portal).not.toContain("localStorage");
  expect(portal).not.toContain("invoice_id");
 });
 it("connects invitations and includes the portal in the build and function validation",()=>{
  expect(admin).toContain("Invite to portal");
  expect(admin).toContain("Revoke portal");
  expect(admin).toContain("Restore portal");
  expect(cloud).toContain("webSetPortalAccess");
  expect(cloud).toContain("webPortalMemberships");
  expect(cloud).toContain("webCreatePortalInvite");
  expect(vite).toContain('portal:page("portal.html")');
  expect(config).toContain("[functions.client-portal-data]");
  expect(workflow).toContain("supabase/functions/client-portal-data/index.ts");
 });
});
