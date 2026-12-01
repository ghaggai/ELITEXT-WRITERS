import React,{useEffect,useState} from "react";
import{createRoot}from"react-dom/client";
import"./portal.css";
const env=(import.meta as any).env||{},base=String(env.VITE_SUPABASE_URL||"").replace(/\/$/,""),key=String(env.VITE_SUPABASE_PUBLISHABLE_KEY||"");
type PortalSession={accessToken:string;refreshToken:string;expiresAt:number;email:string};
async function jsonRequest(path:string,init:RequestInit={},token?:string){
 const headers=new Headers(init.headers||{});headers.set("apikey",key);headers.set("Content-Type","application/json");if(token)headers.set("Authorization","Bearer "+token);
 const response=await fetch(base+path,{...init,headers});const body=await response.json().catch(()=>({}));if(!response.ok)throw new Error(body.msg||body.message||body.error_description||body.error||"Request failed ("+response.status+").");return body;
}
function Portal(){
 const [session,setSession]=useState<PortalSession|null>(null),[accounts,setAccounts]=useState<any[]>([]),[selected,setSelected]=useState(0);
 const [email,setEmail]=useState(""),[password,setPassword]=useState(""),[newPassword,setNewPassword]=useState("");
 const [inviteToken,setInviteToken]=useState(""),[inviteRefresh,setInviteRefresh]=useState(""),[inviteExpiry,setInviteExpiry]=useState(0);
 const [loading,setLoading]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const load=async(current:PortalSession)=>{
  let active=current;
  if(current.expiresAt<=Date.now()/1000+60){
   const refreshed=await jsonRequest("/auth/v1/token?grant_type=refresh_token",{method:"POST",body:JSON.stringify({refresh_token:current.refreshToken})});
   active={accessToken:refreshed.access_token,refreshToken:refreshed.refresh_token,expiresAt:Number(refreshed.expires_at||Date.now()/1000+3600),email:refreshed.user?.email||current.email};setSession(active);
  }
  const data=await jsonRequest("/functions/v1/client-portal-data",{method:"GET"},active.accessToken);
  setAccounts(data.accounts||[]);setSelected(0);setNotice("Your client portal is up to date.");
 };
 useEffect(()=>{
  const params=new URLSearchParams(window.location.hash.replace(/^#/,""));
  if(params.get("type")==="invite"&&params.get("access_token")){
   setInviteToken(params.get("access_token")||"");setInviteRefresh(params.get("refresh_token")||"");setInviteExpiry(Number(params.get("expires_at")||Date.now()/1000+3600));
   window.history.replaceState(null,"",window.location.pathname);
  }
 },[]);
 const login=async(e:React.FormEvent)=>{e.preventDefault();setLoading(true);setError("");try{const data=await jsonRequest("/auth/v1/token?grant_type=password",{method:"POST",body:JSON.stringify({email:email.trim(),password})});const next={accessToken:data.access_token,refreshToken:data.refresh_token,expiresAt:Number(data.expires_at||Date.now()/1000+Number(data.expires_in||3600)),email:data.user?.email||email};setSession(next);setPassword("");await load(next);}catch(e){setSession(null);setError((e as Error).message)}finally{setLoading(false)}};
 const activate=async(e:React.FormEvent)=>{e.preventDefault();if(newPassword.length<8){setError("Choose a password with at least eight characters.");return}setLoading(true);setError("");try{await jsonRequest("/auth/v1/user",{method:"PUT",body:JSON.stringify({password:newPassword})},inviteToken);const next={accessToken:inviteToken,refreshToken:inviteRefresh,expiresAt:inviteExpiry,email:""};setSession(next);setInviteToken("");setNewPassword("");await load(next);setNotice("Your portal account is ready.");}catch(e){setError((e as Error).message)}finally{setLoading(false)}};
 const refreshPortal=async()=>{if(!session)return;setLoading(true);setError("");try{await load(session)}catch(e){setError((e as Error).message)}finally{setLoading(false)}};
 const signOut=async()=>{if(session)await jsonRequest("/auth/v1/logout",{method:"POST"},session.accessToken).catch(()=>{});setSession(null);setAccounts([]);setPassword("");setNotice("");setError("");};
 const current=accounts[selected];
 return <main className="portal-page"><header className="portal-brand"><div className="portal-mark">E</div><div><b>Elitext</b><small>Client portal</small></div></header>
  {!session&&!inviteToken?<section className="portal-card portal-login"><p className="portal-eyebrow">CLIENT ACCESS</p><h1>Welcome to your portal</h1><p className="portal-muted">Sign in to view the progress and deadlines for your projects.</p><form onSubmit={login}><label>Email address<input type="email" required autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input type="password" required autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label><button disabled={loading}>{loading?"Signing in…":"Sign in"}</button></form>{error&&<p className="portal-error">{error}</p>}</section>:!session&&inviteToken?<section className="portal-card portal-login"><p className="portal-eyebrow">ACTIVATE YOUR ACCOUNT</p><h1>Set your portal password</h1><p className="portal-muted">Choose a password to activate your secure client portal access.</p><form onSubmit={activate}><label>New password<input type="password" required minLength={8} autoComplete="new-password" value={newPassword} onChange={e=>setNewPassword(e.target.value)}/></label><button disabled={loading}>{loading?"Activating…":"Activate portal"}</button></form>{error&&<p className="portal-error">{error}</p>}</section>:<section className="portal-card"><div className="portal-head"><div><p className="portal-eyebrow">YOUR PROJECTS</p><h1>Client dashboard</h1><p className="portal-muted">Private project information for your account.</p></div><div className="portal-head-actions"><button className="portal-secondary" disabled={loading} onClick={refreshPortal}>{loading?"Refreshing…":"Refresh"}</button><button className="portal-secondary" onClick={signOut}>Sign out</button></div></div>
   {error&&<p className="portal-error">{error}</p>}{notice&&<p className="portal-notice">{notice}</p>}
   {accounts.length>1&&<label className="portal-account">Account<select value={selected} onChange={e=>setSelected(Number(e.target.value))}>{accounts.map((a,i)=><option value={i} key={a.client.id}>{a.client.name}</option>)}</select></label>}
   {!current&&<p className="portal-empty">No active client records are linked to this portal account. Contact your Elitext representative.</p>}{current&&<><div className="portal-client"><div><b>{current.client.name}</b><small>{[current.client.city,current.client.country].filter(Boolean).join(", ")}</small></div><div><small>Contact</small><b>{current.client.email||current.client.phone||"Contact details not available"}</b></div></div>
    <div className="portal-orders-head"><h2>Your orders</h2><span>{current.orders.length} project(s)</span></div>
    {!current.orders.length?<p className="portal-empty">There are no active project records linked to your portal yet.</p>:<div className="portal-orders">{current.orders.map((order:any)=><article className="portal-order" key={order.id}><div className="portal-order-top"><div><b>{order.order_number}</b><h3>{order.title}</h3></div><span className="portal-status">{order.status}</span></div><div className="portal-order-meta"><span><small>Service</small>{order.service_name_snapshot||"—"}</span><span><small>Units</small>{order.pages}</span><span><small>Deadline</small>{order.deadline?new Date(order.deadline).toLocaleDateString():"—"}</span><span><small>Priority</small>{order.priority}</span></div></article>)}</div>}</>}
   <p className="portal-footnote">This portal currently shows project status and deadlines only. Invoices, payments, file delivery and messaging are not available here yet. Contact your Elitext representative for those requests.</p>
  </section>}
  <footer>Elitext Writers · Secure client access</footer>
 </main>;
}
createRoot(document.getElementById("root")!).render(<Portal/>);
