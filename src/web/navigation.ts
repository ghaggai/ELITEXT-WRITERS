import type { WebSession } from "./cloud";
export type WebSection="dashboard"|"my"|"journey"|"production"|"writers"|"writer-earnings"|"tasks"|"leads"|"clients"|"orders"|"services"|"campaigns"|"consent"|"onboarding"|"invoices"|"payments"|"credit-notes"|"refunds"|"expenses"|"suppliers"|"accounting"|"owner"|"people"|"attendance"|"payroll"|"billing-reports"|"users";
export type WebNavItem={id:WebSection;label:string;table?:"elitext_clients"|"elitext_services"|"elitext_leads"|"elitext_orders";visible:(session:WebSession,permissions:string[])=>boolean};
type WebNavGroup={id:string;label:string;items:WebNavItem[]};
const admin=(s:WebSession)=>s.role==="owner"||s.role==="admin";
const has=(p:string[],g:string[])=>p.some(x=>g.includes(x));
const finance=(s:WebSession,p:string[])=>admin(s)||has(p,["finance.view","finance.manage"]);
const hr=(s:WebSession,p:string[])=>admin(s)||has(p,["hr.view","hr.manage"]);
const accounting=(s:WebSession,p:string[])=>admin(s)||has(p,["accounting.view","accounting.post","accounting.manage"]);
const payroll=(s:WebSession,p:string[])=>admin(s)||has(p,["payroll.view","payroll.prepare","payroll.approve","payroll.approve_l1","payroll.pay","payroll.config"]);
/** Navigation follows the desktop information architecture. Every item routes to a working browser workspace. */
export const WEB_NAV_GROUPS:WebNavGroup[]=[
{id:"workspace",label:"Workspace",items:[{id:"dashboard",label:"Dashboard",visible:()=>true},{id:"my",label:"My HR",visible:(s,p)=>admin(s)||p.includes("self.service")}]},
{id:"work",label:"Sales & Delivery",items:[
{id:"journey",label:"Client Journey",visible:(s,p)=>admin(s)||p.includes("workflow.view")||p.includes("orders.view")},{id:"leads",label:"Sales",table:"elitext_leads",visible:(s,p)=>admin(s)||p.includes("sales.view")},{id:"clients",label:"Clients",table:"elitext_clients",visible:(s,p)=>admin(s)||p.includes("clients.view")},{id:"orders",label:"Orders",table:"elitext_orders",visible:(s,p)=>admin(s)||p.includes("orders.view")||p.includes("portal.writer")},{id:"services",label:"Services & Pricing",table:"elitext_services",visible:(s,p)=>admin(s)||p.includes("services.view")},{id:"campaigns",label:"Campaigns",visible:s=>admin(s)},{id:"consent",label:"Contact Consent",visible:s=>admin(s)},{id:"onboarding",label:"Client Onboarding",visible:s=>admin(s)}]},
{id:"production",label:"Production & Quality",items:[{id:"production",label:"Production Board",visible:(s,p)=>admin(s)||p.includes("production.view")||p.includes("orders.view")||p.includes("orders.assign")},{id:"writers",label:"Writers & Rates",visible:(s,p)=>admin(s)||p.includes("writers.view")||p.includes("writers.manage")||p.includes("writers.rates")||p.includes("portal.writer")},{id:"writer-earnings",label:"Writer Earnings",visible:(s,p)=>admin(s)||p.some(x=>x.startsWith("writer_earnings."))||p.includes("portal.writer")},{id:"tasks",label:"Tasks",visible:()=>true}]},
{id:"finance",label:"Finance",items:[
{id:"invoices",label:"Invoices",visible:finance},{id:"payments",label:"Payments",visible:finance},{id:"credit-notes",label:"Credit notes",visible:finance},{id:"refunds",label:"Refunds",visible:finance},{id:"expenses",label:"Expenses",visible:finance},{id:"suppliers",label:"Suppliers",visible:finance},{id:"accounting",label:"Accounting",visible:accounting},{id:"owner",label:"Owner's Pay",visible:(s,p)=>admin(s)||p.includes("owner.view")||p.includes("owner.manage")}]},
{id:"people",label:"HR & Payroll",items:[
{id:"people",label:"Employees",visible:hr},{id:"attendance",label:"Attendance & Leave",visible:hr},{id:"payroll",label:"Payroll",visible:payroll}]},
{id:"reports",label:"Reports",items:[{id:"billing-reports",label:"Billing Reports",visible:(s,p)=>admin(s)||p.includes("reports.view")}]},
{id:"admin",label:"Administration",items:[{id:"users",label:"Users & Roles",visible:s=>admin(s)}]}
];
export const WEB_SECTIONS:WebNavItem[]=WEB_NAV_GROUPS.flatMap(g=>g.items);
export function visibleWebGroups(session:WebSession,permissions:string[]){return WEB_NAV_GROUPS.map(g=>({...g,items:g.items.filter(i=>i.visible(session,permissions))})).filter(g=>g.items.length>0)}
