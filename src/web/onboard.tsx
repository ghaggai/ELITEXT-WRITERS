import React,{useEffect,useState} from "react";
import{createRoot}from"react-dom/client";
import "./onboard.css";

const env=(import.meta as any).env||{};
const base=String(env.VITE_SUPABASE_URL||"").replace(/\/$/,"");
const key=String(env.VITE_SUPABASE_PUBLISHABLE_KEY||"");
async function loadForm(token:string){
 if(!base||!key)throw new Error("The onboarding service is not configured.");
 const response=await fetch(base+"/functions/v1/onboarding-form?token="+encodeURIComponent(token),{headers:{apikey:key}});
 const body=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(body.error||"This onboarding link is unavailable.");
 return body;
}
async function submitForm(data:FormData){
 const response=await fetch(base+"/functions/v1/submit-onboarding",{method:"POST",headers:{apikey:key},body:data});
 const body=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(body.error||"The form could not be submitted.");
 return body;
}
function Onboarding(){
 const token=new URLSearchParams(window.location.search).get("token")||"";
 const [form,setForm]=useState<any>(null),[loading,setLoading]=useState(true),[sending,setSending]=useState(false);
 const [error,setError]=useState(""),[success,setSuccess]=useState(false),[files,setFiles]=useState<File[]>([]);
 const [values,setValues]=useState<any>({contact_name:"",company:"",email:"",phone:"",whatsapp:"",country:"",city:"",project_type:"",description:"",deadline:"",preferred_contact:"email"});
 useEffect(()=>{if(!token){setError("This onboarding link is invalid.");setLoading(false);return}loadForm(token).then(setForm).catch(e=>setError(e.message)).finally(()=>setLoading(false))},[token]);
 const update=(key:string,value:string)=>setValues((old:any)=>({...old,[key]:value}));
 const submit=async(e:React.FormEvent)=>{
  e.preventDefault();setSending(true);setError("");
  try{
   if(files.length>5)throw new Error("You can attach a maximum of five files.");
   const data=new FormData();data.append("token",token);data.append("payload",JSON.stringify(values));
   files.forEach(file=>data.append("documents",file,file.name));
   await submitForm(data);setSuccess(true);
  }catch(e){setError((e as Error).message)}finally{setSending(false)}
 };
 return <main className="onboard-page"><header className="onboard-brand"><div className="onboard-logo">E</div><div><b>Elitext Writers</b><small>Client onboarding</small></div></header>
  <section className="onboard-card">
   {loading?<p className="onboard-muted">Verifying your secure link…</p>:success?<div className="onboard-success"><div className="success-mark">✓</div><h1>Details submitted</h1><p>Thank you. Your information and documents have been securely sent to the Elitext team for review. You can close this page.</p></div>:error&&!form?<div className="onboard-error"><h1>Link unavailable</h1><p>{error}</p><p className="onboard-muted">Ask the person who sent this link to issue a new one if it has expired or already been used.</p></div>:form?<><p className="onboard-eyebrow">SECURE CLIENT FORM</p><h1>Welcome, {form.client_name}</h1><p className="onboard-muted">Complete the details below so our team can prepare your project. This link is private and can only be submitted once.</p>
    <form onSubmit={submit}>
     <div className="onboard-grid">
      <label>Full name<input required maxLength={120} value={values.contact_name} onChange={e=>update("contact_name",e.target.value)}/></label>
      <label>Company / institution<input maxLength={160} value={values.company} onChange={e=>update("company",e.target.value)}/></label>
      <label>Email address<input type="email" value={values.email} onChange={e=>update("email",e.target.value)}/></label>
      <label>Phone number (international)<input placeholder="+254700000000" value={values.phone} onChange={e=>update("phone",e.target.value)}/></label>
      <label>WhatsApp number (international)<input placeholder="+254700000000" value={values.whatsapp} onChange={e=>update("whatsapp",e.target.value)}/></label>
      <label>Preferred contact<select value={values.preferred_contact} onChange={e=>update("preferred_contact",e.target.value)}><option value="email">Email</option><option value="phone">Phone</option><option value="whatsapp">WhatsApp</option></select></label>
      <label>Country<input maxLength={100} value={values.country} onChange={e=>update("country",e.target.value)}/></label>
      <label>City<input maxLength={100} value={values.city} onChange={e=>update("city",e.target.value)}/></label>
      <label>Project / service type<input maxLength={120} value={values.project_type} onChange={e=>update("project_type",e.target.value)}/></label>
      <label>Required deadline<input type="date" value={values.deadline} onChange={e=>update("deadline",e.target.value)}/></label>
      <label className="full">Project details<textarea rows={5} maxLength={5000} value={values.description} onChange={e=>update("description",e.target.value)} placeholder="Describe the work, requirements, references and any important instructions."/></label>
      <label className="full">Attach supporting documents<input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.docx" onChange={e=>setFiles(Array.from(e.target.files||[]))}/><small>Up to 5 files. PDF, JPG, PNG or DOCX. Maximum 10 MB each and 25 MB combined.</small></label>
     </div>
     {error&&<p className="onboard-error-text">{error}</p>}
     <button className="onboard-submit" disabled={sending}>{sending?"Submitting securely…":"Submit details"}</button>
    </form>
    <p className="onboard-privacy">Your documents are stored in private organisation storage. Only authorised Elitext staff can review them.</p>
   </>:null}
  </section>
  <footer>Elitext Writers Manager · Secure onboarding</footer>
 </main>;
}
createRoot(document.getElementById("root")!).render(<Onboarding/>);
