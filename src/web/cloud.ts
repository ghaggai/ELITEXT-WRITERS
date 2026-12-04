import {authenticateSupabase,refreshSupabaseSession,signOutSupabase} from "../shared/cloud-auth";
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
 const identity=await authenticateSupabase(email,password,{url:base,publishableKey:key});
 if(!["owner","admin","staff"].includes(identity.membership.role))throw new Error("This account role is not enabled for web access.");
 const session:WebSession={accessToken:identity.session.accessToken,refreshToken:identity.session.refreshToken,expiresAt:identity.session.expiresAt,user:identity.session.user,organizationId:identity.membership.organizationId,role:identity.membership.role};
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

export async function webAuditRows(session:WebSession){
 const token=await webToken(session);
 return allRows("/rest/v1/elitext_admin_audit_events?select=id,entity_type,entity_id,action,actor_user_id,details,occurred_at&organization_id=eq."+encodeURIComponent(session.organizationId)+"&order=occurred_at.desc&limit=100",token);
}

export async function webRows(session:WebSession,table:"elitext_clients"|"elitext_services"|"elitext_leads"|"elitext_orders"){
 const token=await webToken(session);
 const fields:Record<typeof table,string>={
  elitext_clients:"id,name,email,phone,whatsapp,country,city,client_type,status,onboarded_on,notes,version,updated_at",
  elitext_services:"id,name,description,category,unit,active,version,updated_at",
  elitext_leads:"id,lead_number,name,company,email,phone,whatsapp,country,source,service_id,estimated_value_cents,stage,owner_label,next_follow_up,notes,lost_reason,converted_client_id,version,updated_at",
  elitext_orders:"id,order_number,client_id,title,service_id,service_name_snapshot,pages,deadline,priority,status,pages_submitted,pages_approved,writer_notes,submitted_at,reviewed_at,reviewed_by,version,updated_at"
 };
 return allRows("/rest/v1/"+table+"?select="+encodeURIComponent(fields[table])+"&deleted_at=is.null&order=updated_at.desc,id.desc",token);
}
export async function webSearchRecords(session:WebSession,query:string):Promise<{section:"clients"|"services"|"leads"|"orders";id:string;title:string;detail:string}[]>{
 const q=query.trim().replace(/[^a-zA-Z0-9@._ -]/g," ").replace(/\s+/g," ").slice(0,80);
 if(q.length<2)return [];
 const token=await webToken(session),term="*"+q+"*",org="&organization_id=eq."+encodeURIComponent(session.organizationId)+"&deleted_at=is.null&limit=12";
 const get=(table:string,select:string,or:string)=>request("/rest/v1/"+table+"?select="+select+org+"&or="+encodeURIComponent("("+or+")"),{method:"GET"},token);
 const [clients,services,leads,orders]=await Promise.all([
  get("elitext_clients","id,name,email,phone,city,country","name.ilike."+term+",email.ilike."+term+",phone.ilike."+term),
  get("elitext_services","id,name,category,unit","name.ilike."+term+",category.ilike."+term+",description.ilike."+term),
  get("elitext_leads","id,name,company,lead_number,stage","name.ilike."+term+",company.ilike."+term+",email.ilike."+term+",lead_number.ilike."+term),
  get("elitext_orders","id,order_number,title,status,deadline","title.ilike."+term+",order_number.ilike."+term+",status.ilike."+term)
 ]);
 const out:any[]=[];
 if(Array.isArray(clients))clients.forEach((r:any)=>out.push({section:"clients",id:r.id,title:r.name,detail:[r.email,r.phone,r.city,r.country].filter(Boolean).join(" · ")}));
 if(Array.isArray(services))services.forEach((r:any)=>out.push({section:"services",id:r.id,title:r.name,detail:r.category||r.unit||"Service"}));
 if(Array.isArray(leads))leads.forEach((r:any)=>out.push({section:"leads",id:r.id,title:r.name||r.lead_number,detail:[r.company,r.stage,r.lead_number].filter(Boolean).join(" · ")}));
 if(Array.isArray(orders))orders.forEach((r:any)=>out.push({section:"orders",id:r.id,title:r.order_number||r.title,detail:[r.title,r.status,r.deadline].filter(Boolean).join(" · ")}));
 return out.slice(0,40);
}
export async function webSignOut(session:WebSession){
 try{await signOutSupabase(session.accessToken,{url:base,publishableKey:key})}catch{/* Clear browser state even when offline. */}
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
 const refreshed=await refreshSupabaseSession(session.refreshToken,{url:base,publishableKey:key});
 session.accessToken=refreshed.accessToken;session.refreshToken=refreshed.refreshToken;
 session.expiresAt=refreshed.expiresAt;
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


/** Read the immutable lifecycle trail for one order in the active organisation. */
export async function webOrderEvents(session:WebSession,orderId:string){
 const token=await webToken(session);
 const path="/rest/v1/elitext_order_events?select=id,event_type,from_status,to_status,order_version,actor_user_id,occurred_at&organization_id=eq."+encodeURIComponent(session.organizationId)+"&order_id=eq."+encodeURIComponent(orderId)+"&order=occurred_at.desc,id.desc";
 const rows=await allRows(path,token);
 if(!Array.isArray(rows))throw new Error("The order history could not be loaded.");
 return rows;
}


export type TeamPermission=string;
export async function webTeamMembers(session:WebSession){
 const token=await webToken(session);
 const [members,profiles]=await Promise.all([
  allRows("/rest/v1/elitext_memberships?select=organization_id,user_id,role,active&organization_id=eq."+encodeURIComponent(session.organizationId)+"&order=created_at.asc,user_id.asc",token),
  allRows("/rest/v1/elitext_member_profiles?select=user_id,display_name&organization_id=eq."+encodeURIComponent(session.organizationId)+"&order=user_id.asc",token)
 ]);
 return members.map((member:any)=>({...member,display_name:profiles.find((p:any)=>p.user_id===member.user_id)?.display_name||""}));
}
export async function webSetMemberDisplayName(session:WebSession,userId:string,displayName:string){
 const token=await webToken(session),name=displayName.trim();
 if(!name||name.length>100)throw new Error("Enter a display name between 1 and 100 characters.");
 const rows=await request("/rest/v1/elitext_member_profiles?on_conflict=organization_id,user_id",{
  method:"POST",headers:{"Prefer":"resolution=merge-duplicates,return=representation"},
  body:JSON.stringify({organization_id:session.organizationId,user_id:userId,display_name:name,updated_by:session.user.id})
 },token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("The team display name was not saved.");
 return rows[0];
}
export async function webMemberPermissions(session:WebSession,userId?:string){
 const token=await webToken(session);
 let path="/rest/v1/elitext_member_permissions?select=organization_id,user_id,permission,allowed,updated_at&organization_id=eq."+encodeURIComponent(session.organizationId);
 if(userId)path+="&user_id=eq."+encodeURIComponent(userId);
 return allRows(path+"&order=user_id.asc,permission.asc",token);
}
export async function webSetMemberPermission(session:WebSession,userId:string,permission:TeamPermission,allowed:boolean){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_member_permissions?on_conflict=organization_id,user_id,permission",{
  method:"POST",headers:{"Prefer":"resolution=merge-duplicates,return=representation"},
  body:JSON.stringify({organization_id:session.organizationId,user_id:userId,permission,allowed,granted_by:session.user.id,updated_at:new Date().toISOString()})
 },token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("The team permission change was not saved.");
 return rows[0];
}
export async function webMyPermissions(session:WebSession):Promise<TeamPermission[]>{
 if(["owner","admin"].includes(session.role))return ["orders.view_all","orders.assign","orders.update_stage","finance.view","finance.manage","hr.view","hr.manage","accounting.view","accounting.post","accounting.manage","payroll.view","payroll.prepare","payroll.approve","payroll.approve_l1","payroll.pay","payroll.config"];
 const rows=await webMemberPermissions(session,session.user.id);
 const granted=rows.filter((row:any)=>row.allowed).map((row:any)=>String(row.permission));
 const aliases:Record<string,string[]>={
  "hr.edit":["hr.manage"],"hr.approve":["hr.manage"],"writers.edit":["writers.manage"],
  "earnings.view":["writer_earnings.view"],"earnings.approve":["writer_earnings.approve"],"earnings.approve_final":["writer_earnings.approve"],"earnings.pay":["writer_earnings.pay"],
  "orders.status":["orders.update_stage"],"orders.deliver":["orders.update_stage"],"orders.review":["orders.review"],"production.manage":["orders.assign","orders.update_stage","tasks.manage"],"talent.view":["writers.view"],"talent.manage":["writers.manage"],"accounting.close":["accounting.manage"],"accounting.yearend":["accounting.manage"],"sales.all":["sales.view"]
 };
 return [...new Set([...granted,...granted.flatMap(p=>aliases[p]||[])])];
}
export async function webOrderWorkflows(session:WebSession){
 const token=await webToken(session);
 return allRows("/rest/v1/elitext_order_workflows?select=organization_id,order_id,assigned_to,assigned_by,production_stage,paused_from_stage,version,updated_at&organization_id=eq."+encodeURIComponent(session.organizationId)+"&order=updated_at.desc",token);
}
export async function webOrderWorkflowEvents(session:WebSession,orderId:string){
 const token=await webToken(session);
 return allRows("/rest/v1/elitext_order_workflow_events?select=id,event_type,from_value,to_value,workflow_version,actor_user_id,occurred_at&organization_id=eq."+encodeURIComponent(session.organizationId)+"&order_id=eq."+encodeURIComponent(orderId)+"&order=occurred_at.desc,id.desc",token);
}
export async function webAssignOrder(session:WebSession,orderId:string,assigneeId:string|null,expectedVersion:number){
 const token=await webToken(session);
 return request("/rest/v1/rpc/elitext_assign_order",{method:"POST",body:JSON.stringify({
  p_organization_id:session.organizationId,p_order_id:orderId,p_assigned_to:assigneeId,p_expected_version:expectedVersion
 })},token);
}
export async function webUpdateOrderStage(session:WebSession,orderId:string,stage:string,expectedVersion:number){
 const token=await webToken(session);
 return request("/rest/v1/rpc/elitext_update_order_stage",{method:"POST",body:JSON.stringify({
  p_organization_id:session.organizationId,p_order_id:orderId,p_stage:stage,p_expected_version:expectedVersion
 })},token);
}

export type AdminTable="elitext_finance_suppliers"|"elitext_finance_invoices"|"elitext_finance_payments"|"elitext_finance_expenses"|"elitext_hr_employees"|"elitext_hr_leave_requests"|"elitext_finance_invoice_lines"|"elitext_finance_credit_notes"|"elitext_finance_credit_note_lines"|"elitext_finance_refunds";
const adminFields:Record<AdminTable,string>={
 elitext_finance_suppliers:"id,name,email,phone,address,notes,active,created_at,updated_at",
 elitext_finance_invoices:"id,invoice_number,client_id,issue_date,due_date,currency,description,quantity,unit_price_cents,subtotal_cents,tax_cents,total_cents,status,notes,version,created_at,updated_at",
 elitext_finance_payments:"id,invoice_id,amount_cents,currency,paid_at,method,reference,notes,created_at",
 elitext_finance_invoice_lines:"id,invoice_id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate,line_subtotal_cents,line_tax_cents,line_total_cents,created_at",
 elitext_finance_credit_notes:"id,invoice_id,credit_number,issue_date,reason,currency,subtotal_cents,tax_cents,total_cents,status,version,created_at",
 elitext_finance_credit_note_lines:"id,credit_note_id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate,line_subtotal_cents,line_tax_cents,line_total_cents,created_at",
 elitext_finance_refunds:"id,payment_id,invoice_id,amount_cents,currency,refunded_at,method,reference,notes,created_by,created_at",
 elitext_finance_expenses:"id,supplier_id,description,category,amount_cents,currency,expense_date,status,reference,notes,paid_from,paid_at,payment_reference,paid_by,version,created_at,updated_at",
 elitext_hr_employees:"id,employee_number,full_name,work_email,phone,job_title,department,start_date,employment_type,status,end_date,notes,version,created_at,updated_at",
 elitext_hr_leave_requests:"id,employee_id,leave_type,from_date,to_date,reason,status,decision_note,requested_by,decided_by,decided_at,version,created_at,updated_at"
};
export async function webInvoiceClients(session:WebSession){
 const token=await webToken(session);
 return request("/rest/v1/rpc/elitext_invoice_client_refs",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId})},token);
}
export async function webInvoiceRefs(session:WebSession){
 const token=await webToken(session);
 return allRows("/rest/v1/elitext_finance_invoices?select=id,invoice_number,client_id,issue_date,due_date,currency,total_cents,status,version&organization_id=eq."+encodeURIComponent(session.organizationId)+"&deleted_at=is.null&order=issue_date.desc",token);
}
export async function webExpenseSupplierRefs(session:WebSession){
 const token=await webToken(session);
 return request("/rest/v1/rpc/elitext_expense_supplier_refs",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId})},token);
}

