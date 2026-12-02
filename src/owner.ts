/* Owner identity and owner distributions (V3.9b). The owner uses one sign-in identity,
   linked to the employee and writer records. Distributions are equity withdrawals, never expenses. */
import {q,x,audit,me,allowed} from "./lib";
import * as HR from "./hr";
import * as OPS from "./ops";
import {balanceOf,toMinor,closedThrough,rateFor,post} from "./acct";
import {today} from "./calc";
const must=(p:string)=>{if(!allowed(p))throw new Error(`Permission denied (${p}).`)};
const validDate=(d:any)=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!isNaN(Date.parse(d));
export async function configureOwnerProfile(f:any){
 must("owner.manage");const u=me();if(!u?.admin)throw new Error("Only the super administrator can configure the owner identity.");
 const name=String(f.full_name||"").trim();if(!name)throw new Error("Enter the owner's full name.");
 if(!validDate(f.start_date))throw new Error("Enter the actual date the owner began working in the business.");
 const existing=(await q("SELECT * FROM owner_profiles WHERE user_id=?",[u.id]))[0];
 const writer=(await q("SELECT * FROM writers WHERE user_id=?",[u.id]))[0];
 const writerId=writer?writer.id:await OPS.saveWriter({user_id:u.id,full_name:name,email:f.email||"",phone:f.phone||"",classification:"Employee paid per page",status:"Active",notes:"Owner's operational writer profile"});
 if(writer)await OPS.saveWriter({...writer,user_id:u.id,full_name:name,email:f.email||writer.email||"",phone:f.phone||writer.phone||"",classification:"Employee paid per page",status:"Active"},writer.id);
 let employee=(await q("SELECT * FROM employees WHERE user_id=?",[u.id]))[0];
 if(!employee&&writer?.employee_id){const candidate=(await q("SELECT * FROM employees WHERE id=?",[writer.employee_id]))[0];if(candidate&&candidate.user_id&&candidate.user_id!==u.id)throw new Error("Your writer profile is already linked to another employee account. Resolve that identity conflict before linking the owner.");employee=candidate}
 if(employee){const other=(await q("SELECT id,full_name FROM writers WHERE employee_id=? AND id<>?",[employee.id,writerId]))[0];if(other)throw new Error("This employee is already linked to a different writer profile. Resolve that link before creating the owner identity.")}
 if(writer?.employee_id&&employee&&writer.employee_id!==employee.id){const linked=(await q("SELECT user_id FROM employees WHERE id=?",[writer.employee_id]))[0];if(linked&&linked.user_id!==u.id)throw new Error("Your writer profile is already linked to another employee. Resolve that identity conflict first.")}
 const empData={full_name:name,job_title:"Owner & Managing Director",department:"Executive",category:"Writer (employee)",emp_type:"Permanent",start_date:employee?.start_date||f.start_date,end_date:"",status:"Active",user_id:u.id,writer_id:writerId,email:f.email||employee?.email||"",phone:f.phone||employee?.phone||"",notes:"Business owner. Also operates as a writer; per-page earnings are processed through employee payroll.",resident:1};
 const employeeId=await HR.saveEmployee(empData,employee?.id);
 await x("INSERT INTO owner_profiles(user_id,employee_id,writer_id,created_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET employee_id=excluded.employee_id,writer_id=excluded.writer_id,updated_at=excluded.updated_at",[u.id,employeeId,writerId,new Date().toISOString(),new Date().toISOString()]);
 if(String(f.writer_rate||"").trim()!==""){if(!(+f.writer_rate>0))throw new Error("Writer rate must be greater than zero.");await OPS.setWriterRate(writerId,0,f.writer_rate)}
 if(String(f.basic||"").trim()!==""){if(!(+f.basic>0))throw new Error("Monthly basic salary must be greater than zero.");const has=(await q("SELECT 1 FROM employee_comp WHERE employee_id=? AND effective_from=?",[employeeId,f.salary_from||f.start_date])).length;if(!has)await HR.setComp(employeeId,{effective_from:f.salary_from||f.start_date,basic:f.basic,allowances:f.allowances||0,note:"Owner employee compensation"})}
 await audit(existing?"update":"create","owner profile",u.id,`Linked sign-in account ${u.username} to employee ${employeeId} and writer ${writerId}`);
 return {employeeId,writerId};
}
export async function recordDistribution(f:any){
 must("owner.manage");const u=me();if(!u?.admin)throw new Error("Only the super administrator can record an owner dividend.");
 const p=(await q("SELECT * FROM owner_profiles WHERE user_id=?",[u.id]))[0];if(!p)throw new Error("Set up the owner identity before recording a dividend.");
 if(!validDate(f.date)||f.date>today())throw new Error("Enter a valid payment date that is not in the future.");
 const closed=await closedThrough();if(closed&&f.date<=closed)throw new Error(`The accounting books are closed through ${closed}. Choose a later payment date.`);
 if(!(await rateFor(f.date)))throw new Error(`Add an exchange rate on or before ${f.date} before recording this dividend.`);
 const ccy=f.ccy==="USD"?"USD":f.ccy==="KES"?"KES":"";if(!ccy)throw new Error("Choose KES or USD.");
 const gross=toMinor(f.gross_amount),wht=toMinor(f.wht_amount||0),net=gross-wht;
 if(!(gross>0))throw new Error("Enter a gross dividend amount greater than zero.");
 if(wht<0||wht>gross)throw new Error("Withholding tax cannot be negative or greater than the gross dividend.");
 if(!(net>0))throw new Error("The net dividend payment must be greater than zero.");
 const account=(await q("SELECT code,name,ccy,is_cash,active FROM accounts WHERE code=?",[String(f.paid_from||"")]))[0];
 if(!account||!account.active||!account.is_cash)throw new Error("Choose an active cash or bank account.");
 if(account.ccy&&account.ccy!==ccy)throw new Error(`Account ${account.code} accepts ${account.ccy} only.`);
 const available=await balanceOf(account.code,ccy);if(available<net)throw new Error(`The ledger balance in ${account.name} is insufficient. Available: ${(available/100).toFixed(2)} ${ccy}.`);
 const ref=String(f.reference||"").trim();if(!ref)throw new Error("Enter the bank, M-Pesa or transfer reference.");
 const id=(await x("INSERT INTO owner_distributions(owner_user_id,date,gross_cents,wht_cents,net_cents,ccy,paid_from,reference,note,recorded_by) VALUES(?,?,?,?,?,?,?,?,?,?)",[u.id,f.date,gross,wht,net,ccy,account.code,ref,String(f.note||"").trim()||null,u.username])).lastInsertId;
 try{
  await post({date:f.date,memo:"Owner dividend · "+ref,ccy,source:"owner_distribution",source_id:String(id),lines:[
   {a:"3210",dr:gross,ccy,memo:"Dividends distributed"},
   {a:account.code,cr:net,ccy,memo:"Owner dividend paid from "+account.code},
   ...(wht>0?[{a:"2280",cr:wht,ccy,memo:"Dividend withholding tax payable"}]:[])
  ]});
 }catch(error){await x("DELETE FROM owner_distributions WHERE id=?",[id]);throw error}
 await audit("record","owner dividend",id,`Gross ${(gross/100).toFixed(2)} ${ccy}; withholding ${(wht/100).toFixed(2)}; net paid ${(net/100).toFixed(2)} from ${account.code} · ${ref}`);
 return id as number;
}
