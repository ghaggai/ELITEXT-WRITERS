import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"GET, OPTIONS"};
const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
const digest=async(value:string)=>{const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return [...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,"0")).join("");};

Deno.serve(async(request)=>{
 if(request.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(request.method!=="GET")return respond({error:"Method not allowed."},405);
 const token=new URL(request.url).searchParams.get("token")||"";
 if(!/^[0-9a-f]{64}$/i.test(token))return respond({error:"This onboarding link is invalid."},404);
 const url=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!service)return respond({error:"Onboarding service is unavailable."},500);
 const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const tokenHash=await digest(token);
 const {data:form,error}=await admin.from("elitext_onboarding_forms").select("id,organization_id,client_id,expires_at,status,processing_at")
  .eq("token_hash",tokenHash).maybeSingle();
 if(error)return respond({error:"Could not verify this onboarding link."},500);
 // A submission interrupted over 15 minutes ago can be retried; submit-onboarding reopens it.
 const stale=form?.status==="processing"&&!!form.processing_at&&Date.now()-new Date(form.processing_at).getTime()>15*60*1000;
 if(!form||(form.status!=="open"&&!stale)||new Date(form.expires_at).getTime()<=Date.now())return respond({error:"This onboarding link has expired or has already been used."},410);
 const {data:client,error:clientError}=await admin.from("elitext_clients").select("name").eq("id",form.client_id).eq("organization_id",form.organization_id).maybeSingle();
 if(clientError||!client)return respond({error:"The client record for this form is unavailable."},404);
 return respond({client_name:client.name,expires_at:form.expires_at,form_available:true});
});
