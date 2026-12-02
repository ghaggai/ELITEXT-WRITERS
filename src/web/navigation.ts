import type { WebSession } from "./cloud";
export type WebSection="dashboard"|"tasks"|"my"|"leads"|"journey"|"clients"|"orders"|"services"|"campaigns"|"consent"|"onboarding"|"production"|"invoices"|"payments"|"credit-notes"|"refunds"|"expenses"|"suppliers"|"accounting"|"owner"|"people"|"writers"|"attendance"|"writer-earnings"|"payroll"|"billing-reports"|"analytics"|"users"|"settings";
export type WebNavItem={id:WebSection;label:string;icon:string;table?:"elitext_clients"|"elitext_services"|"elitext_leads"|"elitext_orders";visible:(session:WebSession,permissions:string[])=>boolean};
type WebNavGroup={id:string;label:string;items:WebNavItem[]};
const admin=(s:WebSession)=>s.role==="owner"||s.role==="admin";
const has=(p:string[],...keys:string[])=>keys.some(x=>p.includes(x));
const accounting=(s:WebSession,p:string[])=>admin(s)||has(p,"accounting.view","accounting.post","accounting.manage");
const payroll=(s:WebSession,p:string[])=>admin(s)||has(p,"payroll.view","payroll.prepare","payroll.approve","payroll.approve_l1","payroll.pay","payroll.config");
export const WEB_NAV_GROUPS:WebNavGroup[]=[
{id:"workspace",label:"Workspace",items:[
{id:"dashboard",label:"Dashboard",icon:"home",visible:()=>true},
{id:"tasks",label:"Tasks",icon:"check",visible:()=>true},
{id:"my",label:"My HR",icon:"user",visible:(s,p)=>admin(s)||p.includes("self.service")}]},
{id:"work",label:"Sales & Delivery",items:[
{id:"leads",label:"Sales",icon:"funnel",visible:(s,p)=>admin(s)||p.includes("sales.view")},
{id:"journey",label:"Client Journey",icon:"check",visible:(s,p)=>admin(s)||p.includes("workflow.view")||p.includes("orders.view")},
{id:"clients",label:"Clients",icon:"building",visible:(s,p)=>admin(s)||p.includes("clients.view")},
{id:"orders",label:"Orders",icon:"clipboard",visible:(s,p)=>admin(s)||p.includes("orders.view")||p.includes("portal.writer")},
{id:"services",label:"Services & Pricing",icon:"tag",visible:(s,p)=>admin(s)||p.includes("services.view")},
{id:"campaigns",label:"Campaigns",icon:"chart",visible:s=>admin(s)},
{id:"consent",label:"Contact Consent",icon:"shield",visible:s=>admin(s)},
{id:"onboarding",label:"Client Onboarding",icon:"clipboard",visible:s=>admin(s)}]},
{id:"production",label:"Production & Quality",items:[
{id:"production",label:"Production & Intelligence",icon:"chart",visible:(s,p)=>admin(s)||has(p,"production.view","talent.view","analytics.profitability")}]},
{id:"finance",label:"Finance",items:[
{id:"invoices",label:"Invoices",icon:"file",visible:(s,p)=>admin(s)||has(p,"invoices.view","invoices.edit")},
{id:"payments",label:"Payments",icon:"card",visible:(s,p)=>admin(s)||has(p,"payments.view","payments.edit")},
{id:"credit-notes",label:"Credit notes",icon:"file",visible:(s,p)=>admin(s)||has(p,"invoices.view","invoices.edit")},
{id:"refunds",label:"Refunds",icon:"card",visible:(s,p)=>admin(s)||has(p,"payments.view","payments.edit")},
{id:"expenses",label:"Expenses",icon:"receipt",visible:(s,p)=>admin(s)||has(p,"expenses.view","expenses.submit","expenses.approve","expenses.approve_final","expenses.pay","expenses.configure")},
{id:"suppliers",label:"Suppliers",icon:"truck",visible:(s,p)=>admin(s)||has(p,"accounting.view","suppliers.view","suppliers.edit","expenses.configure")},
{id:"accounting",label:"Accounting",icon:"book",visible:accounting},
{id:"owner",label:"Owner's Pay",icon:"coins",visible:(s,p)=>admin(s)||p.includes("owner.view")}]},
{id:"people",label:"HR & Payroll",items:[
{id:"people",label:"Employees",icon:"users",visible:(s,p)=>admin(s)||has(p,"hr.view","hr.edit")},
{id:"writers",label:"Writers",icon:"pen",visible:(s,p)=>admin(s)||has(p,"writers.view","writers.edit","writers.rates","portal.writer")},
{id:"attendance",label:"Attendance & Leave",icon:"calendar",visible:(s,p)=>admin(s)||has(p,"hr.view","hr.edit","hr.approve")},
{id:"writer-earnings",label:"Writer Earnings",icon:"coins",visible:(s,p)=>admin(s)||has(p,"earnings.view","earnings.approve","earnings.pay","earnings.approve_final","portal.writer")},
{id:"payroll",label:"Payroll",icon:"banknote",visible:payroll}]},
{id:"reports",label:"Reports",items:[
{id:"billing-reports",label:"Billing Reports",icon:"chart",visible:(s,p)=>admin(s)||p.includes("reports.view")},
{id:"analytics",label:"Analytics",icon:"trend",visible:(s,p)=>admin(s)||has(p,"analytics.writers","analytics.staff","analytics.profitability")}]},
{id:"admin",label:"Administration",items:[
{id:"users",label:"Users & Roles",icon:"shield",visible:(s,p)=>admin(s)||p.includes("users.manage")},
{id:"settings",label:"Settings",icon:"gear",visible:(s,p)=>admin(s)||has(p,"settings.view","settings.edit")}]}
];
export const WEB_SECTIONS:WebNavItem[]=WEB_NAV_GROUPS.flatMap(g=>g.items);
export function visibleWebGroups(session:WebSession,permissions:string[]){return WEB_NAV_GROUPS.map(g=>({...g,items:g.items.filter(i=>i.visible(session,permissions))})).filter(g=>g.items.length>0);}
