import {clearWebSession,saveWebSession} from "./session-store";
export type WebSession={accessToken:string;refreshToken:string;expiresAt:number;user:{id:string;email?:string};organizationId:string;role:string};
const env=(import.meta as any).env||{};
const base=String(env.VITE_SUPABASE_URL||"").replace(/\/$/,"");
const key=String(env.VITE_SUPABASE_PUBLISHABLE_KEY||"");
function configured(){if(!base||!key)throw new Error("Web access is not configured. Set the Supabase URL and publishable key in the hosting environment.");}
async function request(path:string,init:RequestInit={},token?:string){
 configured();
 const headers=new Headers(init.headers||{});
 headers.set("apikey",key);headers.set("Content-Type","application/json");
 if(token)headers.set("Authorization","Bearer "+token);
 const res=await fetch(base+path,{...init,headers});
 const body=res.status===204?null:await res.json().catch(()=>null);
 if(!res.ok)throw new Error(String(body?.msg||body?.message||body?.error_description||body?.error||`Cloud request failed (${res.status}).`));
 return body;
}
/** Read every page from PostgREST instead of silently truncating larger workspaces. */
async function allRows(path:string,token:string,pageSize=500):Promise<any[]>{
 const rows:any[]=[];
 for(let offset=0;;offset+=pageSize){
  const separator=path.includes("?")?"&":"?";
  const page=await request(path+separator+"limit="+pageSize+"&offset="+offset,{method:"GET"},token);
  if(!Array.isArray(page))throw new Error("The cloud service returned an invalid list response.");
  rows.push(...page);
  if(page.length<pageSize)break;
 }
 return rows;
}
export async function webSignIn(email:string,password:string):Promise<WebSession>{
 const data=await request("/auth/v1/token?grant_type=password",{method:"POST",body:JSON.stringify({email:email.trim(),password})});
 if(!data?.access_token||!data?.refresh_token||!data?.user?.id)throw new Error("The cloud sign-in response was incomplete.");
 const rows=await request("/rest/v1/elitext_memberships?select=organization_id,role,active&user_id=eq."+encodeURIComponent(data.user.id)+"&active=eq.true",{method:"GET"},data.access_token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error(rows?.length?"This account has more than one organisation. Organisation selection is not available yet.":"This account has no active Elitext organisation membership.");
 const membership=rows[0];
 if(!["owner","admin"].includes(membership.role))throw new Error("Web access is not enabled for staff accounts yet. The first web release is restricted to organisation owners and administrators.");
 const session:WebSession={accessToken:data.access_token,refreshToken:data.refresh_token,expiresAt:Number(data.expires_at||Math.floor(Date.now()/1000)+Number(data.expires_in||3600)),user:data.user,organizationId:membership.organization_id,role:membership.role};
 saveWebSession(session);
 // Registry migration is deployed separately; missing registry must not block login.
 try{await webTouchDevice(session)}catch{/* Browser can still use existing cloud tables while V14.0 migration is pending. */}
 return session;
}
let volatileWebDeviceId:string|null=null;
function webDeviceId():string{
 try{
  const existing=localStorage.getItem("elitext.web.device-id.v1");
  if(existing&&/^[0-9a-f-]{36}$/i.test(existing))return existing;
  const created=crypto.randomUUID();
  localStorage.setItem("elitext.web.device-id.v1",created);
  return created;
 }catch{
  if(!volatileWebDeviceId)volatileWebDeviceId=crypto.randomUUID();
  return volatileWebDeviceId;
 }
}
/** Heartbeat for this browser installation in the same organisation device registry used by desktop. */
export async function webTouchDevice(session:WebSession):Promise<void>{
 const token=await webToken(session);
 await request("/rest/v1/elitext_devices?on_conflict=organization_id,device_id",{
  method:"POST",headers:{"Prefer":"resolution=merge-duplicates,return=minimal"},
  body:JSON.stringify({organization_id:session.organizationId,device_id:webDeviceId(),user_id:session.user.id,platform:"web",device_name:"Elitext Web",last_seen_at:new Date().toISOString()})
 },token);
}
export async function webOrganizationSummary(session:WebSession):Promise<{id:string;name:string}>{
 const rows=await request("/rest/v1/elitext_organizations?select=id,name&id=eq."+encodeURIComponent(session.organizationId),{method:"GET"},await webToken(session));
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("The paired Elitext organisation could not be loaded.");
 return rows[0];
}
export async function webDeviceRows(session:WebSession):Promise<{device_id:string;platform:"desktop"|"web";device_name:string;user_id:string;last_seen_at:string;created_at:string}[]>{
 const rows=await request("/rest/v1/elitext_devices?select=device_id,platform,device_name,user_id,last_seen_at,created_at&organization_id=eq."+encodeURIComponent(session.organizationId)+"&order=last_seen_at.desc",{method:"GET"},await webToken(session));
 if(!Array.isArray(rows))throw new Error("The cloud returned an invalid device list.");
 return rows;
}

export async function webRows(session:WebSession,table:"elitext_clients"|"elitext_services"|"elitext_leads"|"elitext_orders"){
 const token=await webToken(session);
 const fields:Record<typeof table,string>={
  elitext_clients:"id,name,email,phone,whatsapp,country,city,client_type,status,onboarded_on,notes,version,updated_at",
  elitext_services:"id,name,description,category,unit,active,version,updated_at",
  elitext_leads:"id,lead_number,name,company,email,phone,whatsapp,country,source,service_id,estimated_value_cents,stage,owner_label,next_follow_up,notes,lost_reason,converted_client_id,version,updated_at",
  elitext_orders:"id,order_number,client_id,title,service_id,service_name_snapshot,pages,deadline,priority,status,version,updated_at"
 };
 return allRows("/rest/v1/"+table+"?select="+encodeURIComponent(fields[table])+"&deleted_at=is.null&order=updated_at.desc,id.desc",token);
}
export async function webSignOut(session:WebSession){
 try{await request("/auth/v1/logout?scope=local",{method:"POST"},session.accessToken)}catch{/* Clear browser state even when offline. */}
 clearWebSession();
}

const refreshing=new WeakMap<WebSession,Promise<string>>();
async function webToken(session:WebSession):Promise<string>{
 if(session.expiresAt>Date.now()/1000+60)return session.accessToken;
 let pending=refreshing.get(session);
 if(!pending){pending=refreshToken(session).finally(()=>refreshing.delete(session));refreshing.set(session,pending);}
 return pending;
}
async function refreshToken(session:WebSession):Promise<string>{
 const refreshed=await request("/auth/v1/token?grant_type=refresh_token",{method:"POST",body:JSON.stringify({refresh_token:session.refreshToken})});
 if(!refreshed?.access_token||!refreshed?.refresh_token)throw new Error("Your web session expired. Sign in again.");
 session.accessToken=refreshed.access_token;session.refreshToken=refreshed.refresh_token;
 session.expiresAt=Number(refreshed.expires_at||Math.floor(Date.now()/1000)+Number(refreshed.expires_in||3600));
 saveWebSession(session);
 return session.accessToken;
}
export async function webCampaignRows(session:WebSession){
 const token=await webToken(session);
 return allRows("/rest/v1/elitext_campaigns?select=id,name,channel,status,subject,whatsapp_template_name,whatsapp_template_language,segment_rules,scheduled_at,created_at&order=created_at.desc,id.desc",token) as Promise<any[]>;
}
export async function webCreateCampaign(session:WebSession,input:any){
 const token=await webToken(session);
 const payload={...input,organization_id:session.organizationId,created_by:session.user.id};
 const rows=await request("/rest/v1/elitext_campaigns",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify(payload)},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("The campaign was not saved.");
 return rows[0];
}
export async function webQueueCampaign(session:WebSession,campaignId:string,dryRun:boolean){
 const token=await webToken(session);
 return request("/functions/v1/queue-campaign",{method:"POST",body:JSON.stringify({campaign_id:campaignId,dry_run:dryRun})},token);
}
export async function webConsentRows(session:WebSession){
 const token=await webToken(session);
 return allRows("/rest/v1/elitext_contact_consents?select=id,client_id,channel,contact_value,consent_status,consent_source,evidence_reference,consented_at,opted_out_at,updated_at&order=updated_at.desc,id.desc",token) as Promise<any[]>;
}
export async function webSaveConsent(session:WebSession,input:{clientId:string;channel:"email"|"whatsapp";contactValue:string;status:"opted_in"|"opted_out";source:string;evidenceReference?:string}){
 const token=await webToken(session),now=new Date().toISOString();
 const payload={organization_id:session.organizationId,client_id:input.clientId,channel:input.channel,contact_value:input.contactValue,
  consent_status:input.status,consent_source:input.source,evidence_reference:input.evidenceReference||null,
  consented_at:input.status==="opted_in"?now:null,opted_out_at:input.status==="opted_out"?now:null,updated_by:session.user.id,updated_at:now};
 const rows=await request("/rest/v1/elitext_contact_consents?on_conflict=organization_id,client_id,channel,contact_value",
  {method:"POST",headers:{"Prefer":"resolution=merge-duplicates,return=representation"},body:JSON.stringify(payload)},token);
 if(!Array.isArray(rows)||!rows.length)throw new Error("The consent record was not saved.");
 return rows[0];
}

export async function webOnboardingRows(session:WebSession){
 const token=await webToken(session);
 const [forms,submissions,documents]=await Promise.all([
  allRows("/rest/v1/elitext_onboarding_forms?select=id,client_id,status,expires_at,used_at,created_at&order=created_at.desc,id.desc",token),
  allRows("/rest/v1/elitext_onboarding_submissions?select=id,form_id,client_id,payload,status,submitted_at,reviewed_at,review_notes&order=submitted_at.desc,id.desc",token),
  allRows("/rest/v1/elitext_onboarding_documents?select=id,submission_id,client_id,original_name,content_type,size_bytes,created_at&order=created_at.desc,id.desc",token)
 ]);
 return {forms:forms||[],submissions:submissions||[],documents:documents||[]};
}
export async function webCreateOnboardingLink(session:WebSession,clientId:string,expiresInDays:number){
 const token=await webToken(session);
 return request("/functions/v1/create-onboarding-link",{method:"POST",body:JSON.stringify({client_id:clientId,expires_in_days:expiresInDays})},token);
}
export async function webOnboardingDocumentUrl(session:WebSession,documentId:string){
 const token=await webToken(session);
 return request("/functions/v1/onboarding-document",{method:"POST",body:JSON.stringify({document_id:documentId})},token);
}
export async function webReviewOnboardingSubmission(session:WebSession,submissionId:string,status:"approved"|"rejected",notes:string){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_onboarding_submissions?id=eq."+encodeURIComponent(submissionId),
  {method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({status,review_notes:notes,reviewed_by:session.user.id,reviewed_at:new Date().toISOString()})},token);
 if(!Array.isArray(rows)||!rows.length)throw new Error("The submission review could not be saved.");
 return rows[0];
}