export async function webAdminRows(session:WebSession,table:AdminTable){
 const token=await webToken(session);
 return allRows("/rest/v1/"+table+"?select="+encodeURIComponent(adminFields[table])+"&organization_id=eq."+encodeURIComponent(session.organizationId)+"&order=created_at.desc,id.desc",token);
}
export async function webAdminCreate(session:WebSession,table:AdminTable,input:any){
 const token=await webToken(session),actor=session.user.id;
 const payload={...input,organization_id:session.organizationId,
  ...(table==="elitext_finance_invoices"||table==="elitext_finance_credit_notes"?{created_by:actor,updated_by:actor}:{}),
  ...(table==="elitext_finance_refunds"||table==="elitext_finance_invoice_lines"||table==="elitext_finance_credit_note_lines"?{created_by:actor}:{}),
  ...(table==="elitext_finance_suppliers"||table==="elitext_finance_expenses"||table==="elitext_hr_employees"?{created_by:actor}:{}),
  ...(table==="elitext_finance_expenses"?{updated_by:actor}:{}),
  ...(table==="elitext_hr_employees"?{updated_by:actor}:{}),
  ...(table==="elitext_finance_payments"?{recorded_by:actor}:{}),
  ...(table==="elitext_hr_leave_requests"?{requested_by:actor}:{})};
 const rows=await request("/rest/v1/"+table,{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify(payload)},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("The record was not saved.");
 return rows[0];
}
export async function webAdminUpdate(session:WebSession,table:AdminTable,id:string,input:any,expectedVersion?:number){
 const token=await webToken(session);
 const payload={...input,...(["elitext_finance_invoices","elitext_finance_expenses","elitext_hr_employees","elitext_hr_leave_requests"].includes(table)?{updated_by:session.user.id}:{})};
 const versionFilter=expectedVersion===undefined?"":"&version=eq."+encodeURIComponent(String(expectedVersion));
 const rows=await request("/rest/v1/"+table+"?id=eq."+encodeURIComponent(id)+"&organization_id=eq."+encodeURIComponent(session.organizationId)+versionFilter,{
  method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify(payload)
 },token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error(expectedVersion===undefined?"The record was not updated. Refresh and check your access.":"This record changed on another device. Refresh before saving.");
 return rows[0];
}

export async function webOrderInstructions(session:WebSession,orderId:string){
 const token=await webToken(session);
 const rows=await allRows("/rest/v1/elitext_order_instructions?select=organization_id,order_id,instructions,version,updated_by,updated_at&organization_id=eq."+encodeURIComponent(session.organizationId)+"&order_id=eq."+encodeURIComponent(orderId),token);
 return rows[0]||null;
}
export async function webSaveOrderInstructions(session:WebSession,orderId:string,instructions:string,expectedVersion:number){
 const token=await webToken(session),payload={instructions,updated_by:session.user.id};
 const path="/rest/v1/elitext_order_instructions?organization_id=eq."+encodeURIComponent(session.organizationId)+"&order_id=eq."+encodeURIComponent(orderId);
 const rows=await request(expectedVersion===0?"/rest/v1/elitext_order_instructions":path+(expectedVersion>0?"&version=eq."+encodeURIComponent(String(expectedVersion)):""),{
  method:expectedVersion===0?"POST":"PATCH",headers:{"Prefer":"return=representation"},
  body:JSON.stringify(expectedVersion===0?{...payload,organization_id:session.organizationId,order_id:orderId}:payload)
 },token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("Instructions changed or access was revoked. Refresh before saving.");
 return rows[0];
}


export type AccountingTable="elitext_accounting_accounts"|"elitext_accounting_exchange_rates"|"elitext_accounting_journals"|"elitext_accounting_journal_lines"|"elitext_accounting_trial_balance"|"elitext_accounting_profit_loss"|"elitext_accounting_balance_sheet"|"elitext_accounting_bank_reconciliations"|"elitext_accounting_bank_statement_lines";
const accountingFields:Record<AccountingTable,string>={
 elitext_accounting_accounts:"id,code,name,account_type,currency,is_cash,is_system,active,created_at,updated_at",
 elitext_accounting_exchange_rates:"id,effective_date,kes_per_usd,note,created_by,created_at",
 elitext_accounting_journals:"id,journal_number,journal_date,memo,currency,kes_per_usd,source,source_id,status,reverses_id,created_by,created_at",
 elitext_accounting_journal_lines:"id,journal_id,account_id,debit_base_cents,credit_base_cents,debit_original_cents,credit_original_cents,currency,memo",
 elitext_accounting_trial_balance:"account_id,code,name,account_type,currency,debit_base_cents,credit_base_cents,net_debit_base_cents",
 elitext_accounting_profit_loss:"account_id,code,name,account_type,amount_base_cents",
 elitext_accounting_balance_sheet:"account_id,code,name,account_type,balance_base_cents",
 elitext_accounting_bank_reconciliations:"id,account_id,statement_date,opening_balance_cents,closing_balance_cents,currency,status,version,created_by,completed_by,completed_at,created_at",
 elitext_accounting_bank_statement_lines:"id,reconciliation_id,statement_date,description,reference,amount_cents,matched_journal_line_id,status,created_by,created_at"
};
export async function webAccountingRows(session:WebSession,table:AccountingTable){
 const token=await webToken(session);
 return allRows("/rest/v1/"+table+"?select="+encodeURIComponent(accountingFields[table])+"&organization_id=eq."+encodeURIComponent(session.organizationId)+(table==="elitext_accounting_accounts"?"&order=code.asc":table==="elitext_accounting_exchange_rates"?"&order=effective_date.desc":table==="elitext_accounting_journals"?"&order=journal_date.desc,created_at.desc":table==="elitext_accounting_bank_reconciliations"?"&order=statement_date.desc":table==="elitext_accounting_bank_statement_lines"?"&order=statement_date.asc,created_at.asc":""),token);
}
export async function webSeedAccountingChart(session:WebSession){
 const token=await webToken(session);
 return request("/rest/v1/rpc/elitext_seed_accounting_chart",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId})},token);
}
export async function webCreateAccountingAccount(session:WebSession,input:{code:string;name:string;account_type:string;currency:string|null;is_cash:boolean}){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_accounting_accounts",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({...input,organization_id:session.organizationId,created_by:session.user.id})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("The account was not saved.");
 return rows[0];
}
export async function webCreateAccountingRate(session:WebSession,input:{effective_date:string;kes_per_usd:number;note:string|null}){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_accounting_exchange_rates",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({...input,organization_id:session.organizationId,created_by:session.user.id})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("The exchange rate was not saved.");
 return rows[0];
}
export async function webPostAccountingJournal(session:WebSession,input:{journal_number:string;journal_date:string;memo:string;currency:string;kes_per_usd:number;lines:{account_code:string;debit_cents:number;credit_cents:number;currency:string;memo?:string|null}[]}){
 const token=await webToken(session);
 return request("/rest/v1/rpc/elitext_post_accounting_journal",{method:"POST",body:JSON.stringify({
  p_organization_id:session.organizationId,p_journal_number:input.journal_number,p_journal_date:input.journal_date,
  p_memo:input.memo,p_currency:input.currency,p_kes_per_usd:input.kes_per_usd,p_source:"manual",p_source_id:null,p_lines:input.lines
 })},token);
}


