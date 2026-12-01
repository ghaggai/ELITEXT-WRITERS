import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async(request)=>{
 if(request.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(request.method!=="POST")return respond({error:"Method not allowed."},405);
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),base=Deno.env.get("ELITEXT_WEB_BASE_URL");
 if(!url||!anon||!service||!base)return respond({error:"Client portal service is not configured."},500);
 const jwt=(request.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
 if(!jwt)return respond({error:"Authentication is required."},401);
 const userClient=createClient(url,anon,{global:{headers:{Authorization:"Bearer "+jwt}});
 const {data:authData,error:authError}=await userClient.auth.getUser();
 if(authError||!authData.user)return respond({error:"Invalid or expired session."},401);
 const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:memberships,error:membershipError}=await admin.from("elitext_memberships").select("organization_id")
  .eq("user_id",authData.user.id).eq("active",true).in("role",["owner","admin"]);
 if(membershipError)return respond({error:"Could not verify organisation access."},500);
 let body:any;try{body=await request.json()}catch{return respond({error:"A JSON body is required."},400)}
 if(!body.client_id||!/^[0-9a-f-]{36}$/i.test(body.client_id))return respond({error:"A valid client_id is required."},400);
 let orgId="";
 for(const membership of memberships||[]){
  const {data:client,error}=await admin.from("elitext_clients").select("id,email,name").eq("id",body.client_id).eq("organization_id",membership.organization_id).maybeSingle();
  if(error)return respond({error:"Could not load the client record."},500);
  if(client){if(!client.email)return respond({error:"Add an email address to this client before sending a portal invitation."},400);orgId=membership.organization_id;break;}
 }
 if(!orgId)return respond({error:"Client not found in an organisation you administer."},404);
 const {data:existing,error:existingError}=await admin.from("elitext_client_portal_memberships").select("id")
  .eq("organization_id",orgId).eq("client_id",body.client_id).eq("active",true).limit(1);
 if(existingError)return respond({error:"Could not check existing portal access."},500);
 if(existing?.length)return respond({error:"This client already has an active portal login."},409);
 const {data:invited,error:inviteError}=await admin.auth.admin.inviteUserByEmail(
  (await admin.from("elitext_clients").select("email").eq("id",body.client_id).eq("organization_id",orgId).single()).data.email,
  {redirectTo:base.replace(/\/$/,"")+"/portal.html"}
 );
 if(inviteError||!invited.user)return respond({error:inviteError?.message||"Could not send the portal invitation."},400);
 const {error:insertError}=await admin.from("elitext_client_portal_memberships").insert({
  organization_id:orgId,client_id:body.client_id,user_id:invited.user.id,invited_by:authData.user.id,active:true
 });
 if(insertError)return respond({error:"The invitation email was sent, but the portal access record could not be saved. Contact support before sending another invite."},500);
 return respond({invited:true,email:invited.user.email});
});