export async function webRevokeOnboardingForm(session:WebSession,formId:string){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_onboarding_forms?id=eq."+encodeURIComponent(formId)+"&status=eq.open",
  {method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({status:"revoked"})},token);
 if(!Array.isArray(rows)||!rows.length)throw new Error("The link is no longer open or could not be revoked.");
 return rows[0];
}

const likeLiteral=(value:string)=>value.replace(/[\\%_]/g,"\\$&");
function generatedNumber(prefix:string){const d=new Date(),date=d.getFullYear().toString()+String(d.getMonth()+1).padStart(2,"0")+String(d.getDate()).padStart(2,"0");return prefix+"-"+date+"-"+crypto.randomUUID().slice(0,8).toUpperCase();}
export async function webCreateLead(session:WebSession,input:any){
 const token=await webToken(session),payload={...input,lead_number:generatedNumber("LD"),organization_id:session.organizationId,updated_by:session.user.id};
 const rows=await request("/rest/v1/elitext_leads",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify(payload)},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("The lead was not saved.");
 return rows[0];
}
export async function webUpdateLead(session:WebSession,id:string,version:number,input:any){
 const token=await webToken(session),payload={...input,updated_by:session.user.id};
 const rows=await request("/rest/v1/elitext_leads?id=eq."+encodeURIComponent(id)+"&organization_id=eq."+encodeURIComponent(session.organizationId)+"&version=eq."+version,
  {method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify(payload)},token);
 if(!Array.isArray(rows)||rows.length!==1||Number(rows[0].version)!==version+1)throw new Error("This lead changed on another device. Refresh the list and review the newer version before saving.");
 return rows[0];
}
export async function webCreateOrder(session:WebSession,input:any){
 const token=await webToken(session),payload={...input,order_number:generatedNumber("ORD"),organization_id:session.organizationId,updated_by:session.user.id};
 const rows=await request("/rest/v1/elitext_orders",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify(payload)},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("The order was not saved.");
 return rows[0];
}
export async function webUpdateOrder(session:WebSession,id:string,version:number,input:any){
 const token=await webToken(session),payload={...input,updated_by:session.user.id};
 const rows=await request("/rest/v1/elitext_orders?id=eq."+encodeURIComponent(id)+"&organization_id=eq."+encodeURIComponent(session.organizationId)+"&version=eq."+version,
  {method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify(payload)},token);
 if(!Array.isArray(rows)||rows.length!==1||Number(rows[0].version)!==version+1)throw new Error("This order changed on another device. Refresh the list and review the newer version before saving.");
 return rows[0];
}

