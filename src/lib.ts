import Database from "@tauri-apps/plugin-sql";
import type {jsPDF} from "jspdf";
import {save,open,ask,message} from "@tauri-apps/plugin-dialog";
import {writeFile,writeTextFile,readTextFile,readFile,mkdir,BaseDirectory} from "@tauri-apps/plugin-fs";
import SCHEMA from "./schema.sql?raw";
import elx from "./assets/elitext.png";
import dng from "./assets/donga.png";
import {today,fmtNo} from "./calc";
import {activity} from "./activity";
import {needPerm,hashPw,verifyPw,passwordProblem,auditHash,GENESIS} from "./security";
import {runMigrations,dumpAll,restoreAll} from "./migrate";
import type {Db} from "./migrate";
import wiseL from "./assets/pay/wise.png";
import remL from "./assets/pay/remitly.png";
import mpeL from "./assets/pay/mpesa.png";
import {buildInvoice,buildReceipt,buildTable,buildWriteOff,buildPayslip,buildWhtCertificate,buildEarningsStatement,buildP9,buildProposal,buildAgreement} from "./pdf";
import {buildXlsx} from "./xlsx";
import {labelled as labelledRows} from "./money";
import type {Sheet} from "./xlsx";
import type {Img,Imgs} from "./pdf";

let d:Database;
const fx=(s:string)=>{let i=0;return s.replace(/\?/g,()=>"$"+(++i))};
export const q=(s:string,a:any[]=[]):Promise<any[]>=>d.select(fx(s),a);

// SQLite permits only one active writer. Tauri's SQL plugin uses pooled
// connections, so overlapping domain writes can otherwise surface SQLITE_BUSY
// ("database is locked") to users. Serialize writes and retry transient locks.
let writeQueue:Promise<unknown>=Promise.resolve();
const isSqliteBusy=(error:unknown)=>/SQLITE_BUSY|database is locked|database table is locked|code:\s*5/i.test(String((error as any)?.message||error));
const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
async function executeWithBusyRetry(sql:string,args:any[]){
  for(let attempt=0;;attempt++){
    try{return await d.execute(fx(sql),args)}
    catch(error){
      if(!isSqliteBusy(error)||attempt>=5)throw error;
      await wait(Math.min(800,50*2**attempt));
    }
  }
}
export const xs=(s:string,a:any[]=[])=>{
  const job=writeQueue.then(()=>executeWithBusyRetry(s,a));
  writeQueue=job.then(()=>undefined,()=>undefined);
  return job;
};
let actor:any=null;let chain:Promise<any>=Promise.resolve();
export const setActor=(a:any)=>{actor=a};export const me=()=>actor;
export const allowed=(p:string)=>!!actor&&(actor.admin||actor.perms.has(p));
export const x=(s:string,a:any[]=[])=>{if(!actor)return Promise.reject(new Error("Not signed in."));const p=needPerm(s);if(p&&!p.includes("*")&&!p.some(allowed))return Promise.reject(new Error(`Permission denied (${p[0]}). Ask the administrator for access.`));return xs(s,a).then(r=>{activity.writes++;return r})};

/** Queue an explicit domain event for future authenticated cloud sync. Never enqueue arbitrary SQL. */
export async function queueSyncEvent(entityType:"client_interaction",entityId:string,payload:Record<string,unknown>){
 const eventId=crypto.randomUUID();
 await xs("INSERT INTO sync_outbox(event_id,entity_type,entity_id,payload_json) VALUES(?,?,?,?)",
  [eventId,entityType,String(entityId),JSON.stringify(payload)]);
 return eventId;
}
export const pendingSyncEvents=()=>q("SELECT event_id,entity_type,entity_id,payload_json,attempt_count,created_at FROM sync_outbox WHERE status='pending' AND (next_attempt_at IS NULL OR next_attempt_at<=CURRENT_TIMESTAMP) ORDER BY id LIMIT 100");
/** Save a client interaction. SQLite migration 3014's AFTER INSERT trigger creates its outbox event in the same database statement. */
export async function createClientInteraction(input:{clientId:number;kind:string;channel:string;subject:string;detail:string;nextFollowUp?:string}){
 if(!actor)throw new Error("Not signed in.");
 const saved=await x("INSERT INTO client_interactions(client_id,kind,channel,subject,detail,by_user) VALUES(?,?,?,?,?,?)",
  [input.clientId,input.kind,input.channel,input.subject,input.detail,actor.username]);
 const interactionId=saved.lastInsertId;
 if(input.nextFollowUp)await x("INSERT INTO client_followups(client_id,due_date,detail,created_by) VALUES(?,?,?,?)",
  [input.clientId,input.nextFollowUp,input.detail,actor.username]);
 await audit("create","client_interaction",interactionId,input.kind);
 return interactionId;
}

