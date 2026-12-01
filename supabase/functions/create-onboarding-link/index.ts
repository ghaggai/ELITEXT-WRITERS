import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const digest=async(value:string)=>{const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return [...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,"0")).join("");};
const randomToken=()=>{const bytes=crypto.getRandomValues(new Uint8Array(32));return [...bytes].map(b=>b.toString(16).padStart(2,"0")).join("");};

Deno.serve(async(request)=>{
 if(request.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(request.method!=="POST")return respond({error:"Method not allowed."},405);
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 const webBase=Deno.env.get("ELITEXT_WEB_BASE_URL");
 if(!url||!anon||!service||!webBase)return respond({error:"Onboarding server configuration is incomplete."},500);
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
 if(!body.client_id||!/^[0-9a-f-]{36}$/i.test(body.client_id))return respond({error:"A valid client_id is required."},400);
 const days=Math.max(1,Math.min(30,Number(body.expires_in_days)||7));
 const token=randomToken(),tokenHash=await digest(token),expiresAt=new Date(Date.now()+days*86400000).toISOString();
 let selectedOrg="";
 for(const membership of memberships||[]){
  const {data:client}=await admin.from("elitext_clients").select("id").eq("id",body.client_id).eq("organization_id",membership.organization_id).is("deleted_at",null).maybeSingle();
  if(client){selectedOrg=membership.organization_id;break;}
 }
 if(!selectedOrg)return respond({error:"Client not found in an organisation you administer."},404);
 const {data:form,error}=await admin.from("elitext_onboarding_forms").insert({
  organization_id:selectedOrg,client_id:body.client_id,token_hash:tokenHash,expires_at:expiresAt,created_by:authData.user.id,status:"open",
 }).select("id,expires_at").single();
 if(error||!form)return respond({error:"Could not create onboarding link."},500);
 const link=webBase.replace(/\/$/,"")+"/onboard.html?token="+encodeURIComponent(token);
 return respond({id:form.id,expires_at:form.expires_at,url:link});
});
