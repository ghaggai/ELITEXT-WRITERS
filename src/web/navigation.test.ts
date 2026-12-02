import {describe,it,expect} from "vitest";
import {WEB_NAV_GROUPS,WEB_SECTIONS,visibleWebGroups} from "./navigation";
import type {WebSession} from "./cloud";
const owner={role:"owner"} as WebSession,staff={role:"staff"} as WebSession;
describe("V14 desktop-aligned browser navigation",()=>{
it("uses the desktop workspace group hierarchy",()=>{expect(WEB_NAV_GROUPS.map(g=>g.label)).toEqual(["Workspace","Sales & Delivery","Production & Quality","Finance","HR & Payroll","Reports","Administration"])});
it("registers real browser workspaces for all currently supported parity modules",()=>{expect(WEB_SECTIONS.map(s=>s.id)).toEqual(["dashboard","my","journey","leads","clients","orders","services","campaigns","consent","onboarding","production","writers","writer-earnings","tasks","invoices","payments","credit-notes","refunds","expenses","suppliers","accounting","owner","people","attendance","payroll","billing-reports","users"])});
it("limits unprivileged staff to operational workspaces",()=>{expect(visibleWebGroups(staff,[]).flatMap(g=>g.items.map(i=>i.id))).toEqual(["dashboard","tasks"])});
it("exposes only permission-granted finance and people workspaces",()=>{const ids=visibleWebGroups(staff,["sales.view","clients.view","orders.view","services.view","finance.view","accounting.view","hr.view","payroll.view","reports.view"]).flatMap(g=>g.items.map(i=>i.id));for(const id of ["invoices","payments","credit-notes","refunds","expenses","suppliers","accounting","owner","people","attendance","payroll","billing-reports"])expect(ids).toContain(id);expect(ids).not.toContain("users")});
it("keeps all implemented workspaces visible to owners",()=>{expect(visibleWebGroups(owner,[]).flatMap(g=>g.items)).toHaveLength(27)});
});
