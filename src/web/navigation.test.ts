import {describe,it,expect} from "vitest";
import {WEB_NAV_GROUPS,WEB_SECTIONS,visibleWebGroups} from "./navigation";
import type {WebSession} from "./cloud";
const owner={role:"owner"} as WebSession,staff={role:"staff"} as WebSession;
describe("V14.0 browser navigation parity",()=>{
 it("uses the desktop navigation group hierarchy",()=>{expect(WEB_NAV_GROUPS.map(g=>g.label)).toEqual(["Workspace","Sales & Delivery","Production & Quality","Finance","HR & Payroll","Reports","Administration"])});
 it("registers all desktop navigation routes",()=>{expect(WEB_SECTIONS.map(s=>s.id)).toEqual(["dashboard","calendar","tasks","my","leads","journey","clients","orders","services","campaigns","consent","onboarding","production","invoices","payments","credit-notes","refunds","expenses","suppliers","accounting","owner","people","writers","attendance","writer-earnings","payroll","billing-reports","analytics","users","settings"])});
 it("limits unprivileged staff to their assigned operational workspace",()=>{expect(visibleWebGroups(staff,[]).flatMap(g=>g.items.map(i=>i.id))).toEqual(["dashboard","calendar","tasks"])});
 it("exposes only permission-granted finance and people workspaces",()=>{const ids=visibleWebGroups(staff,["sales.view","clients.view","orders.view","services.view","invoices.view","payments.view","expenses.view","accounting.view","hr.view","payroll.view","reports.view"]).flatMap(g=>g.items.map(i=>i.id));for(const id of ["invoices","payments","credit-notes","refunds","expenses","suppliers","accounting","people","attendance","payroll","billing-reports"])expect(ids).toContain(id);expect(ids).not.toContain("users")});
 it("exposes analytics only when the matching report permission is granted",()=>{const ids=visibleWebGroups(staff,["analytics.writers"]).flatMap(g=>g.items.map(i=>i.id));expect(ids).toContain("analytics");expect(ids).not.toContain("owner")});
 it("exposes settings only to users with settings permissions",()=>{const ids=visibleWebGroups(staff,["settings.view"]).flatMap(g=>g.items.map(i=>i.id));expect(ids).toContain("settings");expect(ids).not.toContain("users")});
 it("exposes workspaces to desktop edit and assignment permissions",()=>{const ids=visibleWebGroups(staff,["sales.edit","clients.edit","orders.assign","services.edit","invoices.edit","payments.edit","hr.edit","users.manage"]).flatMap(g=>g.items.map(i=>i.id));for(const id of ["leads","clients","orders","services","invoices","payments","people","users"])expect(ids).toContain(id)});
 it("maps the desktop writer earnings permission to its workspace",()=>{const ids=visibleWebGroups(staff,["earnings.view"]).flatMap(g=>g.items.map(i=>i.id));expect(ids).toContain("writer-earnings")});
 it("keeps all desktop navigation routes visible to owners",()=>{expect(visibleWebGroups(owner,[]).flatMap(g=>g.items)).toHaveLength(30)});
});
