/* Navigation model (V3.8c): one place that says which sections exist, how they are grouped,
   what each is called and who may open it. The sidebar, breadcrumbs, page guard and alerts all read it.
   Permissions are the same as before the regrouping: grouping never grants or removes access. */
import type {IconName} from "./icons";

export type Can=(perm:string)=>boolean;
export type NavItem={key:string;label:string;icon:IconName;perm?:string|string[];see?:(can:Can)=>boolean};
export type NavGroup={key:string;label:string;items:NavItem[]};

const EXPENSES=["expenses.submit","expenses.view","expenses.approve","expenses.approve_final","expenses.pay"];

export const NAV_GROUPS:NavGroup[]=[
 {key:"workspace",label:"Workspace",items:[
  {key:"dashboard",label:"Dashboard",icon:"home"},
  {key:"calendar",label:"Calendar",icon:"calendar"},
  {key:"tasks",label:"Tasks",icon:"check"},
  {key:"my",label:"My HR",icon:"user",perm:"self.service"}]},
 {key:"work",label:"Sales & Delivery",items:[
  {key:"sales",label:"Sales",icon:"funnel",perm:"sales.view"},
  {key:"journey",label:"Client Journey",icon:"check",see:can=>can("workflow.view")},
  {key:"clients",label:"Clients",icon:"building",perm:"clients.view"},
  {key:"orders",label:"Orders",icon:"clipboard",perm:["orders.view","portal.writer"]},
  {key:"services",label:"Services & Pricing",icon:"tag",perm:"services.view"}]},
 {key:"production",label:"Production & Quality",items:[
  {key:"intelligence",label:"Production & Intelligence",icon:"chart",see:can=>can("*")||can("production.view")||can("talent.view")||can("analytics.profitability")},
 ]},
 {key:"finance",label:"Finance",items:[
  {key:"invoices",label:"Invoices",icon:"file",perm:"invoices.view"},
  {key:"payments",label:"Payments",icon:"card",perm:"payments.view"},
  {key:"credit-notes",label:"Credit notes",icon:"file",see:can=>can("*")||can("invoices.view")},
  {key:"refunds",label:"Refunds",icon:"card",see:can=>can("*")||can("payments.view")},
  {key:"expenses",label:"Expenses",icon:"receipt",perm:EXPENSES},
  /* Suppliers used to be a tab inside both Accounting and Expenses. Whoever could reach either tab can open it. */
  {key:"suppliers",label:"Suppliers",icon:"truck",see:can=>can("accounting.view")||(EXPENSES.some(can)&&(can("suppliers.view")||can("expenses.configure")))},
  {key:"accounting",label:"Accounting",icon:"book",perm:"accounting.view"},
  {key:"owner",label:"Owner's Pay",icon:"coins",perm:"owner.view"}]},
 {key:"people",label:"HR & Payroll",items:[
  {key:"hr",label:"Employees",icon:"users",perm:"hr.view"},
  {key:"writers",label:"Writers",icon:"pen",perm:"writers.view"},
  {key:"attendance",label:"Attendance & Leave",icon:"calendar",perm:"hr.view"},
  {key:"earnings",label:"Writer Earnings",icon:"coins",perm:["earnings.view","portal.writer"]},
  {key:"payroll",label:"Payroll",icon:"banknote",perm:"payroll.view"}]},
 {key:"insight",label:"Reports",items:[
  {key:"reports",label:"Billing Reports",icon:"chart",perm:"reports.view"},
  {key:"analytics",label:"Analytics",icon:"trend",perm:["analytics.writers","analytics.staff"]}]},
 {key:"admin",label:"Administration",items:[
  {key:"users",label:"Users & Roles",icon:"shield",perm:"users.manage"},
  {key:"settings",label:"Settings",icon:"gear",perm:"settings.view"}]},
];

export const NAV_ITEMS:NavItem[]=NAV_GROUPS.flatMap(g=>g.items);
export const canSee=(key:string,can:Can)=>{const it=NAV_ITEMS.find(i=>i.key===key);if(!it)return true;if(it.see)return it.see(can);return !it.perm||([] as string[]).concat(it.perm).some(can)};
export const visibleGroups=(can:Can)=>NAV_GROUPS.map(g=>({...g,items:g.items.filter(i=>canSee(i.key,can))})).filter(g=>g.items.length);
export const groupOf=(key:string)=>NAV_GROUPS.find(g=>g.items.some(i=>i.key===key));
