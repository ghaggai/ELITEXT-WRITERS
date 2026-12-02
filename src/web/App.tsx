import React,{useEffect,useState} from "react";
import DashboardWorkspace from "./DashboardWorkspace";
import elitextLogo from "../assets/elitext-ui.png";
import dongaLogo from "../assets/donga-ui.png";
import {WEB_SECTIONS,visibleWebGroups,type WebSection} from "./navigation";
import {webRows,webSignIn,webSignOut,webOrganizationSummary,webTouchDevice,webDeviceRows,webMyPermissions,type WebSession} from "./cloud";
import {clearWebSession,requestWebPasswordReset,restoreWebSession,saveWebSession} from "./session-store";
import Campaigns from "./Campaigns";
import Consent from "./Consent";
import OnboardingManager from "./OnboardingManager";
import SalesWorkspace from "./SalesWorkspace";
import MasterDataWorkspace from "./MasterDataWorkspace";
import TeamAccess from "./TeamAccess";
import AdminWorkspace from "./AdminWorkspace";
import AccountingWorkspace from "./AccountingWorkspace";
import PayrollWorkspace from "./PayrollWorkspace";
import ProductionWorkspace from "./ProductionWorkspace";
import MyHRWorkspace from "./MyHRWorkspace";
import OwnerPayWorkspace from "./OwnerPayWorkspace";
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
 const [collapsedGroups,setCollapsedGroups]=useState<string[]>(()=>{try{const saved=JSON.parse(localStorage.getItem("elitext.web.nav.collapsed.v1")||"[]");return Array.isArray(saved)?saved.filter(x=>typeof x==="string"):[]}catch{return []}});
 const [records,setRecords]=useState<Record<Section,any[]>>({dashboard:[],my:[],owner:[],journey:[],production:[],writers:[],"writer-earnings":[],tasks:[],leads:[],clients:[],orders:[],services:[],campaigns:[],consent:[],onboarding:[],invoices:[],payments:[],"credit-notes":[],refunds:[],expenses:[],suppliers:[],accounting:[],people:[],attendance:[],payroll:[],"billing-reports":[],users:[]});
 const [loading,setLoading]=useState(false);const [error,setError]=useState("");const [notice,setNotice]=useState("");
 const [permissions,setPermissions]=useState<string[]>([]);
 useEffect(()=>{let active=true;restoreWebSession().then(s=>{if(active)setSession(s)}).finally(()=>{if(active)setRestoring(false)});return()=>{active=false}},[]);
 useEffect(()=>{if(!session)return;const timer=window.setInterval(()=>saveWebSession(session),10000);return()=>window.clearInterval(timer)},[session]);
 useEffect(()=>{try{localStorage.setItem("elitext.web.nav.collapsed.v1",JSON.stringify(collapsedGroups))}catch{}},[collapsedGroups]);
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
 async function login(e:React.FormEvent){e.preventDefault();setLoading(true);setError("");setNotice("");try{const s=await webSignIn(email,password);saveWebSession(s);setSession(s);setPassword("");setNotice("Connected to the Elitext cloud workspace.");}catch(err){setError((err as Error).message)}finally{setLoading(false)}}
 async function recoverPassword(){if(!email.trim()){setError("Enter your email address first, then choose Forgot password.");return;}setLoading(true);setError("");setNotice("");try{await requestWebPasswordReset(email);setNotice("If this email belongs to an Elitext account, a password recovery link has been sent. Check your inbox and spam folder.");}catch(err){setError((err as Error).message)}finally{setLoading(false)}}
 async function refresh(s=session,section=active){if(!s)return;if(section==="campaigns"||section==="consent"||section==="onboarding"){setNotice("");return}setLoading(true);setError("");try{const item=sections.find(x=>x.id===section);if(!item?.table)return;const rows=await webRows(s,item.table);setRecords(old=>({...old,[section]:rows}));setNotice(rows.length?"Cloud records loaded.":"No cloud records exist in this section yet. Desktop sync runs when the paired Mac app is connected.");}catch(err){setError((err as Error).message)}finally{setLoading(false)}}
 useEffect(()=>{if(session&&active!=="dashboard"&&active!=="my"&&active!=="leads"&&active!=="orders"&&active!=="journey"&&active!=="production"&&active!=="writers"&&active!=="writer-earnings"&&active!=="tasks"&&active!=="clients"&&active!=="services"&&active!=="users"&&active!=="people"&&active!=="accounting"&&active!=="payroll"&&active!=="invoices"&&active!=="payments"&&active!=="credit-notes"&&active!=="refunds"&&active!=="expenses"&&active!=="suppliers"&&active!=="attendance"&&active!=="billing-reports"&&active!=="owner")void refresh(session,active)},[session,active]);
 useEffect(()=>{if(session&&!visibleWebGroups(session,permissions).some(group=>group.items.some(item=>item.id===active)))setActive("dashboard")},[session,permissions,active]);
 async function logout(){if(session)await webSignOut(session);clearWebSession();setSession(null);setRecords({dashboard:[],my:[],journey:[],production:[],writers:[],"writer-earnings":[],tasks:[],leads:[],clients:[],orders:[],services:[],campaigns:[],consent:[],onboarding:[],invoices:[],payments:[],"credit-notes":[],refunds:[],expenses:[],suppliers:[],accounting:[],people:[],attendance:[],payroll:[],"billing-reports":[],users:[]});setPermissions([]);setNotice("");setError("");}
 if(restoring)return <main className="login-wrap"><section className="login-card"><img className="web-login-logo" src={elitextLogo} alt="Elitext Writers"/><p className="eyebrow">ELITEXT WRITERS MANAGER</p><h1>Restoring your session</h1><p className="muted">Checking your secure cloud session…</p></section></main>;
 if(!session)return <main className="login-wrap"><section className="login-card"><img className="web-login-logo" src={elitextLogo} alt="Elitext Writers"/><p className="eyebrow">ELITEXT WRITERS MANAGER</p><h1>Sign in to your workspace</h1><p className="muted">Access your organisation's cloud workspace from a browser.</p><form onSubmit={login}><label>Email address<input type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} required/></label><label>Password<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label><button disabled={loading}>{loading?"Connecting…":"Sign in"}</button><button type="button" className="recovery-action" disabled={loading} onClick={recoverPassword}>Forgot password?</button></form>{error&&<p className="error">{error}</p>}{notice&&<p className="notice">{notice}</p>}<p className="footnote">Owners and administrators have management access. Staff accounts receive only the browser modules and capabilities explicitly granted by an owner or administrator.</p></section></main>;
 const visibleGroups=visibleWebGroups(session,permissions);
 
 const current=sections.find(x=>x.id===active)!;const rows=records[active];
 return <div className="web-shell"><aside className="sidebar"><div className="brand"><img className="web-sidebar-logo" src={elitextLogo} alt="Elitext Writers"/></div><div className="org-label">{organizationName.toUpperCase()}</div><nav>{visibleGroups.map(g=>{const open=!collapsedGroups.includes(g.id)||g.items.some(item=>item.id===active);return <div className="nav-group" key={g.id}><button type="button" className="nav-group-toggle" aria-expanded={open} onClick={()=>setCollapsedGroups(old=>old.includes(g.id)?old.filter(x=>x!==g.id):[...old,g.id])}><span>{g.label}</span><span className={"nav-chevron"+(!open?" collapsed":"")}>⌄</span></button>{open&&g.items.map(s=><button key={s.id} className={active===s.id?"selected":""} onClick={()=>{setActive(s.id);setCollapsedGroups(old=>old.includes(g.id)?old.filter(x=>x!==g.id):old)}}>{s.label}</button>)}</div>})}</nav><div className="web-sidebar-partner"><img src={dongaLogo} alt="Donga Marketing"/><span>dongamarketing.co.ke</span></div><div className="sidebar-bottom"><span>{session.user.email}</span><small className="device-presence">{deviceStatus}</small><button className="signout" onClick={logout}>Sign out</button></div></aside><main className="content"><header><div><p className="eyebrow">OVERVIEW</p><h1>{current.label}</h1><p className="muted">{organizationName} · {session.role}</p></div>{active!=="leads"&&active!=="orders"&&active!=="clients"&&active!=="services"&&active!=="campaigns"&&active!=="consent"&&active!=="onboarding"&&active!=="people"&&active!=="accounting"&&active!=="payroll"&&active!=="invoices"&&active!=="payments"&&active!=="credit-notes"&&active!=="refunds"&&active!=="expenses"&&active!=="suppliers"&&active!=="attendance"&&active!=="billing-reports"&&active!=="users"&&active!=="journey"&&active!=="production"&&active!=="writers"&&active!=="writer-earnings"&&active!=="tasks"&&active!=="my"&&<button className="refresh" onClick={()=>refresh()} disabled={loading}>{loading?"Loading…":"Refresh"}</button>}</header>{error&&<div className="alert">{error}</div>}{notice&&<p className="notice">{notice}</p>}{active==="dashboard"?<DashboardWorkspace session={session} onNavigate={setActive}/>:active==="users"?<TeamAccess session={session}/>:["invoices","payments","credit-notes","refunds","expenses","suppliers"].includes(active)?<AdminWorkspace key={active} session={session} area="finance" initialTab={active==="credit-notes"?"credit_notes":active==="refunds"?"refunds":active==="expenses"?"expenses":active==="suppliers"?"suppliers":active==="payments"?"payments":"invoices"}/>:active==="people"||active==="attendance"?<AdminWorkspace key={active} session={session} area="people" initialTab={active==="attendance"?"leave":"employees"}/>:active==="accounting"||active==="billing-reports"?<AccountingWorkspace key={active} session={session} initialTab={active==="billing-reports"?"reports":"journals"}/>:active==="payroll"?<PayrollWorkspace session={session}/>:active==="my"?<MyHRWorkspace session={session}/>:active==="owner"?<OwnerPayWorkspace session={session}/>:active==="campaigns"?<Campaigns session={session}/>:active==="consent"?<Consent session={session}/>:active==="onboarding"?<OnboardingManager session={session}/>:active==="production"||active==="writers"||active==="writer-earnings"||active==="tasks"?<ProductionWorkspace session={session} section={active}/>:active==="leads"||active==="orders"||active==="journey"?<React.Fragment key={active}><SalesWorkspace session={session} section={active==="leads"?"leads":"orders"}/></React.Fragment>:active==="clients"||active==="services"?<React.Fragment key={active}><MasterDataWorkspace session={session} section={active}/></React.Fragment>:<section className="data-card"><div className="data-head"><div><b>{current.label}</b><small>{rows.length} records loaded</small></div><span className="live-dot">Cloud connected</span></div>{loading?<p className="empty">Loading records…</p>:rows.length===0?<p className="empty">Nothing to display yet.</p>:<div className="table-wrap"><table><thead><tr>{Object.keys(rows[0]).filter(k=>k!=="id").map(k=><th key={k}>{k.replaceAll("_"," ")}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={r.id||i}>{Object.entries(r).filter(([k])=>k!=="id").map(([k,v])=><td key={k}>{v==null?"—":String(v)}</td>)}</tr>)}</tbody></table></div>}</section>}{active==="clients"||active==="services"?<p className="footnote">Basic client contacts and service catalogue fields are editable here. Billing details and service/custom rates remain desktop-only.</p>:active==="leads"||active==="orders"?<p className="footnote">Leads and safe order headers can be edited here with optimistic version checks. Orders also support audited assignment and production stages. Internal instructions, writer compensation and payroll are being brought into the shared browser workflows.</p>:active==="people"||active==="accounting"||active==="payroll"?null:<p className="footnote">{session.role==="staff"?"Staff web access is limited to capabilities granted by an administrator.":"Finance and HR records are available only through separately permission-gated workspaces."}</p>}</main></div>;
}
