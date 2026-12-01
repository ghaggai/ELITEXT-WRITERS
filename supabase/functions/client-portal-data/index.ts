import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"GET, OPTIONS"};
const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async(request)=>{
 if(request.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(request.method!=="GET")return respond({error:"Method not allowed."},405);
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!anon||!service)return respond({error:"Client portal is unavailable."},500);
 const jwt=(request.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
 if(!jwt)return respond({error:"Authentication is required."},401);
 const userClient=createClient(url,anon,{global:{headers:{Authorization:"Bearer "+jwt}}});
 const {data:authData,error:authError}=await userClient.auth.getUser();
 if(authError||!authData.user)return respond({error:"Invalid or expired session."},401);
 const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:links,error:linkError}=await admin.from("elitext_client_portal_memberships")
  .select("organization_id,client_id").eq("user_id",authData.user.id).eq("active",true);
 if(linkError)return respond({error:"Could not load your portal access."},500);
 if(!links?.length)return respond({error:"No active client portal access is linked to this account."},403);
 const accounts:any[]=[];
 for(const link of links){
  const {data:client,error:clientError}=await admin.from("elitext_clients")
   .select("id,name,email,phone,city,country,client_type").eq("organization_id",link.organization_id).eq("id",link.client_id).is("deleted_at",null).maybeSingle();
  if(clientError)return respond({error:"Could not load your client profile."},500);
  if(!client)continue;
  const {data:orders,error:ordersError}=await admin.from("elitext_orders")
   .select("id,order_number,title,service_name_snapshot,pages,deadline,priority,status,created_at,updated_at")
   .eq("organization_id",link.organization_id).eq("client_id",link.client_id).is("deleted_at",null).order("deadline",{ascending:true});
  if(ordersError)return respond({error:"Could not load your orders."},500);
  accounts.push({client,orders:orders||[]});
  await admin.from("elitext_client_portal_memberships").update({last_seen_at:new Date().toISOString()})
   .eq("organization_id",link.organization_id).eq("client_id",link.client_id).eq("user_id",authData.user.id);
 }
 return respond({accounts});
});