export type PayrollTable="elitext_hr_employees"|"elitext_payroll_tax_profiles"|"elitext_payroll_compensation"|"elitext_payroll_parameters"|"elitext_payroll_runs"|"elitext_payroll_slips"|"elitext_payroll_approvals"|"elitext_payroll_remittances"|"elitext_payroll_run_journals";
const payrollFields:Record<PayrollTable,string>={
 elitext_hr_employees:"id,employee_number,full_name,job_title,department,start_date,end_date,status,employment_type",
 elitext_payroll_tax_profiles:"id,employee_id,resident,insurance_premiums_cents,other_deductions_cents,paye_exemption,nssf_exemption,shif_exemption,ahl_exemption,id_number,kra_pin,nssf_number,shif_number,bank_name,bank_account,version",
 elitext_payroll_compensation:"id,employee_id,effective_from,basic_salary_cents,regular_allowances_cents,note",
 elitext_payroll_parameters:"id,effective_from,parameters,source_note,version",
 elitext_payroll_runs:"id,period,parameters_id,status,required_approvals,gross_total_cents,net_total_cents,employer_cost_total_cents,prepared_by,prepared_at,reviewed_by,reviewed_at,approved_by,approved_at,paid_at,version",
 elitext_payroll_slips:"id,run_id,employee_id,basic_cents,allowances_cents,piece_cents,bonus_cents,overtime_cents,gross_cents,nssf_cents,nssf_employer_cents,shif_cents,ahl_cents,ahl_employer_cents,nita_cents,taxable_cents,tax_cents,relief_cents,paye_cents,other_deductions_cents,net_cents,employer_cost_cents,flags,payment_status,paid_at,payment_reference",
 elitext_payroll_approvals:"id,run_id,level,decision,note,decided_by,decided_at",
 elitext_payroll_remittances:"id,run_id,contribution_type,amount_cents,paid_at,reference,recorded_by,created_at",
 elitext_payroll_run_journals:"id,run_id,journal_id,posted_by,posted_at"
};
export async function webPayrollRows(session:WebSession,table:PayrollTable){
 const token=await webToken(session);
 return allRows("/rest/v1/"+table+"?select="+encodeURIComponent(payrollFields[table])+"&organization_id=eq."+encodeURIComponent(session.organizationId)+(table==="elitext_hr_employees"?"&order=full_name.asc":table==="elitext_payroll_compensation"?"&order=effective_from.asc":table==="elitext_payroll_parameters"?"&order=effective_from.desc":table==="elitext_payroll_runs"?"&order=period.desc":""),token);
}
export async function webSeedPayrollParameters(session:WebSession){
 return request("/rest/v1/rpc/elitext_seed_payroll_parameters",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId})},await webToken(session));
}
export async function webSavePayrollProfile(session:WebSession,input:Record<string,any>){
 const body={...input,organization_id:session.organizationId,created_by:session.user.id,updated_by:session.user.id};
 return request("/rest/v1/elitext_payroll_tax_profiles?on_conflict=organization_id,employee_id",{method:"POST",headers:{"Prefer":"resolution=merge-duplicates,return=representation"},body:JSON.stringify(body)},await webToken(session));
}
export async function webSavePayrollCompensation(session:WebSession,input:{employee_id:string;effective_from:string;basic_salary_cents:number;regular_allowances_cents:number;note?:string|null}){
 return request("/rest/v1/elitext_payroll_compensation",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({...input,organization_id:session.organizationId,created_by:session.user.id})},await webToken(session));
}
export async function webSavePayrollParameters(session:WebSession,input:{effective_from:string;parameters:unknown;source_note:string}){
 return request("/rest/v1/elitext_payroll_parameters?on_conflict=organization_id,effective_from",{method:"POST",headers:{"Prefer":"resolution=merge-duplicates,return=representation"},body:JSON.stringify({...input,organization_id:session.organizationId,created_by:session.user.id,updated_by:session.user.id})},await webToken(session));
}
export async function webCreatePayrollRun(session:WebSession,input:{period:string;parameters_id:string;required_approvals:number;slips:any[]}){
 return request("/rest/v1/rpc/elitext_create_payroll_run",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId,p_period:input.period,p_parameters_id:input.parameters_id,p_required_approvals:input.required_approvals,p_slips:input.slips})},await webToken(session));
}
export async function webReviewPayrollRun(session:WebSession,runId:string,version:number){
 return request("/rest/v1/rpc/elitext_review_payroll_run",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId,p_run_id:runId,p_expected_version:version})},await webToken(session));
}
export async function webApprovePayrollRun(session:WebSession,runId:string,version:number,decision:"Approved"|"Rejected",note:string){
 return request("/rest/v1/rpc/elitext_approve_payroll_run",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId,p_run_id:runId,p_expected_version:version,p_decision:decision,p_note:note})},await webToken(session));
}
export async function webMarkPayrollSlipPaid(session:WebSession,slipId:string,reference:string){
 return request("/rest/v1/rpc/elitext_mark_payroll_slip_paid",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId,p_slip_id:slipId,p_reference:reference})},await webToken(session));
}
export async function webRecordPayrollRemittance(session:WebSession,input:{run_id:string;contribution_type:string;amount_cents:number;paid_at:string;reference:string}){
 return request("/rest/v1/rpc/elitext_record_payroll_remittance",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId,p_run_id:input.run_id,p_type:input.contribution_type,p_amount_cents:input.amount_cents,p_paid_at:input.paid_at,p_reference:input.reference})},await webToken(session));
}


