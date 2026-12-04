import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
const digest=async(value:string)=>{const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return [...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,"0")).join("");};
const clean=(value:unknown,max=500)=>String(value??"").trim().slice(0,max);
const emailPattern=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const phonePattern=/^\+[1-9]\d{7,14}$/;
const allowedTypes:Record<string,string>={"application/pdf":"pdf","image/jpeg":"jpg","image/png":"png","application/vnd.openxmlformats-officedocument.wordprocessingml.document":"docx"};
const fileSignatures:Record<string,number[]>={"application/pdf":[0x25,0x50,0x44,0x46,0x2d],"image/jpeg":[0xff,0xd8,0xff],"image/png":[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a],"application/vnd.openxmlformats-officedocument.wordprocessingml.document":[0x50,0x4b,0x03,0x04]};
const safeName=(name:string)=>clean(name,120).normalize("NFKC").replace(/[^a-zA-Z0-9._-]+/g,"_").replace(/^\.+/,"")||"document";

Deno.serve(async(request)=>{
 if(request.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(request.method!=="POST")return respond({error:"Method not allowed."},405);
 const url=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!service)return respond({error:"Onboarding service is unavailable."},500);
 let data:FormData;try{data=await request.formData()}catch{return respond({error:"A multipart form is required."},400)}
 const token=clean(data.get("token"),64);
 if(!/^[0-9a-f]{64}$/i.test(token))return respond({error:"This onboarding link is invalid."},404);
 let rawPayload:any;try{rawPayload=JSON.parse(String(data.get("payload")||"{}"))}catch{return respond({error:"The submitted form data is invalid."},400)}
 const payload={
  contact_name:clean(rawPayload.contact_name,120),company:clean(rawPayload.company,160),
  email:clean(rawPayload.email,254).toLowerCase(),phone:clean(rawPayload.phone,30),whatsapp:clean(rawPayload.whatsapp,30),
  country:clean(rawPayload.country,100),city:clean(rawPayload.city,100),project_type:clean(rawPayload.project_type,120),
  description:clean(rawPayload.description,5000),deadline:clean(rawPayload.deadline,10),
  preferred_contact:clean(rawPayload.preferred_contact,20),
 };
 if(!payload.contact_name)return respond({error:"Your name is required."},400);
 if(payload.email&&!emailPattern.test(payload.email))return respond({error:"Enter a valid email address."},400);
 if(payload.phone&&!phonePattern.test(payload.phone))return respond({error:"Phone must use international E.164 format, for example +254700000000."},400);
 if(payload.whatsapp&&!phonePattern.test(payload.whatsapp))return respond({error:"WhatsApp must use international E.164 format."},400);
 if(!payload.email&&!payload.phone&&!payload.whatsapp)return respond({error:"Provide at least one email or phone contact."},400);
 if(payload.deadline&&(!/^\d{4}-\d{2}-\d{2}$/.test(payload.deadline)||Number.isNaN(Date.parse(payload.deadline+"T00:00:00Z"))||new Date(payload.deadline+"T00:00:00Z").toISOString().slice(0,10)!==payload.deadline))return respond({error:"Deadline must be a valid date."},400);
 if(!["","email","phone","whatsapp"].includes(payload.preferred_contact))return respond({error:"Choose a valid preferred contact method."},400);
 if(payload.preferred_contact==="email"&&!payload.email)return respond({error:"Add an email address or choose another preferred contact method."},400);
 if(payload.preferred_contact==="phone"&&!payload.phone)return respond({error:"Add a phone number or choose another preferred contact method."},400);
 if(payload.preferred_contact==="whatsapp"&&!payload.whatsapp)return respond({error:"Add a WhatsApp number or choose another preferred contact method."},400);

 const files=data.getAll("documents");
 if(files.length>5)return respond({error:"You can attach a maximum of five documents."},400);
 let total=0;
 for(const item of files){
  if(!(item instanceof File))return respond({error:"Invalid document upload."},400);
  total+=item.size;
  if(item.size<1||item.size>10485760)return respond({error:"Each document must be between 1 byte and 10 MB."},400);
  if(!allowedTypes[item.type])return respond({error:"Only PDF, JPG, PNG and DOCX files are accepted."},400);
  const ext=(item.name.split(".").pop()||"").toLowerCase();
  if(ext!==allowedTypes[item.type])return respond({error:"The document extension does not match its file type."},400);
  const header=new Uint8Array(await item.slice(0,8).arrayBuffer());
  if(!fileSignatures[item.type]?.every((byte,index)=>header[index]===byte))return respond({error:"The document contents do not match the declared file type."},400);
 }
 if(total>26214400)return respond({error:"Combined document size cannot exceed 25 MB."},400);

 const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const tokenHash=await digest(token),now=new Date().toISOString();
 const {data:form,error:formError}=await admin.from("elitext_onboarding_forms")
  .select("id,organization_id,client_id,status,expires_at,processing_at").eq("token_hash",tokenHash).maybeSingle();
 if(formError)return respond({error:"Could not verify this onboarding link."},500);
 if(!form||new Date(form.expires_at).getTime()<=Date.now()||form.status==="used"||form.status==="revoked")return respond({error:"This onboarding link has expired or has already been used."},410);
 if(form.status==="processing"&&form.processing_at&&Date.now()-new Date(form.processing_at).getTime()>15*60*1000){
  // Compare-and-set the stale timestamp as well as the status. Without this guard,
  // two retries can race: one request can reset a newly claimed processing row and
  // allow both requests to create submissions.
  const staleBefore=new Date(Date.now()-15*60*1000).toISOString();
  await admin.from("elitext_onboarding_forms").update({status:"open",processing_at:null})
   .eq("id",form.id).eq("status","processing").lt("processing_at",staleBefore);
 }
 const {data:claimed,error:claimError}=await admin.from("elitext_onboarding_forms")
  .update({status:"processing",processing_at:now}).eq("id",form.id).eq("status","open").gt("expires_at",now).select("id").maybeSingle();
 if(claimError)return respond({error:"Could not reserve this onboarding form."},500);
 if(!claimed)return respond({error:"This form is already being submitted or has been used."},409);

 const {data:submission,error:submissionError}=await admin.from("elitext_onboarding_submissions").insert({
  organization_id:form.organization_id,form_id:form.id,client_id:form.client_id,payload,status:"pending",
 }).select("id").single();
 if(submissionError||!submission){
  await admin.from("elitext_onboarding_forms").update({status:"open",processing_at:null}).eq("id",form.id).eq("status","processing");
  return respond({error:"Could not save the onboarding submission."},500);
 }
 const paths:string[]=[],metadata:any[]=[];
 try{
  for(const item of files as File[]){
   const path=form.organization_id+"/"+form.client_id+"/"+submission.id+"/"+crypto.randomUUID()+"-"+safeName(item.name);
   const bytes=new Uint8Array(await item.arrayBuffer());
   const {error:uploadError}=await admin.storage.from("elitext-client-documents").upload(path,bytes,{contentType:item.type,upsert:false});
   if(uploadError)throw new Error("A document could not be uploaded: "+uploadError.message);
   paths.push(path);
   metadata.push({organization_id:form.organization_id,submission_id:submission.id,client_id:form.client_id,storage_path:path,original_name:safeName(item.name),content_type:item.type,size_bytes:item.size});
  }
  if(metadata.length){
   const {error:metadataError}=await admin.from("elitext_onboarding_documents").insert(metadata);
   if(metadataError)throw new Error("Document details could not be saved: "+metadataError.message);
  }
  const {error:finishError}=await admin.from("elitext_onboarding_forms").update({status:"used",used_at:new Date().toISOString(),processing_at:null}).eq("id",form.id).eq("status","processing");
  if(finishError)throw new Error("The submission was saved but the form could not be closed. Contact the organisation.");
 }catch(error){
  if(paths.length)await admin.storage.from("elitext-client-documents").remove(paths);
  await admin.from("elitext_onboarding_documents").delete().eq("submission_id",submission.id);
  await admin.from("elitext_onboarding_submissions").delete().eq("id",submission.id);
  await admin.from("elitext_onboarding_forms").update({status:"open",processing_at:null}).eq("id",form.id).eq("status","processing");
  return respond({error:clean((error as Error)?.message||error)},500);
 }
 return respond({submitted:true,submission_id:submission.id,documents:metadata.length});
});
