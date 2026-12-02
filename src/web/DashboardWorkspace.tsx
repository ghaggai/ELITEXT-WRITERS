import React,{useEffect,useState} from "react";
import {webRows,type WebSession} from "./cloud";
type Data={clients:any[];services:any[];leads:any[];orders:any[]};
const empty:Data={clients:[],services:[],leads:[],orders:[]};
export default function DashboardWorkspace({session,onNavigate}:{session:WebSession;onNavigate:(section:"clients"|"services"|"leads"|"orders")=>void}){
 const [data,setData]=useState<Data>(empty),[loading,setLoading]=useState(true),[error,setError]=useState("");
 const load=async()=>{setLoading(true);setError("");try{const [clients,services,leads,orders]=await Promise.all([webRows(session,"elitext_clients"),webRows(session,"elitext_services"),webRows(session,"elitext_leads"),webRows(session,"elitext_orders")]);setData({clients,services,leads,orders})}catch(e){setError((e as Error).message)}finally{setLoading(false)}};
 useEffect(()=>{void load();const timer=window.setInterval(()=>void load(),30000);return()=>window.clearInterval(timer)},[session]);
 const activeLeads=data.leads.filter(x=>!["Won","Lost","Converted"].includes(String(x.stage)));
 const openOrders=data.orders.filter(x=>!["Completed","Delivered","Cancelled"].includes(String(x.status)));
 const stats=[{label:"Clients",value:data.clients.length,detail:"Organisation client records",target:"clients" as const},{label:"Active services",value:data.services.filter(x=>x.active).length,detail:"Published service catalogue",target:"services" as const},{label:"Open leads",value:activeLeads.length,detail:"Leads still in the pipeline",target:"leads" as const},{label:"Open orders",value:openOrders.length,detail:"Orders not yet completed",target:"orders" as const}];
 return <div className="workspace-stack">
 <section className="workspace-card"><div className="workspace-heading"><div><h2>Business overview</h2><p>Live organisation data shared through Supabase. Refreshes automatically every 30 seconds.</p></div><button className="secondary-action" onClick={()=>void load()} disabled={loading}>{loading?"Refreshing…":"Refresh"}</button></div>
 {error&&<div className="workspace-alert">{error}</div>}
 <div className="dashboard-stats">{stats.map(s=><button className="dashboard-stat" key={s.label} onClick={()=>onNavigate(s.target)}><span>{s.label}</span><b>{loading?"—":s.value}</b><small>{s.detail}</small></button>)}</div>
 </section>
 <section className="workspace-card"><div className="workspace-heading"><div><h2>Recent activity</h2><p>Latest leads and active delivery work visible to your account.</p></div></div>
 <div className="dashboard-columns"><div><h3>Latest leads</h3>{data.leads.slice(0,5).map(x=><div className="dashboard-row" key={x.id}><span><b>{x.name}</b><small>{x.company||x.source||"Lead"}</small></span><em>{x.stage||"New"}</em></div>)}{!loading&&!data.leads.length&&<p className="empty">No leads recorded yet.</p>}<button className="secondary-action" onClick={()=>onNavigate("leads")}>Open leads</button></div>
 <div><h3>Active orders</h3>{openOrders.slice(0,5).map(x=><div className="dashboard-row" key={x.id}><span><b>{x.order_number||x.title}</b><small>{x.title||"Order"}</small></span><em>{x.status||"New"}</em></div>)}{!loading&&!openOrders.length&&<p className="empty">No active orders.</p>}<button className="secondary-action" onClick={()=>onNavigate("orders")}>Open orders</button></div></div>
 </section></div>;
}