export async function webPostPayrollLedger(session:WebSession,runId:string){
 return request("/rest/v1/rpc/elitext_post_payroll_to_ledger",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId,p_run_id:runId})},await webToken(session));
}

export async function webCreateInvoiceWithLines(session:WebSession,invoice:Record<string,any>,lines:Record<string,any>[]){
 return request("/rest/v1/rpc/elitext_create_invoice_with_lines",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId,p_invoice:invoice,p_lines:lines})},await webToken(session));
}
export async function webIssueCreditNote(session:WebSession,input:{invoice_id:string;credit_number:string;issue_date:string;reason:string;lines:Record<string,any>[]}){
 return request("/rest/v1/rpc/elitext_issue_credit_note",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId,p_invoice_id:input.invoice_id,p_credit_number:input.credit_number,p_issue_date:input.issue_date,p_reason:input.reason,p_lines:input.lines})},await webToken(session));
}

export async function webCreateBankReconciliation(session:WebSession,input:{account_id:string;statement_date:string;opening_balance_cents:number;closing_balance_cents:number;currency:string}){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_accounting_bank_reconciliations",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({...input,organization_id:session.organizationId,created_by:session.user.id})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("Bank reconciliation was not created.");
 return rows[0];
}
export async function webAddBankStatementLine(session:WebSession,input:{reconciliation_id:string;statement_date:string;description:string;reference:string|null;amount_cents:number}){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_accounting_bank_statement_lines",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({...input,organization_id:session.organizationId,created_by:session.user.id,status:"Unmatched"})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("Bank statement line was not saved.");
 return rows[0];
}
export async function webMatchBankStatementLine(session:WebSession,reconciliationId:string,lineId:string,journalLineId:string){
 return request("/rest/v1/rpc/elitext_match_bank_statement_line",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId,p_reconciliation_id:reconciliationId,p_statement_line_id:lineId,p_journal_line_id:journalLineId})},await webToken(session));
}
export async function webCompleteBankReconciliation(session:WebSession,reconciliationId:string){
 return request("/rest/v1/rpc/elitext_complete_bank_reconciliation",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId,p_reconciliation_id:reconciliationId})},await webToken(session));
}


