import {pendingSyncEvents,markSyncEventSynced,recordSyncEventFailure} from "./lib";

type CloudUser={id:string;email?:string};
type CloudSession={access_token:string;refresh_token:string;expires_at:number;user:CloudUser};
type Membership={organization_id:string;role:string;active:boolean};

const env=(import.meta as any).env||{};
const SUPABASE_URL=String(env.VITE_SUPABASE_URL||"").replace(/\/$/,"");
const SUPABASE_KEY=String(env.VITE_SUPABASE_PUBLISHABLE_KEY||"");
let session:CloudSession|null=null;
let membership:Membership|null=null;
let refreshInFlight:Promise<string>|null=null;

export const cloudConfigured=()=>!!(SUPABASE_URL&&SUPABASE_KEY);
export const cloudConnected=()=>!!(session&&membership);
export const cloudIdentity=()=>session?{id:session.user.id,email:session.user.email,role:membership?.role}:null;

function requireConfig(){
 if(!cloudConfigured())throw new Error("Cloud sync is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to .env.local, then restart the app.");
}
async function api(path:string,init:RequestInit={},token?:string){
 requireConfig();
 const headers=new Headers(init.headers||{});
 headers.set("apikey",SUPABASE_KEY);
 headers.set("Content-Type","application/json");
 if(token)headers.set("Authorization","Bearer "+token);
 const response=await fetch(SUPABASE_URL+path,{...init,headers});
 const body=response.status===204?null:await response.json().catch(()=>null);
 if(!response.ok){
  const message=body?.msg||body?.message||body?.error_description||body?.error||`Supabase request failed (${response.status}).`;
  throw new Error(String(message));
 }
 return body;
}
function applySession(data:any):CloudSession{
 if(!data?.access_token||!data?.refresh_token||!data?.user?.id)throw new Error("Supabase returned an incomplete sign-in session.");
 return {access_token:data.access_token,refresh_token:data.refresh_token,expires_at:Number(data.expires_at||Math.floor(Date.now()/1000)+Number(data.expires_in||3600)),user:data.user};
}
async function accessToken(){
 if(!session)throw new Error("Cloud account is not connected.");
 if(session.expires_at>Date.now()/1000+60)return session.access_token;
 if(refreshInFlight)return refreshInFlight;
 refreshInFlight=(async()=>{
  try{
   const data=await api("/auth/v1/token?grant_type=refresh_token",{method:"POST",body:JSON.stringify({refresh_token:session!.refresh_token})});
   session=applySession(data);
   return session.access_token;
  }catch(e){session=null;membership=null;throw new Error("Your cloud session expired. Reconnect your Supabase account. "+(e as Error).message)}
  finally{refreshInFlight=null}
 })();
 return refreshInFlight;
}

export async function connectCloudAccount(email:string,password:string){
 requireConfig();
 const data=await api("/auth/v1/token?grant_type=password",{method:"POST",body:JSON.stringify({email:email.trim(),password})});
 session=applySession(data);
 try{
  const rows=await api("/rest/v1/elitext_memberships?select=organization_id,role,active&user_id=eq."+encodeURIComponent(session.user.id)+"&active=eq.true",{method:"GET"},session.access_token) as Membership[];
  if(!Array.isArray(rows)||rows.length!==1)throw new Error(rows?.length?"This account belongs to multiple organisations. Organisation selection must be configured first.":"Your Supabase account has no active Elitext organisation membership. Ask the organisation owner to provision it.");
  membership=rows[0];
  return cloudIdentity();
 }catch(e){session=null;membership=null;throw e}
}

export async function disconnectCloudAccount(){
 const current=session;
 session=null;membership=null;
 if(current&&cloudConfigured()){
  try{await api("/auth/v1/logout?scope=local",{method:"POST"},current.access_token)}catch{/* Local session is cleared even if the network is unavailable. */}
 }
}

export async function syncPendingCloudEvents(){
 if(!cloudConnected()||!session||!membership)return {uploaded:0,skipped:true};
 const rows=await pendingSyncEvents();
 if(!rows.length)return {uploaded:0,skipped:false};
 const token=await accessToken();
 const events:any[]=[];
 for(const row of rows){
  try{
   if(row.entity_type!=="client_interaction")throw new Error("Unsupported sync event type: "+row.entity_type);
   events.push({event_id:row.event_id,organization_id:membership.organization_id,actor_id:session!.user.id,event_type:"client_interaction.created",entity_key:String(row.entity_id),payload:JSON.parse(row.payload_json)});
  }catch(e){await recordSyncEventFailure(row.event_id,String((e as Error).message||e))}
 }
 if(!events.length)return {uploaded:0,skipped:false};
 try{
  await api("/rest/v1/elitext_sync_events?on_conflict=event_id",{method:"POST",headers:{"Prefer":"resolution=ignore-duplicates,return=minimal"},body:JSON.stringify(events)},token);
  for(const event of events)await markSyncEventSynced(event.event_id);
  return {uploaded:events.length,skipped:false};
 }catch(e){
  for(const event of events)await recordSyncEventFailure(event.event_id,String((e as Error).message||e));
  throw e;
 }
}
