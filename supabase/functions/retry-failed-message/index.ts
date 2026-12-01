import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async(request)=>{
 if(request.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(request.method!=="POST")return respond({error:"Method not allowed."},405);
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!anon||!service)return respond({error:"Server configuration is incomplete."},500);
 const jwt=(request.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
 if(!jwt)return respond({error:"Authentication is required."},401);
 const userClient=createClient(url,anon,{global:{headers:{Authorization:"Bearer "+jwt}}});
 const {data:authData,error:authError}=await userClient.auth.getUser();
 if(authError||!authData.user)return respond({error:"Invalid or expired session."},401);
 const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:memberships,error:membershipError}=await admin.from("elitext_memberships").select("organization_id")
  .eq("user_id",authData.user.id).eq("active",true).in("role",["owner","admin"]);
 if(membershipError)return respond({error:"Could not verify organisation access."},500);
 let body:any;try{body=await request.json()}catch{return respond({error:"A JSON body is required."},400)}
 if(!body.message_id||!/^[0-9a-f-]{36}$/i.test(body.message_id))return respond({error:"A valid message_id is required."},400);
 const {data:message,error:messageError}=await admin.from("elitext_message_queue")
  .select("id,organization_id,campaign_id,client_id,channel,recipient,status,attempt_count")
  .eq("id",body.message_id).maybeSingle();
 if(messageError)return respond({error:"Could not load the message."},500);
 if(!message||!memberships?.some(m=>m.organization_id===message.organization_id))return respond({error:"Message not found in an organisation you administer."},404);
 if(message.status!=="failed")return respond({error:"Only messages with a confirmed failed status can be manually retried. Unknown, sending, sent and cancelled messages are never retried."},409);
 if(Number(message.attempt_count||0)>=3)return respond({error:"This message has reached the three-attempt limit. Investigate the provider response instead of retrying again."},409);
 if(message.campaign_id){
  const {data:campaign,error:campaignError}=await admin.from("elitext_campaigns").select("status")
   .eq("id",message.campaign_id).eq("organization_id",message.organization_id).maybeSingle();
  if(campaignError)return respond({error:"Could not verify campaign status."},500);
  if(!campaign||campaign.status!=="scheduled")return respond({error:"The campaign is not active for dispatch. Resume or review the campaign first."},409);
 }
 const {data:consent,error:consentError}=await admin.from("elitext_contact_consents").select("consent_status,opted_out_at")
  .eq("organization_id",message.organization_id).eq("client_id",message.client_id).eq("channel",message.channel)
  .eq("contact_value",message.recipient).maybeSingle();
 if(consentError)return respond({error:"Could not verify current consent. The message was not retried."},500);
 if(!consent||consent.consent_status!=="opted_in"||consent.opted_out_at)return respond({error:"Retry blocked: the recipient no longer has active consent for this exact channel and address."},403);
 const now=new Date().toISOString();
 const {data:updated,error:updateError}=await admin.from("elitext_message_queue").update({
  status:"queued",scheduled_at:now,last_error:null,provider_status:null,provider_status_at:null,
  provider_message_id:null,last_retry_at:now,last_retry_by:authData.user.id
 }).eq("id",message.id).eq("organization_id",message.organization_id).eq("status","failed").select("id,status,last_retry_at").maybeSingle();
 if(updateError)return respond({error:"Could not queue the manual retry."},500);
 if(!updated)return respond({error:"The message changed before the retry could be queued. Refresh the campaign results."},409);
 return respond({queued:true,message_id:updated.id,status:updated.status,last_retry_at:updated.last_retry_at,attempt_count:Number(message.attempt_count||0)});
});