// V14.0 shared production domain. These rows are canonical cloud records;
// desktop SQLite adapters use the same UUIDs through their local ID maps.
export async function webProductionRows(session:WebSession){
 const token=await webToken(session),org="&organization_id=eq."+encodeURIComponent(session.organizationId);
 const [writers,rates,earnings,tasks,comments,orders,workflows,activities,services,members]=await Promise.all([
  allRows("/rest/v1/elitext_writers?select=id,user_id,full_name,email,phone,classification,status,notes,version,updated_at&deleted_at=is.null"+org+"&order=full_name.asc",token),
  allRows("/rest/v1/elitext_writer_rates?select=id,writer_id,service_id,rate_cents,currency,effective_from,effective_to,version,updated_at"+org+"&order=effective_from.desc",token),
  allRows("/rest/v1/elitext_writer_earnings?select=id,writer_id,order_id,pages,rate_cents,gross_cents,bonus_cents,wht_cents,currency,status,required_levels,current_level,decided_by,decided_at,reject_reason,paid_at,pay_ref,version,updated_at,created_at"+org+"&order=created_at.desc",token),
  allRows("/rest/v1/elitext_tasks?select=id,title,description,assignee_id,created_by,priority,status,due_date,link_type,link_ref,done_at,version,updated_at,created_at&deleted_at=is.null"+org+"&order=updated_at.desc",token),
  allRows("/rest/v1/elitext_task_comments?select=id,task_id,by_user,text,created_at"+org+"&order=created_at.asc",token),
  webRows(session,"elitext_orders"),
  webOrderWorkflows(session),
  allRows("/rest/v1/elitext_order_activity?select=id,order_id,event_type,detail,actor_id,occurred_at&organization_id=eq."+encodeURIComponent(session.organizationId)+"&order=occurred_at.desc",token),
  webRows(session,"elitext_services"),
  webTeamMembers(session)
 ]);
 return {writers,rates,earnings,tasks,comments,orders,workflows,activities,services,members};
}
export async function webAnalyticsRows(session:WebSession){
 const token=await webToken(session),org="&organization_id=eq."+encodeURIComponent(session.organizationId);
 const grants=await webMyPermissions(session),admin=["owner","admin"].includes(session.role);
 const writersAllowed=admin||grants.includes("analytics.writers"),staffAllowed=admin||grants.includes("analytics.staff");
 const [writers,orders,workflows,workflowEvents,orderEvents,tasks,members]=await Promise.all([
  writersAllowed?allRows("/rest/v1/elitext_writers?select=id,user_id,full_name,classification,status,deleted_at"+org+"&deleted_at=is.null&order=full_name.asc",token):Promise.resolve([]),
  (writersAllowed||staffAllowed)?allRows("/rest/v1/elitext_orders?select=id,order_number,title,pages,deadline,status,pages_submitted,pages_approved,submitted_at,created_at"+org+"&deleted_at=is.null",token):Promise.resolve([]),
  (writersAllowed||staffAllowed)?allRows("/rest/v1/elitext_order_workflows?select=order_id,assigned_to,production_stage,version,updated_at"+org,token):Promise.resolve([]),
  (writersAllowed||staffAllowed)?allRows("/rest/v1/elitext_order_workflow_events?select=id,order_id,event_type,from_value,to_value,actor_user_id,occurred_at"+org+"&order=occurred_at.asc,id.asc",token):Promise.resolve([]),
  (writersAllowed||staffAllowed)?allRows("/rest/v1/elitext_order_events?select=id,order_id,event_type,from_status,to_status,actor_user_id,occurred_at"+org+"&order=occurred_at.asc,id.asc",token):Promise.resolve([]),
  staffAllowed?allRows("/rest/v1/elitext_tasks?select=id,title,assignee_id,created_by,status,due_date,done_at,created_at"+org+"&deleted_at=is.null",token):Promise.resolve([]),
  staffAllowed?webTeamMembers(session):Promise.resolve([])
 ]);
 return {writers,orders,workflows,workflowEvents,orderEvents,tasks,members,writersAllowed,staffAllowed};
}
export async function webCreateWriter(session:WebSession,input:{user_id:string|null;full_name:string;email:string|null;phone:string|null;classification:string;status:string;notes:string|null}){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_writers",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({...input,organization_id:session.organizationId,updated_by:session.user.id})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("Writer profile was not saved.");
 return rows[0];
}
export async function webUpdateWriter(session:WebSession,id:string,version:number,input:Record<string,unknown>){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_writers?id=eq."+encodeURIComponent(id)+"&organization_id=eq."+encodeURIComponent(session.organizationId)+"&version=eq."+version,{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({...input,updated_by:session.user.id})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("Writer changed on another device or you do not have permission. Refresh and try again.");
 return rows[0];
}
export async function webSaveWriterRate(session:WebSession,input:{writer_id:string;service_id:string|null;rate_cents:number;currency:"KES"|"USD";effective_from:string;effective_to:string|null}){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_writer_rates",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({...input,organization_id:session.organizationId,updated_by:session.user.id})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("Writer rate was not saved.");
 return rows[0];
}
export async function webCreateTask(session:WebSession,input:{title:string;description:string|null;assignee_id:string;priority:string;due_date:string|null;link_type:string|null;link_ref:string|null}){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_tasks",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({...input,organization_id:session.organizationId,created_by:session.user.id,updated_by:session.user.id})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("Task was not saved.");
 return rows[0];
}
export async function webUpdateTask(session:WebSession,id:string,version:number,patch:Record<string,unknown>){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_tasks?id=eq."+encodeURIComponent(id)+"&organization_id=eq."+encodeURIComponent(session.organizationId)+"&version=eq."+version,{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({...patch,updated_by:session.user.id})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("Task changed on another device or you do not have permission. Refresh and try again.");
 return rows[0];
}
export async function webAddTaskComment(session:WebSession,taskId:string,textValue:string){
 const token=await webToken(session),body=textValue.trim();
 if(!body)throw new Error("Enter a comment.");
 const rows=await request("/rest/v1/elitext_task_comments",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:session.organizationId,task_id:taskId,by_user:session.user.id,text:body})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("Comment was not saved.");
 return rows[0];
}
export async function webCreateWriterEarning(session:WebSession,input:{writer_id:string;order_id:string;pages:number;rate_cents:number;gross_cents:number;bonus_cents:number;wht_cents:number;currency:"KES"|"USD";required_levels:number}){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_writer_earnings",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({...input,organization_id:session.organizationId,updated_by:session.user.id})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("Writer earning was not created. It may already exist for this order.");
 return rows[0];
}
export async function webDecideWriterEarning(session:WebSession,earningId:string,decision:"Approved"|"Rejected",note:string,expectedVersion:number){
 const token=await webToken(session);
 return request("/rest/v1/rpc/elitext_decide_writer_earning",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId,p_earning_id:earningId,p_decision:decision,p_note:note,p_expected_version:expectedVersion})},token);
}
export async function webMarkWriterEarningPaid(session:WebSession,earningId:string,expectedVersion:number,payRef:string){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_writer_earnings?id=eq."+encodeURIComponent(earningId)+"&organization_id=eq."+encodeURIComponent(session.organizationId)+"&version=eq."+expectedVersion+"&status=eq.Approved",{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({status:"Paid",paid_at:new Date().toISOString(),pay_ref:payRef.trim(),updated_by:session.user.id})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("Earning changed, is not approved, or you do not have payment permission.");
 return rows[0];
}

