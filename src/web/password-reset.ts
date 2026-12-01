const env=(import.meta as any).env||{};
const SUPABASE_URL=String(env.VITE_SUPABASE_URL||"").replace(/\/$/,"");
const SUPABASE_KEY=String(env.VITE_SUPABASE_PUBLISHABLE_KEY||"");
const status=document.querySelector<HTMLDivElement>("#status")!;
const form=document.querySelector<HTMLFormElement>("#reset-form")!;
const button=document.querySelector<HTMLButtonElement>("#submit")!;
const password=document.querySelector<HTMLInputElement>("#password")!;
const confirm=document.querySelector<HTMLInputElement>("#confirm")!;
function show(message:string,kind:"error"|"success"|"info"="info"){
 status.textContent=message;status.className=kind;status.style.display="block";
}
function recoveryToken():string{
 const hash=new URLSearchParams(location.hash.replace(/^#/,""));
 const query=new URLSearchParams(location.search);
 const error=query.get("error_description")||hash.get("error_description");
 if(error)throw new Error(error.replace(/\+/g," "));
 const type=hash.get("type")||query.get("type");
 if(type&&type!=="recovery")throw new Error("This link is not a password recovery link.");
 const token=hash.get("access_token");
 if(token)return token;
 const tokenHash=query.get("token_hash");
 if(tokenHash)return tokenHash;
 throw new Error("The recovery link has no usable token. It may have expired or already been used. Request a new recovery email.");
}
let token:string,tokenIsHash=false;
try{
 if(!SUPABASE_URL||!SUPABASE_KEY)throw new Error("Supabase is not configured in this development environment. Check .env.local and restart the dev server.");
 const hash=new URLSearchParams(location.hash.replace(/^#/,""));
 const query=new URLSearchParams(location.search);
 token=recoveryToken();tokenIsHash=!hash.get("access_token")&&!!query.get("token_hash");
 if(tokenIsHash){
  show("Recovery link verified. Choose your new password.");
 }else{
  history.replaceState(null,"",location.pathname);
  show("Recovery link received. Choose your new password.");
 }
}catch(error){form.hidden=true;show((error as Error).message,"error");}
form.addEventListener("submit",async event=>{
 event.preventDefault();
 if(!token)return;
 if(password.value!==confirm.value){show("The passwords do not match.","error");return;}
 if(password.value.length<8){show("Use at least 8 characters.","error");return;}
 button.disabled=true;button.textContent="Updating…";
 try{
  let accessToken=token;
  if(tokenIsHash){
   const verify=await fetch(SUPABASE_URL+"/auth/v1/verify",{method:"POST",headers:{"apikey":SUPABASE_KEY,"Content-Type":"application/json"},body:JSON.stringify({token_hash:token,type:"recovery"})});
   const verified=await verify.json().catch(()=>({}));
   if(!verify.ok)throw new Error(verified.msg||verified.message||verified.error_description||"The recovery link is invalid or expired. Request a fresh email.");
   accessToken=verified.access_token;
  }
  if(!accessToken)throw new Error("Supabase did not provide a valid recovery session. Request a fresh email.");
  const response=await fetch(SUPABASE_URL+"/auth/v1/user",{method:"PUT",headers:{"apikey":SUPABASE_KEY,"Authorization":"Bearer "+accessToken,"Content-Type":"application/json"},body:JSON.stringify({password:password.value})});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.msg||result.message||result.error_description||"Supabase could not update the password.");
  form.hidden=true;history.replaceState(null,"",location.pathname);
  show("Password updated successfully. Your Supabase password now matches the password you entered. Close this page, return to Elitext, sign out, then sign in normally using your existing Elitext credentials.","success");
 }catch(error){show((error as Error).message,"error");button.disabled=false;button.textContent="Update Supabase password";}
});
