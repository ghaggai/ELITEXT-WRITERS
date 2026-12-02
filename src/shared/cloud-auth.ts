export type SupabaseClientConfig={url:string;publishableKey:string};
export type SharedAuthSession={accessToken:string;refreshToken:string;expiresAt:number;user:{id:string;email?:string}};
export type SharedMembership={organizationId:string;role:string;active:boolean};
export type SharedAuthenticatedIdentity={session:SharedAuthSession;membership:SharedMembership};

function endpoint(config:SupabaseClientConfig){
 const url=String(config.url||"").replace(/\/$/,"");
 const key=String(config.publishableKey||"");
 if(!url||!key)throw new Error("Supabase authentication is not configured.");
 return {url,key};
}
async function authRequest(path:string,config:SupabaseClientConfig,init:RequestInit={},accessToken?:string){
 const {url,key}=endpoint(config);
 const headers=new Headers(init.headers||{});
 headers.set("apikey",key);headers.set("Content-Type","application/json");
 if(accessToken)headers.set("Authorization","Bearer "+accessToken);
 const response=await fetch(url+path,{...init,headers});
 const body=response.status===204?null:await response.json().catch(()=>null);
 if(!response.ok)throw new Error(String(body?.msg||body?.message||body?.error_description||body?.error||"Supabase authentication failed ("+response.status+")."));
 return body;
}
function parseSession(data:any):SharedAuthSession{
 if(!data?.access_token||!data?.refresh_token||!data?.user?.id)throw new Error("Supabase returned an incomplete sign-in session.");
 return {
  accessToken:String(data.access_token),
  refreshToken:String(data.refresh_token),
  expiresAt:Number(data.expires_at||Math.floor(Date.now()/1000)+Number(data.expires_in||3600)),
  user:{id:String(data.user.id),email:data.user.email?String(data.user.email):undefined}
 };
}
/** The single authentication flow shared by desktop and browser clients. */
export async function authenticateSupabase(email:string,password:string,config:SupabaseClientConfig):Promise<SharedAuthenticatedIdentity>{
 const data=await authRequest("/auth/v1/token?grant_type=password",config,{method:"POST",body:JSON.stringify({email:email.trim().toLowerCase(),password})});
 const session=parseSession(data);
 const rows=await authRequest("/rest/v1/elitext_memberships?select=organization_id,role,active&user_id=eq."+encodeURIComponent(session.user.id)+"&active=eq.true",config,{method:"GET"},session.accessToken);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error(rows?.length?"This account belongs to multiple organisations. Select an organisation before continuing.":"This account has no active Elitext organisation membership.");
 const membership=rows[0];
 if(!membership?.organization_id||!membership?.role||membership.active!==true)throw new Error("Supabase returned an invalid organisation membership.");
 return {session,membership:{organizationId:String(membership.organization_id),role:String(membership.role),active:true}};
}
export async function refreshSupabaseSession(refreshToken:string,config:SupabaseClientConfig):Promise<SharedAuthSession>{
 if(!refreshToken)throw new Error("A Supabase refresh token is required.");
 const data=await authRequest("/auth/v1/token?grant_type=refresh_token",config,{method:"POST",body:JSON.stringify({refresh_token:refreshToken})});
 return parseSession(data);
}
export async function signOutSupabase(accessToken:string,config:SupabaseClientConfig):Promise<void>{
 if(!accessToken)return;
 await authRequest("/auth/v1/logout?scope=local",config,{method:"POST"},accessToken);
}