export async function webSubmitOrderWork(session:WebSession,order:any,pages:number,notes:string){
 const token=await webToken(session);
 if(!Number.isFinite(pages)||pages<=0||pages>Number(order.pages))throw new Error("Submitted pages must be positive and cannot exceed the order.");
 return request("/rest/v1/rpc/elitext_submit_order_work",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId,p_order_id:order.id,p_pages_submitted:pages,p_writer_notes:notes,p_expected_order_version:Number(order.version),p_expected_workflow_version:Number(order.workflow_version)})},token);
}
export async function webReviewOrderWork(session:WebSession,order:any,decision:"Approved"|"Revision",pagesApproved:number,note:string){
 const token=await webToken(session);
 if(!Number.isFinite(pagesApproved)||pagesApproved<0||pagesApproved>Number(order.pages_submitted||0))throw new Error("Approved pages cannot exceed the submitted pages.");
 return request("/rest/v1/rpc/elitext_review_order_work",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId,p_order_id:order.id,p_decision:decision,p_pages_approved:pagesApproved,p_note:note,p_expected_order_version:Number(order.version),p_expected_workflow_version:Number(order.workflow_version)})},token);
}

export async function webOwnerRows(session:WebSession,includeAccounts=true){
 const token=await webToken(session);
 const [profiles,distributions]=await Promise.all([
  allRows("/rest/v1/elitext_owner_profiles?select=organization_id,user_id,employee_id,writer_id,created_at,updated_at&organization_id=eq."+encodeURIComponent(session.organizationId),token),
  allRows("/rest/v1/elitext_owner_distributions?select=id,owner_user_id,distribution_date,gross_cents,wht_cents,net_cents,currency,paid_from,reference,note,recorded_by,journal_id,version,created_at&organization_id=eq."+encodeURIComponent(session.organizationId)+"&order=distribution_date.desc,created_at.desc",token)
 ]);
 const [accounts,rates]=includeAccounts?await Promise.all([webAccountingRows(session,"elitext_accounting_accounts"),webAccountingRows(session,"elitext_accounting_exchange_rates")]):[[],[]];
 return {profiles,distributions,accounts,rates};
}
export async function webRecordOwnerDistribution(session:WebSession,input:{date:string;gross_cents:number;wht_cents:number;currency:"KES"|"USD";paid_from:string;reference:string;note:string}){
 const token=await webToken(session);
 return request("/rest/v1/rpc/elitext_record_owner_distribution",{method:"POST",body:JSON.stringify({p_organization_id:session.organizationId,p_date:input.date,p_gross_cents:input.gross_cents,p_wht_cents:input.wht_cents,p_currency:input.currency,p_paid_from:input.paid_from,p_reference:input.reference,p_note:input.note})},token);
}
export async function webConfigureOwnerProfile(session:WebSession,input:{employee_id:string;writer_id:string}){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_owner_profiles?on_conflict=organization_id,user_id",{method:"POST",headers:{"Prefer":"resolution=merge-duplicates,return=representation"},body:JSON.stringify({organization_id:session.organizationId,user_id:session.user.id,employee_id:input.employee_id,writer_id:input.writer_id,updated_at:new Date().toISOString()})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("Owner identity could not be linked. Check owner.manage permission and the selected employee and writer records.");
 return rows[0];
}


