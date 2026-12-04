import React,{useEffect,useMemo,useState} from "react";
import DashboardWorkspace from "./DashboardWorkspace";
import elitextLogo from "../assets/elitext-ui.png";
import dongaLogo from "../assets/donga-ui.png";
import {WEB_SECTIONS,visibleWebGroups,type WebSection} from "./navigation";
import {webRows,webSearchRecords,webSignIn,webSignOut,webOrganizationSummary,webTouchDevice,webDeviceRows,webMyPermissions,webCalendarRows,webCalendarCreateEvent,webCalendarUpdateEvent,webCalendarMarkNotificationRead,webCalendarSetReportingLine,type WebSession} from "./cloud";
import {clearWebSession,requestWebPasswordReset,restoreWebSession,saveWebSession} from "./session-store";
import Campaigns from "./Campaigns";
import Consent from "./Consent";
import OnboardingManager from "./OnboardingManager";
import SalesWorkspace from "./SalesWorkspace";
import MasterDataWorkspace from "./MasterDataWorkspace";
import TeamAccess from "./TeamAccess";
import AdminWorkspace from "./AdminWorkspace";
import AccountingWorkspace from "./AccountingWorkspace";
import BillingReportsWorkspace from "./BillingReportsWorkspace";
import PayrollWorkspace from "./PayrollWorkspace";
import ProductionWorkspace from "./ProductionWorkspace";
import CalendarWorkspace from "../CalendarWorkspace";
import MyHRWorkspace from "./MyHRWorkspace";
import OwnerPayWorkspace from "./OwnerPayWorkspace";
import AnalyticsWorkspace from "./AnalyticsWorkspace";
import SettingsWorkspace from "./SettingsWorkspace";
import {Icon,type IconName} from "../icons";
import "./style.css";

