import {describe,it,expect} from "vitest";
import {NAV_GROUPS,NAV_ITEMS,canSee,visibleGroups,groupOf} from "./nav";
import {PERMS,ROLE_DEFAULTS} from "./security";

/* Access rules exactly as V3.8b had them. Regrouping the menu must never grant or remove access. */
const OLD:Record<string,string|string[]|undefined>={dashboard:undefined,calendar:undefined,tasks:undefined,orders:["orders.view","portal.writer"],writers:"writers.view",earnings:["earnings.view","portal.writer"],clients:"clients.view",sales:"sales.view",journey:"workflow.view",owner:"owner.view",invoices:"invoices.view",payments:"payments.view",services:"services.view",reports:"reports.view",accounting:"accounting.view",hr:"hr.view",payroll:"payroll.view",analytics:["analytics.writers","analytics.staff"],my:"self.service",expenses:["expenses.submit","expenses.view","expenses.approve","expenses.approve_final","expenses.pay"],settings:"settings.view",users:"users.manage"};
type Has=(p:string)=>boolean;
const oldSee=(k:string,can:Has)=>{const p=OLD[k];return !p||([] as string[]).concat(p).some(can)};
/* V3.8b reached Suppliers through a tab in Accounting, or a tab in Expenses. HR attendance and leave were tabs in HR. */
const expected=(k:string,can:Has)=>k==="credit-notes"?can("*")||can("invoices.view"):k==="refunds"?can("*")||can("payments.view"):k==="intelligence"?can("*")||can("production.view")||can("talent.view")||can("analytics.profitability"):k==="suppliers"?oldSee("accounting",can)||(oldSee("expenses",can)&&(can("suppliers.view")||can("expenses.configure"))):k==="attendance"?oldSee("hr",can):oldSee(k,can);
const check=(granted:string[])=>{const can:Has=p=>granted.includes(p);for(const i of NAV_ITEMS)expect([i.key,granted.join(),canSee(i.key,can)]).toEqual([i.key,granted.join(),expected(i.key,can)])};
const ALL=PERMS.map(p=>p[0]);

describe("navigation",()=>{
 it("keeps every V3.8b section, and lists each section once",()=>{const keys=NAV_ITEMS.map(i=>i.key);expect(new Set(keys).size).toBe(keys.length);for(const k of Object.keys(OLD))expect(keys).toContain(k);expect(keys.filter(k=>!(k in OLD)).sort()).toEqual(["attendance","credit-notes","intelligence","refunds","suppliers"])});
 it("places employees, writers, attendance, earnings and payroll together under HR & Payroll",()=>{for(const k of ["hr","writers","attendance","earnings","payroll"])expect(groupOf(k)?.label).toBe("HR & Payroll")});
 it("gives every role the same access as before",()=>{for(const r of Object.values(ROLE_DEFAULTS))check(r.p);check(ALL);check([])});
 it("gives every single permission and every pair of permissions the same access as before",()=>{for(let a=0;a<ALL.length;a++)for(let b=a;b<ALL.length;b++)check([ALL[a],ALL[b]])},60000);
 it("hides empty groups",()=>{expect(visibleGroups(()=>false).map(g=>g.key)).toEqual(["workspace"]);expect(visibleGroups(()=>true).length).toBe(NAV_GROUPS.length)});
});