/* Shared calendar and planning APIs. RLS is the authority for team visibility and edits. */
export async function webCalendarRows(session:WebSession){
 const token=await webToken(session),org="&organization_id=eq."+encodeURIComponent(session.organizationId);
 const [events,tasks,members,lines,notifications]=await Promise.all([
  allRows("/rest/v1/elitext_calendar_events?select=id,calendar_owner_id,title,description,location,category,color,start_at,end_at,all_day,timezone,task_id,recurrence_rule,version,created_by,updated_by,updated_at,cancelled_at"+org+"&cancelled_at=is.null&order=start_at.asc,id.asc",token),
  allRows("/rest/v1/elitext_tasks?select=id,title,description,assignee_id,created_by,priority,status,due_date,done_at,version,updated_at"+org+"&deleted_at=is.null&status=not.in.(Done,Cancelled)&order=due_date.asc.nullslast,id.asc",token),
  webTeamMembers(session),
  allRows("/rest/v1/elitext_calendar_reporting_lines?select=manager_user_id,subordinate_user_id,active"+org+"&active=eq.true&order=manager_user_id.asc,subordinate_user_id.asc",token),
  allRows("/rest/v1/elitext_calendar_notifications?select=id,actor_user_id,event_id,task_id,notification_type,title,body,read_at,created_at"+org+"&order=created_at.desc,id.asc",token)
 ]);
 return {events,tasks,members,lines,notifications};
}
export async function webCalendarCreateEvent(session:WebSession,input:Record<string,unknown>){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_calendar_events",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({...input,organization_id:session.organizationId,created_by:session.user.id,updated_by:session.user.id})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("Calendar event was not saved.");
 return rows[0];
}
export async function webCalendarUpdateEvent(session:WebSession,id:string,version:number,patch:Record<string,unknown>){
 const token=await webToken(session);
 const rows=await request("/rest/v1/elitext_calendar_events?id=eq."+encodeURIComponent(id)+"&organization_id=eq."+encodeURIComponent(session.organizationId)+"&version=eq."+version,{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({...patch,updated_by:session.user.id,version:version+1,updated_at:new Date().toISOString()})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("This event changed on another device or you do not have permission. Refresh and try again.");
 return rows[0];
}
export async function webCalendarMarkNotificationRead(session:WebSession,id:string){
 const token=await webToken(session);
 await request("/rest/v1/elitext_calendar_notifications?id=eq."+encodeURIComponent(id)+"&organization_id=eq."+encodeURIComponent(session.organizationId),{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({read_at:new Date().toISOString()})},token);
}
export async function webCalendarSetReportingLine(session:WebSession,managerId:string,subordinateId:string,active:boolean){
 const token=await webToken(session);
 if(active){
  await request("/rest/v1/elitext_calendar_reporting_lines?on_conflict=organization_id,manager_user_id,subordinate_user_id",{method:"POST",headers:{"Prefer":"resolution=ignore-duplicates,return=minimal"},body:JSON.stringify({organization_id:session.organizationId,manager_user_id:managerId,subordinate_user_id:subordinateId,active:true,created_by:session.user.id})},token);
  await request("/rest/v1/elitext_calendar_reporting_lines?organization_id=eq."+encodeURIComponent(session.organizationId)+"&manager_user_id=eq."+encodeURIComponent(managerId)+"&subordinate_user_id=eq."+encodeURIComponent(subordinateId),{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({active:true,updated_at:new Date().toISOString()})},token);
 }else await request("/rest/v1/elitext_calendar_reporting_lines?organization_id=eq."+encodeURIComponent(session.organizationId)+"&manager_user_id=eq."+encodeURIComponent(managerId)+"&subordinate_user_id=eq."+encodeURIComponent(subordinateId),{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({active:false,updated_at:new Date().toISOString()})},token);
}