type Section=WebSection;
const sections=WEB_SECTIONS;
export default function WebApp(){
 const [session,setSession]=useState<WebSession|null>(null);
 const [restoring,setRestoring]=useState(true);
 const [organizationName,setOrganizationName]=useState("Elitext Workspace");
 const [deviceStatus,setDeviceStatus]=useState("Checking paired devices…");
 const [email,setEmail]=useState("");const [password,setPassword]=useState("");
 const [active,setActive]=useState<Section>("dashboard");
 useEffect(()=>{const handler=(event:Event)=>{const id=(event as CustomEvent<string>).detail;if(sections.some(x=>x.id===id))setActive(id as Section)};window.addEventListener("elitext:navigate",handler);return()=>window.removeEventListener("elitext:navigate",handler)},[]);
 const [collapsedGroups,setCollapsedGroups]=useState<string[]>(()=>{try{const saved=JSON.parse(localStorage.getItem("elitext.web.nav.collapsed.v2")||"[]");return Array.isArray(saved)?saved.filter(x=>typeof x==="string"):[]}catch{return []}});
 const [rail,setRail]=useState(()=>{try{return localStorage.getItem("elitext.web.nav.rail.v1")==="1"}catch{return false}});
 const [menu,setMenu]=useState<"new"|"account"|null>(null);
 const [search,setSearch]=useState("");
 const [searchRows,setSearchRows]=useState<{section:Section;id:string;title:string;detail:string}[]>([]);
 const [searchBusy,setSearchBusy]=useState(false);
 const [records,setRecords]=useState<Partial<Record<Section,any[]>>>({dashboard:[],my:[],owner:[],journey:[],production:[],writers:[],"writer-earnings":[],tasks:[],leads:[],clients:[],orders:[],services:[],campaigns:[],consent:[],onboarding:[],invoices:[],payments:[],"credit-notes":[],refunds:[],expenses:[],suppliers:[],accounting:[],people:[],attendance:[],payroll:[],"billing-reports":[],users:[]});
 const [loading,setLoading]=useState(false);const [error,setError]=useState("");const [notice,setNotice]=useState("");
 const [permissions,setPermissions]=useState<string[]>([]);
 const calendarApi=useMemo(()=>session?({load:()=>webCalendarRows(session),create:(input:Record<string,unknown>)=>webCalendarCreateEvent(session,input),update:(id:string,version:number,patch:Record<string,unknown>)=>webCalendarUpdateEvent(session,id,version,patch),markRead:(id:string)=>webCalendarMarkNotificationRead(session,id),setReportingLine:(manager:string,subordinate:string,active:boolean)=>webCalendarSetReportingLine(session,manager,subordinate,active)}):null,[session]);
 useEffect(()=>{let active=true;restoreWebSession().then(s=>{if(active)setSession(s)}).finally(()=>{if(active)setRestoring(false)});return()=>{active=false}},[]);
 useEffect(()=>{if(!session)return;const timer=window.setInterval(()=>saveWebSession(session),10000);return()=>window.clearInterval(timer)},[session]);
 useEffect(()=>{try{localStorage.setItem("elitext.web.nav.collapsed.v2",JSON.stringify(collapsedGroups));localStorage.setItem("elitext.web.nav.rail.v1",rail?"1":"0")}catch{}},[collapsedGroups,rail]);
 useEffect(()=>{if(!session){setPermissions([]);return;}let live=true;webMyPermissions(session).then(p=>{if(live)setPermissions(p)}).catch(()=>{if(live)setPermissions([])});return()=>{live=false}},[session]);
 
 useEffect(()=>{
  if(!session)return;
  let active=true;
  const refreshSharedPresence=async()=>{
   try{
    const org=await webOrganizationSummary(session);
    if(active)setOrganizationName(org.name);
   }catch{/* Organisation name is supplementary; membership still scopes all data. */}
   try{
    await webTouchDevice(session);
    const rows=await webDeviceRows(session);
    if(active){
     const desktop=rows.filter(row=>row.platform==="desktop").sort((a,b)=>Date.parse(b.last_seen_at)-Date.parse(a.last_seen_at))[0];
     setDeviceStatus(desktop?"Desktop last active "+new Date(desktop.last_seen_at).toLocaleString():"No desktop installation has checked in yet");
    }
   }catch{
    if(active)setDeviceStatus("Apply V14.0 shared-device migration to enable device presence");
   }
  };
  void refreshSharedPresence();
  const timer=window.setInterval(()=>{void refreshSharedPresence()},60000);
  return()=>{active=false;window.clearInterval(timer)};
 },[session]);
 useEffect(()=>{try{document.documentElement.dataset.theme=localStorage.getItem("elitext.web.theme")||"light";document.body.dataset.density=localStorage.getItem("elitext.web.compact")==="1"?"compact":"comfortable"}catch{}},[]);
 useEffect(()=>{
  if(!session||search.trim().length<2){setSearchRows([]);setSearchBusy(false);return;}
  let live=true;const timer=window.setTimeout(async()=>{
   setSearchBusy(true);
   try{
    const found=await webSearchRecords(session,search.trim());
    if(live)setSearchRows(found);

   }catch(e){if(live)setError((e as Error).message)}finally{if(live)setSearchBusy(false)}
  },250);
  return()=>{live=false;window.clearTimeout(timer)};
 },[session,search]);
 async function login(e:React.FormEvent){e.preventDefault();setLoading(true);setError("");setNotice("");try{const s=await webSignIn(email,password);saveWebSession(s);setSession(s);setPassword("");setNotice("Connected to the Elitext cloud workspace.");}catch(err){setError((err as Error).message)}finally{setLoading(false)}}
 async function recoverPassword(){if(!email.trim()){setError("Enter your email address first, then choose Forgot password.");return;}setLoading(true);setError("");setNotice("");try{await requestWebPasswordReset(email);setNotice("If this email belongs to an Elitext account, a password recovery link has been sent. Check your inbox and spam folder.");}catch(err){setError((err as Error).message)}finally{setLoading(false)}}
 async function refresh(s=session,section=active){if(!s)return;if(section==="campaigns"||section==="consent"||section==="onboarding"){setNotice("");return}setLoading(true);setError("");try{const item=sections.find(x=>x.id===section);if(!item?.table)return;const rows=await webRows(s,item.table);setRecords(old=>({...old,[section]:rows}));setNotice(rows.length?"Cloud records loaded.":"No cloud records exist in this section yet. Desktop sync runs when the paired Mac app is connected.");}catch(err){setError((err as Error).message)}finally{setLoading(false)}}
 useEffect(()=>{if(session&&active!=="dashboard"&&active!=="my"&&active!=="leads"&&active!=="orders"&&active!=="journey"&&active!=="production"&&active!=="writers"&&active!=="writer-earnings"&&active!=="tasks"&&active!=="calendar"&&active!=="owner"&&active!=="analytics"&&active!=="settings"&&active!=="clients"&&active!=="services"&&active!=="users"&&active!=="people"&&active!=="accounting"&&active!=="payroll"&&active!=="invoices"&&active!=="payments"&&active!=="credit-notes"&&active!=="refunds"&&active!=="expenses"&&active!=="suppliers"&&active!=="attendance"&&active!=="billing-reports")void refresh(session,active)},[session,active]);
 useEffect(()=>{if(session&&!visibleWebGroups(session,permissions).some(group=>group.items.some(item=>item.id===active)))setActive("dashboard")},[session,permissions,active]);
 async function logout(){if(session)await webSignOut(session);clearWebSession();setSession(null);setRecords({dashboard:[],my:[],owner:[],journey:[],production:[],writers:[],"writer-earnings":[],tasks:[],leads:[],clients:[],orders:[],services:[],campaigns:[],consent:[],onboarding:[],invoices:[],payments:[],"credit-notes":[],refunds:[],expenses:[],suppliers:[],accounting:[],people:[],attendance:[],payroll:[],"billing-reports":[],users:[]});setPermissions([]);setNotice("");setError("");}
 if(restoring)return <main className="login-wrap"><section className="login-card"><img className="web-login-logo" src={elitextLogo} alt="Elitext Writers"/><p className="eyebrow">ELITEXT WRITERS MANAGER</p><h1>Restoring your session</h1><p className="muted">Checking your secure cloud session…</p></section></main>;
 if(!session)return <main className="login-wrap"><section className="login-card"><img className="web-login-logo" src={elitextLogo} alt="Elitext Writers"/><p className="eyebrow">ELITEXT WRITERS MANAGER</p><h1>Sign in to your workspace</h1><p className="muted">Access your organisation's cloud workspace from a browser.</p><form onSubmit={login}><label>Email address<input type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} required/></label><label>Password<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label><button disabled={loading}>{loading?"Connecting…":"Sign in"}</button><button type="button" className="recovery-action" disabled={loading} onClick={recoverPassword}>Forgot password?</button></form>{error&&<p className="error">{error}</p>}{notice&&<p className="notice">{notice}</p>}<p className="footnote">Owners and administrators have management access. Staff accounts receive only the browser modules and capabilities explicitly granted by an owner or administrator.</p></section></main>;
 const visibleGroups=visibleWebGroups(session,permissions);
 const current=sections.find(x=>x.id===active)!;const rows=records[active]||[];
 const go=(id:Section)=>{setActive(id);setSearch("");setSearchRows([]);setMenu(null);setCollapsedGroups(old=>old.filter(k=>!visibleGroups.find(g=>g.id===k)?.items.some(i=>i.id===id)))};
 return <div className={"web-shell"+(rail?" rail":"")}>
  <aside className="sidebar">
   <div className="brand"><img className="web-sidebar-logo" src={elitextLogo} alt="Elitext Writers"/></div>
   {!rail&&<div className="org-label">{organizationName.toUpperCase()}</div>}
   <nav aria-label="Main menu">{visibleGroups.map(g=>{const open=!collapsedGroups.includes(g.id)||g.items.some(item=>item.id===active);return <div className="nav-group" key={g.id}>
    {!rail&&<button type="button" className="nav-group-toggle" aria-expanded={open} onClick={()=>setCollapsedGroups(old=>old.includes(g.id)?old.filter(x=>x!==g.id):[...old,g.id])}><span>{g.label}</span><Icon n="down" size={13}/></button>}
    {open&&g.items.map(s=><button type="button" key={s.id} className={"nav-i"+(active===s.id?" on":"")} aria-current={active===s.id?"page":undefined} title={s.label} onClick={()=>go(s.id)}><Icon n={s.icon as IconName}/>{!rail&&<span>{s.label}</span>}</button>)}
   </div>})}</nav>
   {!rail&&<div className="dg"><img src={dongaLogo} alt="Donga Marketing"/><div>dongamarketing.co.ke</div></div>}
   <div className="sidebar-bottom"><span>{session.user.email}</span>{!rail&&<small className="device-presence">{deviceStatus}</small>}<button className="signout" onClick={logout}>Sign out</button></div>
  </aside>
  <div className="main">
   <header className="topbar">
    <button type="button" className="iconbtn" aria-label={rail?"Expand navigation":"Collapse navigation"} title={rail?"Expand navigation":"Collapse navigation"} onClick={()=>setRail(x=>!x)}><Icon n="menu" size={19}/></button>
    <div className="global-search"><Icon n="search" size={15}/><input aria-label="Search records and workspaces" placeholder="Search clients, orders, leads, services…" value={search} onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{if(e.key==="Escape"){setSearch("");setSearchRows([])}if(e.key==="Enter"&&searchRows[0])go(searchRows[0].section)}}/>{search&&<button type="button" aria-label="Clear search" onClick={()=>{setSearch("");setSearchRows([])}}><Icon n="close" size={13}/></button>}
     {search.trim().length>=2&&<div className="search-results" role="listbox">{searchBusy?<p>Searching shared records…</p>:searchRows.length?searchRows.map((r,i)=><button type="button" role="option" key={r.section+r.id+i} onClick={()=>go(r.section)}><b>{r.title}</b><small>{r.detail||r.section}</small><em>{r.section}</em></button>):<p>No matching records in the searchable workspaces.</p>}</div>}
    </div><span className="top-spacer"/>
    <div className="top-menu"><button type="button" className="btn" aria-expanded={menu==="new"} onClick={()=>setMenu(menu==="new"?null:"new")}><Icon n="plus" size={15}/> New <Icon n="down" size={13}/></button>{menu==="new"&&<div className="top-menu-list">{[["New invoice","file","invoices"],["New client","building","clients"],["Record payment","card","payments"],["New order","clipboard","orders"],["New lead","funnel","leads"],["New expense","receipt","expenses"],["New task","check","tasks"]].filter(x=>visibleGroups.some(g=>g.items.some(i=>i.id===x[2]))).map(x=><button key={x[0]} onClick={()=>go(x[2] as Section)}><Icon n={x[1] as IconName}/><span><b>{x[0]}</b><small>Open the relevant workspace</small></span></button>)}</div>}</div>
    <div className="top-menu"><button type="button" className="who" aria-expanded={menu==="account"} onClick={()=>setMenu(menu==="account"?null:"account")}><i>{String(session.user.email||"E").slice(0,1).toUpperCase()}</i><span><b>{session.user.email||"Account"}</b><small>{session.role==="admin"?"Administrator":session.role}</small></span><Icon n="down" size={13}/></button>{menu==="account"&&<div className="top-menu-list account-list"><p>{organizationName}</p><small>{deviceStatus}</small><button onClick={logout}><Icon n="exit"/> Sign out</button></div>}</div>
   </header>
   <main className="content">
    <div className="page-heading"><div><p className="eyebrow">{visibleGroups.find(g=>g.items.some(i=>i.id===active))?.label||"WORKSPACE"}</p><h1>{current.label}</h1><p className="muted">{organizationName} · {session.role}</p></div><span className="connection-state"><i/> Shared cloud workspace</span></div>
    {error&&<div className="alert">{error}</div>}{notice&&<p className="notice">{notice}</p>}
    {active==="dashboard"?<DashboardWorkspace session={session} onNavigate={go}/>:active==="calendar"&&calendarApi?<CalendarWorkspace api={calendarApi} userId={session.user.id} role={session.role} web/>:active==="users"?<TeamAccess session={session}/>:["invoices","payments","credit-notes","refunds","expenses","suppliers"].includes(active)?<AdminWorkspace key={active} session={session} area="finance" initialTab={active==="credit-notes"?"credit_notes":active==="refunds"?"refunds":active==="expenses"?"expenses":active==="suppliers"?"suppliers":active==="payments"?"payments":"invoices"} showTabs={false}/>:active==="people"||active==="attendance"?<AdminWorkspace key={active} session={session} area="people" initialTab={active==="attendance"?"leave":"employees"} showTabs={false}/>:active==="accounting"?<AccountingWorkspace session={session} initialTab="journals"/>:active==="billing-reports"?<BillingReportsWorkspace session={session}/>:active==="payroll"?<PayrollWorkspace session={session}/>:active==="my"?<MyHRWorkspace session={session}/>:active==="campaigns"?<Campaigns session={session}/>:active==="consent"?<Consent session={session}/>:active==="onboarding"?<OnboardingManager session={session}/>:active==="owner"?<OwnerPayWorkspace session={session}/>:active==="analytics"?<AnalyticsWorkspace session={session}/>:active==="settings"?<SettingsWorkspace session={session} organizationName={organizationName} deviceStatus={deviceStatus}/>:(active==="production"||active==="writers"||active==="writer-earnings"||active==="tasks")?<ProductionWorkspace session={session} section={active}/>:["leads","orders","journey"].includes(active)?<SalesWorkspace key={active} session={session} section={active==="leads"?"leads":"orders"}/>:active==="clients"||active==="services"?<MasterDataWorkspace key={active} session={session} section={active}/>:<section className="workspace-card"><h2>{current.label}</h2><p>Workspace not available. {rows.length} record(s) are cached for this section.</p></section>}
    {["clients","services"].includes(active)&&<p className="footnote">Client billing details and custom service rates remain restricted to the desktop workspace until their complete cloud workflows are available.</p>}
   </main>
  </div>
 </div>;
}
