import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});

Deno.serve(async(request)=>{
 if(request.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(request.method!=="POST")return respond({error:"Method not allowed."},405);
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!anon||!service)return respond({error:"Document service is unavailable."},500);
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
 if(!body.document_id||!/^[0-9a-f-]{36}$/i.test(body.document_id))return respond({error:"A valid document_id is required."},400);
 const {data:document,error}=await admin.from("elitext_onboarding_documents").select("id,organization_id,storage_path,original_name")
  .eq("id",body.document_id).maybeSingle();
 if(error)return respond({error:"Could not load document."},500);
 if(!document||!memberships?.some(m=>m.organization_id===document.organization_id))return respond({error:"Document not found in an organisation you administer."},404);
 const {data:signed,error:signedError}=await admin.storage.from("elitext-client-documents").createSignedUrl(document.storage_path,60);
 if(signedError||!signed?.signedUrl)return respond({error:"Could not create a secure document link."},500);
 return respond({url:signed.signedUrl,expires_in_seconds:60,filename:document.original_name});
});