async function assertClientEmailAvailable(session:WebSession,email:string,excludeId?:string){
 if(!email)return;
 const token=await webToken(session);
 let path="/rest/v1/elitext_clients?select=id&organization_id=eq."+encodeURIComponent(session.organizationId)+"&email=ilike."+encodeURIComponent(likeLiteral(email))+"&deleted_at=is.null";
 if(excludeId)path+="&id=neq."+encodeURIComponent(excludeId);
 const matches=await request(path,{method:"GET"},token);
 if(Array.isArray(matches)&&matches.length)throw new Error("Another client in this organisation already uses that email address.");
}
async function assertServiceNameAvailable(session:WebSession,name:string,excludeId?:string){
 const token=await webToken(session);
 let path="/rest/v1/elitext_services?select=id&organization_id=eq."+encodeURIComponent(session.organizationId)+"&name=ilike."+encodeURIComponent(likeLiteral(name))+"&deleted_at=is.null";
 if(excludeId)path+="&id=neq."+encodeURIComponent(excludeId);
 const matches=await request(path,{method:"GET"},token);
 if(Array.isArray(matches)&&matches.length)throw new Error("A service with that name already exists in this organisation.");
}
export async function webCreateClient(session:WebSession,input:any){
 await assertClientEmailAvailable(session,String(input.email||"").trim());
 const token=await webToken(session),payload={...input,organization_id:session.organizationId,updated_by:session.user.id};
 const rows=await request("/rest/v1/elitext_clients",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify(payload)},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("The client was not saved.");
 return rows[0];
}
export async function webUpdateClient(session:WebSession,id:string,version:number,input:any){
 await assertClientEmailAvailable(session,String(input.email||"").trim(),id);
 const token=await webToken(session),payload={...input,updated_by:session.user.id};
 const rows=await request("/rest/v1/elitext_clients?id=eq."+encodeURIComponent(id)+"&organization_id=eq."+encodeURIComponent(session.organizationId)+"&version=eq."+version,
  {method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify(payload)},token);
 if(!Array.isArray(rows)||rows.length!==1||Number(rows[0].version)!==version+1)throw new Error("This client changed on another device. Refresh and review the latest record before saving.");
 return rows[0];
}
export async function webCreateService(session:WebSession,input:any){
 await assertServiceNameAvailable(session,String(input.name||"").trim());
 const token=await webToken(session),payload={...input,organization_id:session.organizationId,updated_by:session.user.id};
 const rows=await request("/rest/v1/elitext_services",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify(payload)},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("The service was not saved.");
 return rows[0];
}
export async function webUpdateService(session:WebSession,id:string,version:number,input:any){
 await assertServiceNameAvailable(session,String(input.name||"").trim(),id);
 const token=await webToken(session),payload={...input,updated_by:session.user.id};
 const rows=await request("/rest/v1/elitext_services?id=eq."+encodeURIComponent(id)+"&organization_id=eq."+encodeURIComponent(session.organizationId)+"&version=eq."+version,
  {method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify(payload)},token);
 if(!Array.isArray(rows)||rows.length!==1||Number(rows[0].version)!==version+1)throw new Error("This service changed on another device. Refresh and review the latest record before saving.");
 return rows[0];
}

