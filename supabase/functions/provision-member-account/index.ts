import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async(request)=>{
 if(request.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(request.method!=="POST")return respond({error:"Method not allowed."},405);
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!anon||!service)return respond({error:"Member account provisioning is not configured."},500);
 const jwt=(request.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
 if(!jwt)return respond({error:"Authentication is required."},401);
 const userClient=createClient(url,anon,{global:{headers:{Authorization:"Bearer "+jwt}}});
 const {data:authData,error:authError}=await userClient.auth.getUser();
 if(authError||!authData.user)return respond({error:"Invalid or expired session."},401);
 const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:memberships,error:membershipError}=await admin.from("elitext_memberships").select("organization_id,role").eq("user_id",authData.user.id).eq("active",true).in("role",["owner","admin"]);
 if(membershipError)return respond({error:"Could not verify organisation permissions."},500);
 if(!memberships?.length)return respond({error:"Only organisation owners and administrators can provision accounts."},403);
 let body:any;try{body=await request.json()}catch{return respond({error:"A JSON body is required."},400)}
 const email=String(body.email||"").trim().toLowerCase(),password=String(body.password||""),fullName=String(body.full_name||"").trim(),role=body.role;
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||password.length<8||password.length>128||!fullName||fullName.length>160||!["admin","staff"].includes(role))return respond({error:"A valid email, name, password (8-128 characters), and admin/staff role are required."},400);
 if(email===String(authData.user.email||"").toLowerCase())return respond({error:"You cannot provision your own account through member management."},400);
 if(role==="admin"&&!memberships.some((m:any)=>m.role==="owner"))return respond({error:"Only an organisation owner can grant administrator access."},403);
 const chosenMembership=role==="admin"?(memberships.find((m:any)=>m.role==="owner")):memberships[0];
 if(!chosenMembership)return respond({error:"Only an organisation owner can grant administrator access."},403);
 const orgId=chosenMembership.organization_id;
 const {data:users,error:listError}=await admin.auth.admin.listUsers({page:1,perPage:1000});
 if(listError)return respond({error:"Could not check existing Supabase accounts."},500);
 let target=(users.users||[]).find((u:any)=>String(u.email||"").toLowerCase()===email);
 if(target){
  const {data:targetMemberships,error:targetError}=await admin.from("elitext_memberships").select("organization_id,role,active").eq("user_id",target.id);
  if(targetError)return respond({error:"Could not check the target account's organisation access."},500);
  if((targetMemberships||[]).some((m:any)=>m.active&&m.organization_id!==orgId))return respond({error:"This email is already active in another organisation. Use a dedicated Elitext account."},409);
  // Resetting a password is account takeover: never let it reach a more privileged member.
  const current=(targetMemberships||[]).find((m:any)=>m.organization_id===orgId);
  if(current?.role==="owner")return respond({error:"An organisation owner's account cannot be changed through member management."},403);
  if(current?.role==="admin"&&chosenMembership.role!=="owner")return respond({error:"Only an organisation owner can change an administrator's account."},403);
  const {data:portalLinks,error:portalError}=await admin.from("elitext_client_portal_memberships").select("id").eq("user_id",target.id).limit(1);
  if(portalError)return respond({error:"Could not check the target account's portal access."},500);
  if(portalLinks?.length)return respond({error:"This email belongs to a client portal account. Use a dedicated staff email."},409);
  const {data:updated,error:updateError}=await admin.auth.admin.updateUserById(target.id,{password,email_confirm:true,user_metadata:{...(target.user_metadata||{}),full_name:fullName}});
  if(updateError||!updated.user)return respond({error:updateError?.message||"Could not update the Supabase account."},400);
  target=updated.user;
 }else{
  const {data:created,error:createError}=await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{full_name:fullName}});
  if(createError||!created.user)return respond({error:createError?.message||"Could not create the Supabase account."},400);
  target=created.user;
 }
 const {error:upsertError}=await admin.from("elitext_memberships").upsert({organization_id:orgId,user_id:target.id,role,active:true},{onConflict:"organization_id,user_id"});
 if(upsertError)return respond({error:"The Supabase account exists, but its organisation membership could not be saved. Contact the organisation owner before the user signs in."},500);
 return respond({provisioned:true,email,user_id:target.id,role});
});