export async function markSyncEventSynced(eventId:string){
 await xs("UPDATE sync_outbox SET status='synced',synced_at=?,last_error=NULL,next_attempt_at=NULL WHERE event_id=? AND status='pending'",[new Date().toISOString(),eventId]);
}
export async function recordSyncEventFailure(eventId:string,error:string){
 await xs("UPDATE sync_outbox SET attempt_count=attempt_count+1,last_error=?,next_attempt_at=datetime('now','+' || min(3600,30 * (1 << min(attempt_count,7))) || ' seconds') WHERE event_id=? AND status='pending'",[String(error).slice(0,1000),eventId]);
}

export const note=(m:any)=>{activity.errors++;return message(String(m?.message||m),{title:"Elitext Writers Manager"})};
export const confirmBox=(m:string)=>ask(m,{title:"Please confirm",kind:"warning"});
export const audit=(action:string,entity:string,id:any,detail="",before:any=null,after:any=null)=>{
 const job=chain.then(async()=>{const last=(await q("SELECT hash FROM audit_logs WHERE hash IS NOT NULL ORDER BY id DESC LIMIT 1"))[0];const prev=last?.hash||GENESIS;
  const r={at:new Date().toISOString(),username:actor?.username||"system",action,entity,entity_id:String(id),detail,before_val:before==null?"":JSON.stringify(before),after_val:after==null?"":JSON.stringify(after)};
  await xs("INSERT INTO audit_logs(at,user_id,username,action,entity,entity_id,detail,before_val,after_val,prev_hash,hash) VALUES(?,?,?,?,?,?,?,?,?,?,?)",[r.at,actor?.id||null,r.username,r.action,r.entity,r.entity_id,r.detail,r.before_val,r.after_val,prev,await auditHash(prev,r)])});
 chain=job.catch(()=>{});return job};
export const sha=async(s:string)=>[...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("elx:"+s)))].map(b=>b.toString(16).padStart(2,"0")).join("");

const DEF:any={business_name:"Elitext Writers",parent_company:"Donga Marketing LTD",website:"dongamarketing.co.ke",email:"",address:"",footer:"Thank you for your business.",
 // Contact and payout details must be configured locally by the organisation owner.
 // Never ship personal bank, routing, beneficiary or contact data in public source code.
 bank_holder:"",bank_name:"",bank_account:"",bank_routing:"",bank_swift:"",bank_address:"",bank_currency:"USD",
 remitly_name:"",remitly_phone:"",remitly_country:"",prefix:"ELX",terms_days:"14",tax_rate:"30",show_bank:"1",theme:"light",passcode_hash:""};