export async function webCreatePortalInvite(session:WebSession,clientId:string){
 const token=await webToken(session);
 return request("/functions/v1/create-client-portal-invite",{method:"POST",body:JSON.stringify({client_id:clientId})},token);
}

export async function webPortalMemberships(session:WebSession){
 const token=await webToken(session);
 return allRows("/rest/v1/elitext_client_portal_memberships?select=id,client_id,user_id,active,invited_at,last_seen_at&organization_id=eq."+encodeURIComponent(session.organizationId)+"&order=invited_at.desc,id.desc",token);
}
export async function webSetPortalAccess(session:WebSession,membershipId:string,active:boolean){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_client_portal_memberships?id=eq."+encodeURIComponent(membershipId)+"&organization_id=eq."+encodeURIComponent(session.organizationId),
  {method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({active})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("The client portal access could not be updated.");
 return rows[0];
}

export async function webCampaignMessages(session:WebSession,campaignId:string){
 const token=await webToken(session);
 return allRows("/rest/v1/elitext_message_queue?select=id,recipient,channel,status,provider_status,provider_status_at,scheduled_at,sent_at,attempt_count,provider_message_id,last_error,last_retry_at,created_at&organization_id=eq."+encodeURIComponent(session.organizationId)+"&campaign_id=eq."+encodeURIComponent(campaignId)+"&order=created_at.desc,id.desc",token);
}
export async function webRetryFailedMessage(session:WebSession,messageId:string){
 const token=await webToken(session);
 return request("/functions/v1/retry-failed-message",{method:"POST",body:JSON.stringify({message_id:messageId})},token);
}
