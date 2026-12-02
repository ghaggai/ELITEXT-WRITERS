import {describe,it,expect} from "vitest";
import {WEB_NAV_GROUPS,WEB_SECTIONS,visibleWebGroups} from "./navigation";
import type {WebSession} from "./cloud";
const owner={role:"owner"} as WebSession,staff={role:"staff"} as WebSession;
describe("V14 browser navigation",()=>{
it("groups every implemented browser workspace",()=>{expect(WEB_NAV_GROUPS.map(g=>g.label)).toEqual(["Workspace","Sales & Delivery","Finance","HR & Payroll","Administration"]);expect(WEB_SECTIONS).toHaveLength(13)});
it("limits unprivileged staff to operational workspaces",()=>{expect(visibleWebGroups(staff,[]).flatMap(g=>g.items.map(i=>i.id))).toEqual(["dashboard","leads","clients","orders","services"])});
it("exposes granted finance and people workspaces",()=>{const ids=visibleWebGroups(staff,["finance.view","accounting.view","hr.view","payroll.view"]).flatMap(g=>g.items.map(i=>i.id));for(const id of ["finance","accounting","people","payroll"])expect(ids).toContain(id);expect(ids).not.toContain("team")});
it("keeps all implemented workspaces visible to owners",()=>{expect(visibleWebGroups(owner,[]).flatMap(g=>g.items)).toHaveLength(13)});
});