const SEED=[["Academic Writing","Original academic papers","Writing"],["Essay Writing","Essays on any topic","Writing"],["Research Writing","Research-based papers","Writing"],["Editing","Substantive editing","Editing"],["Proofreading","Grammar and spelling review","Editing"],["Dissertation/Thesis Services","Dissertation and thesis support","Academic"],["Formatting and Referencing","Formatting, citations and references","Editing"],["Other Services","Other writing-related services","Other"]];
export async function init(){
 d=await Database.load("sqlite:elitext.db");
 for(const s of SCHEMA.split(";").map(s=>s.trim()).filter(Boolean))await d.execute(s,[]);
 for(const k of Object.keys(DEF))await xs("INSERT OR IGNORE INTO business_settings(key,value) VALUES(?,?)",[k,DEF[k]]);
 if(!(await q("SELECT 1 FROM business_settings WHERE key='pay_show'")).length){const old=(await q("SELECT value FROM business_settings WHERE key='show_bank'"))[0];await xs("INSERT INTO business_settings(key,value) VALUES('pay_show',?)",[old?.value==="0"?"none":"both"])}
 await migrate();
 if(!(await q("SELECT 1 FROM services LIMIT 1")).length)for(const s of SEED)await xs("INSERT INTO services(name,description,category,unit,rate) VALUES(?,?,?,'page',0)",s);
}
export async function settings(){const o:any={};for(const r of await q("SELECT key,value FROM business_settings"))o[r.key]=r.value;return o}
export async function setSetting(k:string,v:string){await x("INSERT INTO business_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[k,v])}
export async function nextNo(kind:string,prefix:string){
 const y=new Date().getFullYear(),k=kind+"-"+y;
 await x("INSERT INTO invoice_sequences(key,last) VALUES(?,1) ON CONFLICT(key) DO UPDATE SET last=last+1",[k]);
 return fmtNo(prefix,y,(await q("SELECT last FROM invoice_sequences WHERE key=?",[k]))[0].last);
}
const dbAdapter=():Db=>({q:(s,a)=>q(s,a),run:(s,a)=>xs(s,a),exec:s=>d.execute(s,[])});
async function migrate(){await runMigrations(dbAdapter(),async(name,json)=>{
 try{await mkdir("backups",{baseDir:BaseDirectory.AppConfig,recursive:true});await writeTextFile("backups/"+name,json,{baseDir:BaseDirectory.AppConfig});return "backups/"+name}
 catch{await note("Elitext will now upgrade your database. First, please choose where to save a safety backup of your current data.");const p=await saveText(name,json,"json");if(!p)throw new Error("Upgrade cancelled: no safety backup was saved. Your data is untouched.");return p}})}
/* ---------- accounts ---------- */
export const needsSetup=async()=>!(await q("SELECT 1 FROM users LIMIT 1")).length;
const mkActor=async(u:any)=>({id:u.id,username:u.username,email:u.email||"",name:u.full_name,role:u.role,admin:!!u.is_admin,must:!!u.must_change,perms:new Set<string>(u.is_admin?["*"]:(await q("SELECT perm FROM role_permissions WHERE role_id=?",[u.role_id])).map(r=>r.perm))});
export async function createFirstAdmin(name:string,un:string,pw:string,email:string=""){
 if(!(await needsSetup()))throw new Error("Setup already completed.");if(!name.trim()||!/^[a-z0-9._-]{3,30}$/i.test(un))throw new Error("Enter your name and a username (3-30 letters, numbers, . _ -).");
 const pp=passwordProblem(pw);if(pp)throw new Error(pp);if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error("Enter a valid email address.");const h=await hashPw(pw),r=(await q("SELECT id FROM roles WHERE is_admin=1"))[0];
 await xs("INSERT INTO users(username,full_name,email,role_id,pw_hash,pw_salt,pw_iter) VALUES(?,?,?,?,?,?,?)",[un.trim(),name.trim(),email.trim().toLowerCase()||null,r.id,h.hash,h.salt,h.iter]);return login(un,pw)}
export async function login(un:string,pw:string){
 const u=(await q("SELECT u.*,r.name role,r.is_admin FROM users u JOIN roles r ON r.id=u.role_id WHERE lower(u.username)=lower(?)",[(un||"").trim()]))[0];
 const rec=(ok:number,why:string,id?:number)=>xs("INSERT INTO login_history(username,user_id,ok,detail) VALUES(?,?,?,?)",[un,id||null,ok,why]);
 const bad=async(why:string,id?:number)=>{await rec(0,why,id);throw new Error("Incorrect username or password.")};
 if(!u)return bad("unknown user");if(!u.active)return bad("deactivated account",u.id);
 if(u.locked_until&&u.locked_until>new Date().toISOString())throw new Error("This account is temporarily locked after too many failed attempts. Try again in a few minutes.");
 if(!(await verifyPw(pw,u.pw_salt,u.pw_iter,u.pw_hash))){const n=u.failed+1;await xs("UPDATE users SET failed=?,locked_until=? WHERE id=?",[n>=5?0:n,n>=5?new Date(Date.now()+600000).toISOString():null,u.id]);return bad("wrong password",u.id)}
 await xs("UPDATE users SET failed=0,locked_until=NULL,last_login=CURRENT_TIMESTAMP WHERE id=?",[u.id]);await rec(1,"signed in",u.id);
 actor=await mkActor(u);await audit("login","user",u.id);return actor}
export async function logout(){if(actor)await audit("logout","user",actor.id);actor=null}
export async function validatePasswordChange(old:string,nw:string){
 if(!actor)throw new Error("Not signed in.");const u=(await q("SELECT * FROM users WHERE id=?",[actor.id]))[0];
 if(!(await verifyPw(old,u.pw_salt,u.pw_iter,u.pw_hash)))throw new Error("Current password is incorrect.");const pp=passwordProblem(nw);if(pp)throw new Error(pp);if(old===nw)throw new Error("Choose a new password different from the current one.");
}
export async function changePassword(old:string,nw:string){
 await validatePasswordChange(old,nw);const u=(await q("SELECT * FROM users WHERE id=?",[actor.id]))[0];
 const h=await hashPw(nw);await xs("UPDATE users SET pw_hash=?,pw_salt=?,pw_iter=?,must_change=0 WHERE id=?",[h.hash,h.salt,h.iter,u.id]);actor.must=false;await audit("change password","user",u.id)}
export async function resetPassword(id:number,pw:string){const pp=passwordProblem(pw);if(pp)throw new Error(pp);const h=await hashPw(pw);await x("UPDATE users SET pw_hash=?,pw_salt=?,pw_iter=?,must_change=1,failed=0,locked_until=NULL WHERE id=?",[h.hash,h.salt,h.iter,id]);await audit("reset password","user",id)}
export async function saveUser(f:any,id?:number){
 const name=(f.full_name||"").trim(),un=(f.username||"").trim(),email=(f.email||"").trim().toLowerCase()||null;if(!name)throw new Error("Full name is required.");if(!f.role_id)throw new Error("Choose a role.");if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error("Enter a valid email address.");if(email&&(await q("SELECT 1 FROM users WHERE lower(email)=lower(?) AND id<>?",[email,id||0])).length)throw new Error("That email is already linked to another local user.");
 if(id){const old=(await q("SELECT u.*,r.is_admin FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=?",[id]))[0],nr=(await q("SELECT is_admin FROM roles WHERE id=?",[+f.role_id]))[0];
  if(old.is_admin&&(!nr.is_admin||!+f.active)&&!(await q("SELECT 1 FROM users u JOIN roles r ON r.id=u.role_id WHERE r.is_admin=1 AND u.active=1 AND u.id<>?",[id])).length)throw new Error("At least one active administrator is required.");
  if(id===actor?.id&&!+f.active)throw new Error("You cannot deactivate your own account.");
  await x("UPDATE users SET full_name=?,email=?,role_id=?,active=? WHERE id=?",[name,email,+f.role_id,+f.active,id]);await audit("update","user",id,old.username,{role_id:old.role_id,active:old.active,email:old.email||null},{role_id:+f.role_id,active:+f.active,email});return id}
 if(!/^[a-z0-9._-]{3,30}$/i.test(un))throw new Error("Username: 3-30 letters, numbers, . _ -");const pp=passwordProblem(f.password);if(pp)throw new Error(pp);
 if((await q("SELECT 1 FROM users WHERE lower(username)=lower(?)",[un])).length)throw new Error("That username is already taken.");
 const h=await hashPw(f.password),r=await x("INSERT INTO users(username,full_name,email,role_id,pw_hash,pw_salt,pw_iter,must_change) VALUES(?,?,?,?,?,?,?,1)",[un,name,email,+f.role_id,h.hash,h.salt,h.iter]);await audit("create","user",r.lastInsertId,un);return r.lastInsertId}
export async function saveRolePerms(roleId:number,perms:string[]){const role=(await q("SELECT * FROM roles WHERE id=?",[roleId]))[0];if(!role||role.is_admin)throw new Error("The Admin role always has full access.");
 const before=(await q("SELECT perm FROM role_permissions WHERE role_id=?",[roleId])).map(r=>r.perm);await x("DELETE FROM role_permissions WHERE role_id=?",[roleId]);for(const p of perms)await x("INSERT INTO role_permissions(role_id,perm) VALUES(?,?)",[roleId,p]);await audit("update permissions","role",roleId,role.name,before,perms)}
export async function addRole(name:string){if(!name.trim())throw new Error("Enter a role name.");const r=await x("INSERT INTO roles(name,description,is_admin,is_system) VALUES(?,?,0,0)",[name.trim(),"Custom role"]);await audit("create","role",r.lastInsertId,name);return r.lastInsertId}
export async function releaseNo(kind:string,no:string){const y=new Date().getFullYear(),n=parseInt(no.split("-").pop()||"0",10);await x("UPDATE invoice_sequences SET last=last-1 WHERE key=? AND last=?",[kind+"-"+y,n])}
export async function savePdf(doc:jsPDF,name:string){const p=await save({defaultPath:name,filters:[{name:"PDF",extensions:["pdf"]}]});if(!p)return null;await writeFile(p,new Uint8Array(doc.output("arraybuffer")));return p}
export async function saveText(name:string,text:string,ext="csv"){const p=await save({defaultPath:name,filters:[{name:ext.toUpperCase(),extensions:[ext]}]});if(!p)return null;await writeTextFile(p,text);return p}
export async function backup(){if(!allowed("backup.manage"))throw new Error("Permission denied (backup.manage).");return saveText(`elitext-backup-${today()}.json`,JSON.stringify(await dumpAll(dbAdapter())),"json")}
export async function restore(){
 if(!allowed("backup.manage"))throw new Error("Permission denied (backup.manage).");
 const p=await open({filters:[{name:"Elitext backup",extensions:["json"]}]});if(!p)return false;
 await restoreAll(dbAdapter(),JSON.parse(await readTextFile(p as string)));return true}
export async function pickFiles(){const p=await open({multiple:true});if(!p)return [] as {name:string;size:number;data:string}[];const out=[];
 for(const path of (Array.isArray(p)?p:[p]) as string[]){const bytes=await readFile(path);if(bytes.length>20*1024*1024)throw new Error(`${String(path).split(/[\\/]/).pop()} is larger than 20 MB.`);let b="";for(let i=0;i<bytes.length;i+=0x8000)b+=String.fromCharCode(...bytes.subarray(i,i+0x8000));out.push({name:String(path).split(/[\\/]/).pop()||"file",size:bytes.length,data:btoa(b)})}return out}
export async function saveBase64(name:string,b64:string){const p=await save({defaultPath:name});if(!p)return null;const bin=atob(b64),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);await writeFile(p,u);return p}
export const csv=(rows:any[])=>{if(!rows.length)return "";const k=Object.keys(rows[0]);const e=(v:any)=>`"${String(v??"").replace(/"/g,'""')}"`;return [k.map(e).join(","),...rows.map(r=>k.map(c=>e(r[c])).join(","))].join("\n")};
const cache=new Map<string,Img>();
async function loadImg(url:string,maxW:number):Promise<Img>{const k=url+maxW;const hit=cache.get(k);if(hit)return hit;
 const im=new Image();im.src=url;await im.decode();const sc=Math.min(1,maxW/im.naturalWidth);
 const c=document.createElement("canvas");c.width=Math.round(im.naturalWidth*sc);c.height=Math.round(im.naturalHeight*sc);
 const g=c.getContext("2d")!;g.imageSmoothingQuality="high";g.drawImage(im,0,0,c.width,c.height);
 const r={d:c.toDataURL("image/png"),w:c.width,h:c.height};cache.set(k,r);return r}
export const loadImgs=async():Promise<Imgs>=>({elx:await loadImg(elx,420),dng:await loadImg(dng,560),wise:await loadImg(wiseL,420),remitly:await loadImg(remL,420),mpesa:await loadImg(mpeL,420)});
export const invoicePdf=async(S:any,inv:any,items:any[],snap:any)=>buildInvoice(S,inv,items,snap,await loadImgs());
export const proposalPdf=async(S:any,p:any,items:any[],snap:any)=>buildProposal(S,p,items,snap,await loadImgs());
export const agreementPdf=async(S:any,p:any,items:any[],snap:any)=>buildAgreement(S,p,items,snap,await loadImgs());
export const receiptPdf=async(S:any,r:any,snap:any)=>buildReceipt(S,r,snap,await loadImgs());
export const writeOffPdf=async(S:any,w:any,snap:any)=>buildWriteOff(S,w,snap,await loadImgs());
export const payslipPdf=async(S:any,s:any,e:any)=>buildPayslip(S,s,e,await loadImgs());
export const tablePdf=(title:string,rows:any[],ccy?:string)=>buildTable(title,ccy?labelledRows(rows,ccy):rows,ccy||"");
export const p9Pdf=async(S:any,d:any)=>buildP9(S,d,await loadImgs());
export const whtCertPdf=async(S:any,c:any,d:any)=>buildWhtCertificate(S,c,d,await loadImgs());
export const statementPdf=async(S:any,d:any)=>buildEarningsStatement(S,d,await loadImgs());
/** Real Excel workbook (.xlsx), one sheet per table. */
export async function saveXlsx(name:string,sheets:Sheet[]){const p=await save({defaultPath:name,filters:[{name:"Excel workbook",extensions:["xlsx"]}]});if(!p)return null;await writeFile(p,buildXlsx(sheets));return p}
