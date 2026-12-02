import type {WebSession} from "./cloud";

const SESSION_KEY="elitext.web.session.v1";
type WebCloudConfig={supabaseUrl?:string;publishableKey?:string};
function config(overrides:WebCloudConfig={}){const env=(import.meta as any).env||{};return {base:String(overrides.supabaseUrl??env.VITE_SUPABASE_URL??"").replace(/\/$/,""),key:String(overrides.publishableKey??env.VITE_SUPABASE_PUBLISHABLE_KEY??"")};}

export function saveWebSession(session:WebSession){
 try{sessionStorage.setItem(SESSION_KEY,JSON.stringify(session));}catch{/* Storage may be disabled by browser policy. */}
}
export function clearWebSession(){
 try{sessionStorage.removeItem(SESSION_KEY);}catch{/* Nothing to clear when storage is unavailable. */}
}
function readStoredSession():WebSession|null{
 try{
  const raw=sessionStorage.getItem(SESSION_KEY);
  if(!raw)return null;
  const value=JSON.parse(raw);
  if(!value||typeof value.accessToken!=="string"||typeof value.refreshToken!=="string"||
   typeof value.expiresAt!=="number"||typeof value.organizationId!=="string"||
   typeof value.user?.id!=="string"||!["owner","admin","staff"].includes(value.role)){
   clearWebSession();return null;
  }
  return value as WebSession;
 }catch{clearWebSession();return null;}
}
export async function restoreWebSession(overrides:WebCloudConfig={}):Promise<WebSession|null>{
 const session=readStoredSession();
 if(!session)return null;
 if(session.expiresAt>Date.now()/1000+60)return session;
 const {base,key}=config(overrides);
 if(!base||!key){clearWebSession();return null;}
 try{
  const response=await fetch(base+"/auth/v1/token?grant_type=refresh_token",{
   method:"POST",
   headers:{"apikey":key,"Content-Type":"application/json"},
   body:JSON.stringify({refresh_token:session.refreshToken})
  });
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data?.access_token||!data?.refresh_token)throw new Error("Session refresh failed");
  session.accessToken=data.access_token;
  session.refreshToken=data.refresh_token;
  session.expiresAt=Number(data.expires_at||Math.floor(Date.now()/1000)+Number(data.expires_in||3600));
  saveWebSession(session);
  return session;
 }catch{
  clearWebSession();
  return null;
 }
}
export async function requestWebPasswordReset(email:string,overrides:WebCloudConfig={}){
 const {base,key}=config(overrides);
 if(!base||!key)throw new Error("Web access is not configured. Set the Supabase URL and publishable key.");
 const response=await fetch(base+"/auth/v1/recover?redirect_to="+encodeURIComponent(window.location.origin+"/password-reset.html"),{
  method:"POST",
  headers:{"apikey":key,"Content-Type":"application/json"},
  body:JSON.stringify({email:email.trim()})
 });
 const data=await response.json().catch(()=>null);
 if(!response.ok)throw new Error(String(data?.msg||data?.message||data?.error_description||"Supabase could not send the recovery email."));
}
