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
export async function webSignIn(email:string,password:string):Promise<WebSession>{
 const data=await request("/auth/v1/token?grant_type=password",{method:"POST",body:JSON.stringify({email:email.trim(),password})});
 if(!data?.access_token||!data?.refresh_token||!data?.user?.id)throw new Error("The cloud sign-in response was incomplete.");
 const rows=await request("/rest/v1/elitext_memberships?select=organization_id,role,active&user_id=eq."+encodeURIComponent(data.user.id)+"&active=eq.true",{method:"GET"},data.access_token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error(rows?.length?"This account has more than one organisation. Organisation selection is not available yet.":"This account has no active Elitext organisation membership.");
 const membership=rows[0];
 if(!["owner","admin"].includes(membership.role))throw new Error("Web access is not enabled for staff accounts yet. The first web release is restricted to organisation owners and administrators.");
 return {accessToken:data.access_token,refreshToken:data.refresh_token,expiresAt:Number(data.expires_at||Math.floor(Date.now()/1000)+Number(data.expires_in||3600)),user:data.user,organizationId:membership.organization_id,role:membership.role};
}
export async function webRows(session:WebSession,table:"elitext_clients"|"elitext_services"|"elitext_leads"|"elitext_orders"){
 let token=session.accessToken;
 if(session.expiresAt<=Date.now()/1000+60){
  const refreshed=await request("/auth/v1/token?grant_type=refresh_token",{method:"POST",body:JSON.stringify({refresh_token:session.refreshToken})});
  session.accessToken=refreshed.access_token;session.refreshToken=refreshed.refresh_token;session.expiresAt=Number(refreshed.expires_at||Math.floor(Date.now()/1000)+Number(refreshed.expires_in||3600));token=session.accessToken;
 }
 const fields:Record<typeof table,string>={
  elitext_clients:"id,name,email,phone,whatsapp,country,city,client_type,status,updated_at",
  elitext_services:"id,name,description,category,unit,active,updated_at",
  elitext_leads:"id,lead_number,name,company,email,phone,source,stage,next_follow_up,updated_at",
  elitext_orders:"id,order_number,title,pages,deadline,priority,status,updated_at"
 };
 return request("/rest/v1/"+table+"?select="+encodeURIComponent(fields[table])+"&deleted_at=is.null&order=updated_at.desc&limit=200",{method:"GET"},token) as Promise<any[]>;
}
export async function webSignOut(session:WebSession){
 try{await request("/auth/v1/logout?scope=local",{method:"POST"},session.accessToken)}catch{/* Clear browser state even when offline. */}
}
