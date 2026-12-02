import type { WebSession } from "./cloud";
export type WebSection="dashboard"|"clients"|"services"|"leads"|"orders"|"campaigns"|"consent"|"onboarding"|"team"|"finance"|"people"|"accounting"|"payroll";
export type WebNavItem={id:WebSection;label:string;table?:"elitext_clients"|"elitext_services"|"elitext_leads"|"elitext_orders";visible:(session:WebSession,permissions:string[])=>boolean};
type WebNavGroup={id:string;label:string;items:WebNavItem[]};
const admin=(s:WebSession)=>s.role==="owner"||s.role==="admin";
const has=(p:string[],g:string[])=>p.some(x=>g.includes(x));
/** Only real browser workspaces are registered here; no cosmetic links to missing pages. */
export const WEB_NAV_GROUPS:WebNavGroup[]=[\n{id:"workspace",label:"Workspace",items:[{id:"dashboard",label:"Dashboard",visible:()=>true}]},
{id:"work",label:"Sales & Delivery",items:[
{id:"leads",label:"Leads",table:"elitext_leads",visible:()=>true},{id:"clients",label:"Clients",table:"elitext_clients",visible:()=>true},{id:"orders",label:"Orders",table:"elitext_orders",visible:()=>true},{id:"services",label:"Services & Pricing",table:"elitext_services",visible:()=>true},{id:"campaigns",label:"Campaigns",visible:s=>admin(s)},{id:"consent",label:"Contact Consent",visible:s=>admin(s)},{id:"onboarding",label:"Client Onboarding",visible:s=>admin(s)}]},
{id:"finance",label:"Finance",items:[{id:"finance",label:"Finance",visible:(s,p)=>admin(s)||has(["finance.view","finance.manage"],p)},{id:"accounting",label:"Accounting",visible:(s,p)=>admin(s)||has(["accounting.view","accounting.post","accounting.manage"],p)}]},
{id:"people",label:"HR & Payroll",items:[{id:"people",label:"People & HR",visible:(s,p)=>admin(s)||has(["hr.view","hr.manage"],p)},{id:"payroll",label:"Payroll",visible:(s,p)=>admin(s)||has(["payroll.view","payroll.prepare","payroll.approve","payroll.approve_l1","payroll.pay","payroll.config"],p)}]},
{id:"admin",label:"Administration",items:[{id:"team",label:"Team Access",visible:s=>admin(s)}]}];
export const WEB_SECTIONS:WebNavItem[]=WEB_NAV_GROUPS.flatMap(g=>g.items);
export function visibleWebGroups(session:WebSession,permissions:string[]){return WEB_NAV_GROUPS.map(g=>({...g,items:g.items.filter(i=>i.visible(session,permissions))})).filter(g=>g.items.length>0)}
