import React,{useEffect,useState} from "react";
import {webAdminCreate,webAdminRows,webAdminUpdate,webMyPermissions,webRows,type WebSession} from "./cloud";

type Area="finance"|"people";
const financeTabs=[["invoices","Invoices"],["expenses","Expenses"],["suppliers","Suppliers"]] as const;
const peopleTabs=[["employees","Employees"],["leave","Leave requests"]] as const;
const currency=(cents:number,code:string)=>new Intl.NumberFormat("en",{style:"currency",currency:code,maximumFractionDigits:2}).format((Number(cents)||0)/100);
const dateToday=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`};
export default function AdminWorkspace({session,area}:{session:WebSession;area:Area}){
 const [tab,setTab]=useState<string>(area==="finance"?"invoices":"employees");
 const [permissions,setPermissions]=useState<string[]>([]);
 const [clients,setClients]=useState<any[]>([]),[suppliers,setSuppliers]=useState<any[]>([]),[employees,setEmployees]=useState<any[]>([]);
 const [invoices,setInvoices]=useState<any[]>([]),[payments,setPayments]=useState<any[]>([]),[expenses,setExpenses]=useState<any[]>([]),[leave,setLeave]=useState<any[]>([]);
 const [form,setForm]=useState<any>({}),[editing,setEditing]=useState<any>(null),[showForm,setShowForm]=useState(false);
 const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[busy,setBusy]=useState(""),[error,setError]=useState(""),[notice,setNotice]=useState(""),[query,setQuery]=useState("");
 const isAdmin=["owner","admin"].includes(session.role);
 const viewPermission=area==="finance"?"finance.view":"hr.view";
 const managePermission=area==="finance"?"finance.manage":"hr.manage";
 const canView=isAdmin||permissions.includes(viewPermission)||permissions.includes(managePermission);
 const canManage=isAdmin||permissions.includes(managePermission);
 const set=(key:string,value:any)=>setForm((old:any)=>({...old,[key]:value}));
 const load=async()=>{
  setLoading(true);setError("");
  try{
   const grants=isAdmin?["finance.view","finance.manage","hr.view","hr.manage"]:await webMyPermissions(session);
   setPermissions(grants);
   if(area==="finance"){
    const [iv,pay,ex,sup,cl]=await Promise.all([
     webAdminRows(session,"elitext_finance_invoices"),webAdminRows(session,"elitext_finance_payments"),
     webAdminRows(session,"elitext_finance_expenses"),webAdminRows(session,"elitext_finance_suppliers"),
     webRows(session,"elitext_clients")
    ]);
    setInvoices(iv);setPayments(pay);setExpenses(ex);setSuppliers(sup);setClients(cl);
   }else{
    const [emp,lv]=await Promise.all([webAdminRows(session,"elitext_hr_employees"),webAdminRows(session,"elitext_hr_leave_requests")]);
    setEmployees(emp);setLeave(lv);
   }
  }catch(e){setError((e as Error).message)}finally{setLoading(false)}
 };
 useEffect(()=>{void load()},[session,area]);
 const openNew=()=>{
  setEditing(null);
  setForm(tab==="invoices"?{invoice_number:"",client_id:"",issue_date:dateToday(),due_date:dateToday(),currency:"USD",description:"",quantity:"1",unit_price:"0",tax:"0",notes:""}:
   tab==="payments"?{invoice_id:"",amount:"",currency:"USD",paid_at:dateToday(),method:"Wise",reference:"",notes:""}:
   tab==="expenses"?{supplier_id:"",description:"",category:"General",amount:"",currency:"KES",expense_date:dateToday(),reference:"",notes:""}:
   tab==="suppliers"?{name:"",email:"",phone:"",address:"",notes:"",active:true}:
   tab==="employees"?{employee_number:"",full_name:"",work_email:"",phone:"",job_title:"",department:"",start_date:dateToday(),employment_type:"Permanent",status:"Active",end_date:"",notes:""}:
   {employee_id:"",leave_type:"Annual",from_date:dateToday(),to_date:dateToday(),reason:""});
  setShowForm(true);setError("");setNotice("");
 };
 const submit=async(e:React.FormEvent)=>{
  e.preventDefault();setSaving(true);setError("");setNotice("");
  try{
   if(tab==="invoices"){
    const qty=Number(form.quantity),unit=Math.round(Number(form.unit_price)*100),tax=Math.round(Number(form.tax)*100);
    if(!form.invoice_number.trim()||!form.client_id||!form.description.trim()||!Number.isFinite(qty)||qty<=0||!Number.isSafeInteger(unit)||unit<0||!Number.isSafeInteger(tax)||tax<0)throw new Error("Complete the invoice details with valid positive quantity and non-negative amounts.");
    const subtotal=Math.round(qty*unit);
    if(!Number.isSafeInteger(subtotal)||!Number.isSafeInteger(subtotal+tax))throw new Error("Invoice totals exceed the supported amount range.");
    await webAdminCreate(session,"elitext_finance_invoices",{invoice_number:form.invoice_number.trim(),client_id:form.client_id,issue_date:form.issue_date,due_date:form.due_date,currency:form.currency,description:form.description.trim(),quantity:qty,unit_price_cents:unit,subtotal_cents:subtotal,tax_cents:tax,total_cents:subtotal+tax,status:"Draft",notes:form.notes.trim()||null});
   }else if(tab==="payments"){
    const amount=Math.round(Number(form.amount)*100);
    const invoice=invoices.find(x=>x.id===form.invoice_id);
    if(!invoice||!Number.isSafeInteger(amount)||amount<=0||invoice.currency!==form.currency)throw new Error("Select an invoice and enter a valid payment in the invoice currency.");
    const paid=payments.filter(x=>x.invoice_id===invoice.id).reduce((n,x)=>n+Number(x.amount_cents),0);
    if(paid+amount>Number(invoice.total_cents))throw new Error("Payment exceeds the outstanding invoice balance.");
    await webAdminCreate(session,"elitext_finance_payments",{invoice_id:form.invoice_id,amount_cents:amount,currency:form.currency,paid_at:form.paid_at,method:form.method,reference:form.reference.trim(),notes:form.notes.trim()||null});
   }else if(tab==="expenses"){
    const amount=Math.round(Number(form.amount)*100);
    if(!form.description.trim()||!form.category.trim()||!Number.isSafeInteger(amount)||amount<=0)throw new Error("Enter an expense description, category and positive amount.");
    await webAdminCreate(session,"elitext_finance_expenses",{supplier_id:form.supplier_id||null,description:form.description.trim(),category:form.category.trim(),amount_cents:amount,currency:form.currency,expense_date:form.expense_date,reference:form.reference.trim()||null,notes:form.notes.trim()||null,status:"Recorded"});
   }else if(tab==="suppliers"){
    if(!form.name.trim())throw new Error("Supplier name is required.");
    await webAdminCreate(session,"elitext_finance_suppliers",{...form,name:form.name.trim(),email:form.email.trim()||null,phone:form.phone.trim()||null,address:form.address.trim()||null,notes:form.notes.trim()||null});
   }else if(tab==="employees"){
    if(!form.employee_number.trim()||!form.full_name.trim()||!form.start_date)throw new Error("Employee number, full name and start date are required.");
    const employeePayload={...form,employee_number:form.employee_number.trim(),full_name:form.full_name.trim(),work_email:form.work_email.trim()||null,phone:form.phone.trim()||null,job_title:form.job_title.trim()||null,department:form.department.trim()||null,end_date:form.end_date||null,notes:form.notes.trim()||null};
    if(editing)await webAdminUpdate(session,"elitext_hr_employees",editing.id,employeePayload,Number(editing.version));else await webAdminCreate(session,"elitext_hr_employees",employeePayload);
   }else{
    if(!form.employee_id||!form.from_date||!form.to_date||form.to_date<form.from_date||!form.reason.trim())throw new Error("Select an employee, valid date range and reason.");
    await webAdminCreate(session,"elitext_hr_leave_requests",{...form,reason:form.reason.trim()});
   }
   setShowForm(false);setEditing(null);setNotice("Record saved.");await load();
  }catch(e){setError((e as Error).message)}finally{setSaving(false)}
 };
 const editEmployee=(row:any)=>{setEditing(row);setForm({employee_number:row.employee_number||"",full_name:row.full_name||"",work_email:row.work_email||"",phone:row.phone||"",job_title:row.job_title||"",department:row.department||"",start_date:row.start_date||dateToday(),employment_type:row.employment_type||"Permanent",status:row.status||"Active",end_date:row.end_date||"",notes:row.notes||""});setShowForm(true);setError("");setNotice("");};
 const issueInvoice=async(row:any)=>{setBusy(row.id);setError("");setNotice("");try{await webAdminUpdate(session,"elitext_finance_invoices",row.id,{status:"Issued"},Number(row.version));setNotice("Invoice issued.");await load()}catch(e){setError((e as Error).message)}finally{setBusy("")}};
 const decideExpense=async(row:any,status:"Approved"|"Rejected")=>{setBusy(row.id);setError("");try{await webAdminUpdate(session,"elitext_finance_expenses",row.id,{status,reviewed_by:session.user.id,reviewed_at:new Date().toISOString()},Number(row.version));setNotice("Expense "+status.toLowerCase()+".");await load()}catch(e){setError((e as Error).message)}finally{setBusy("")}};
 const decideLeave=async(row:any,status:"Approved"|"Rejected")=>{setBusy(row.id);setError("");try{await webAdminUpdate(session,"elitext_hr_leave_requests",row.id,{status,decided_by:session.user.id,decided_at:new Date().toISOString()},Number(row.version));setNotice("Leave request "+status.toLowerCase()+".");await load()}catch(e){setError((e as Error).message)}finally{setBusy("")}};
 const currentRows=tab==="invoices"?invoices:tab==="payments"?payments:tab==="expenses"?expenses:tab==="suppliers"?suppliers:tab==="employees"?employees:leave;
 const filtered=currentRows.filter(row=>Object.values(row).some(v=>String(v??"").toLowerCase().includes(query.trim().toLowerCase())));
 const paidFor=(id:string)=>payments.filter(p=>p.invoice_id===id).reduce((n,p)=>n+Number(p.amount_cents),0);
 const clientName=(id:string)=>clients.find(c=>c.id===id)?.name||"Client";
 const employeeName=(id:string)=>employees.find(e=>e.id===id)?.full_name||"Employee";
 const financeSummary=area==="finance"?["USD","KES","GBP","EUR"].map(code=>({code,invoiced:invoices.filter(i=>i.currency===code&&i.status!=="Void").reduce((n,i)=>n+Number(i.total_cents),0),received:payments.filter(p=>p.currency===code).reduce((n,p)=>n+Number(p.amount_cents),0),expenses:expenses.filter(e=>e.currency===code).reduce((n,e)=>n+Number(e.amount_cents),0)})).filter(x=>x.invoiced||x.received||x.expenses):[];
 if(!canView&&!loading)return <section className="workspace-card"><h2>Access restricted</h2><p>You do not have permission to view this {area==="finance"?"financial":"HR"} workspace. Ask an owner or administrator to grant the appropriate access.</p></section>;
 const tabs=area==="finance"?financeTabs:peopleTabs;
 return <div className="workspace-stack">
  <section className="workspace-card"><div className="workspace-heading"><div><h2>{area==="finance"?"Finance workspace":"People operations"}</h2><p>{area==="finance"?"Invoices, receipts, suppliers and operating expenses. Amounts are stored in integer currency cents.":"Employee directory and leave approvals. Payroll, bank details and tax identifiers remain outside this browser module."}</p></div><div className="campaign-actions"><button className="secondary-action" onClick={()=>void load()} disabled={loading}>{loading?"Loading…":"Refresh"}</button></div></div>
   <div className="admin-tabs">{tabs.map(([id,label])=><button key={id} className={tab===id?"selected":""} onClick={()=>{setTab(id);setShowForm(false);setQuery("")}}>{label}</button>)}{area==="finance"&&<button className={tab==="payments"?"selected":""} onClick={()=>{setTab("payments");setShowForm(false);setQuery("")}}>Payments</button>}</div>
   <div className="workspace-heading"><div><h3>{tab==="invoices"?"Invoices":tab==="payments"?"Payments":tab==="expenses"?"Expenses":tab==="suppliers"?"Suppliers":tab==="employees"?"Employees":"Leave requests"}</h3><p>{filtered.length} shown · {currentRows.length} record(s)</p></div><div className="campaign-actions"><input className="workspace-search" type="search" placeholder="Search records…" value={query} onChange={e=>setQuery(e.target.value)}/>{canManage&&<button className="primary-action" onClick={openNew}>+ New {tab==="invoices"?"invoice":tab==="payments"?"payment":tab==="expenses"?"expense":tab==="suppliers"?"supplier":tab==="employees"?"employee":"leave request"}</button>}</div></div>
<div className="admin-summary">{area==="finance"?financeSummary.length?financeSummary.map(x=><div key={x.code}><small>{x.code} · invoiced</small><b>{currency(x.invoiced,x.code)}</b><span>Received {currency(x.received,x.code)} · Expenses {currency(x.expenses,x.code)}</span></div>):<div><small>Finance overview</small><b>No transactions yet</b><span>Create an invoice or record an expense to start tracking.</span></div>:<><div><small>Active employees</small><b>{employees.filter(e=>e.status==="Active").length}</b></div><div><small>Pending leave requests</small><b>{leave.filter(x=>x.status==="Pending").length}</b></div><div><small>Employees on leave</small><b>{employees.filter(e=>e.status==="On leave").length}</b></div></>}</div>
   {loading?<p className="empty">Loading records…</p>:!filtered.length?<p className="empty">{query?"No matching records.":"No records yet."}</p>:<div className="table-wrap"><table><thead><tr>{tab==="invoices"?<><th>Invoice</th><th>Client</th><th>Issued</th><th>Due</th><th>Total</th><th>Received</th><th>Balance</th><th>Status</th><th/></>:tab==="payments"?<><th>Payment date</th><th>Invoice</th><th>Amount</th><th>Method</th><th>Reference</th></>:tab==="expenses"?<><th>Date</th><th>Description</th><th>Category</th><th>Amount</th><th>Status</th><th/></>:tab==="suppliers"?<><th>Supplier</th><th>Email</th><th>Phone</th><th>Status</th></>:tab==="employees"?<><th>Employee no.</th><th>Name</th><th>Role</th><th>Department</th><th>Start date</th><th>Status</th><th/></>:<><th>Employee</th><th>Leave type</th><th>Period</th><th>Reason</th><th>Status</th><th/></>}</tr></thead><tbody>{filtered.map(row=><tr key={row.id}>{tab==="invoices"?<><td><b>{row.invoice_number}</b></td><td>{clientName(row.client_id)}</td><td>{row.issue_date}</td><td>{row.due_date}</td><td>{currency(row.total_cents,row.currency)}</td><td>{currency(paidFor(row.id),row.currency)}</td><td>{currency(Math.max(0,row.total_cents-paidFor(row.id)),row.currency)}</td><td>{row.status}</td><td><div className="campaign-actions">{row.status==="Draft"&&canManage&&<button className="secondary-action" disabled={busy===row.id} onClick={()=>void issueInvoice(row)}>Issue</button>}{canManage&&["Issued","Part Paid"].includes(row.status)&&<button className="secondary-action" onClick={()=>{setTab("payments");setForm({invoice_id:row.id,amount:((row.total_cents-paidFor(row.id))/100).toFixed(2),currency:row.currency,paid_at:dateToday(),method:"Wise",reference:"",notes:""});setShowForm(true)}}>Record payment</button>}</div></td></>:tab==="payments"?<><td>{row.paid_at}</td><td>{invoices.find(i=>i.id===row.invoice_id)?.invoice_number||"Invoice"}</td><td>{currency(row.amount_cents,row.currency)}</td><td>{row.method}</td><td>{row.reference}</td></>:tab==="expenses"?<><td>{row.expense_date}</td><td>{row.description}</td><td>{row.category}</td><td>{currency(row.amount_cents,row.currency)}</td><td>{row.status}</td><td>{canManage&&row.status==="Recorded"&&<div className="campaign-actions"><button className="secondary-action" disabled={busy===row.id} onClick={()=>void decideExpense(row,"Approved")}>Approve</button><button className="secondary-action" disabled={busy===row.id} onClick={()=>void decideExpense(row,"Rejected")}>Reject</button></div>}</td></>:tab==="suppliers"?<><td>{row.name}</td><td>{row.email||"—"}</td><td>{row.phone||"—"}</td><td>{row.active?"Active":"Inactive"}</td></>:tab==="employees"?<><td>{row.employee_number}</td><td>{row.full_name}</td><td>{row.job_title||"—"}</td><td>{row.department||"—"}</td><td>{row.start_date}</td><td>{row.status}</td><td>{canManage&&<button className="secondary-action" onClick={()=>editEmployee(row)}>Edit</button>}</td></>:<><td>{employeeName(row.employee_id)}</td><td>{row.leave_type}</td><td>{row.from_date} – {row.to_date}</td><td>{row.reason}</td><td>{row.status}</td><td>{canManage&&row.status==="Pending"&&<div className="campaign-actions"><button className="secondary-action" disabled={busy===row.id} onClick={()=>void decideLeave(row,"Approved")}>Approve</button><button className="secondary-action" disabled={busy===row.id} onClick={()=>void decideLeave(row,"Rejected")}>Reject</button></div>}</td></>}</tr>)}</tbody></table></div>}
  </section>
  {error&&<div className="workspace-alert">{error}</div>}{notice&&<div className="workspace-notice">{notice}</div>}
  {showForm&&<section className="workspace-card"><div className="workspace-heading"><h2>{editing?"Edit":"New"} {tab==="invoices"?"invoice":tab==="payments"?"payment":tab==="expenses"?"expense":tab==="suppliers"?"supplier":tab==="employees"?"employee":"leave request"}</h2><button className="secondary-action" onClick={()=>setShowForm(false)}>Close</button></div>
   <form className="campaign-form" onSubmit={submit}>
    {tab==="invoices"?<>
     <label>Invoice number<input required maxLength={60} value={form.invoice_number} onChange={e=>set("invoice_number",e.target.value)}/></label><label>Client<select required value={form.client_id} onChange={e=>set("client_id",e.target.value)}><option value="">Select client…</option>{clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
     <label>Issue date<input type="date" required value={form.issue_date} onChange={e=>set("issue_date",e.target.value)}/></label><label>Due date<input type="date" required min={form.issue_date} value={form.due_date} onChange={e=>set("due_date",e.target.value)}/></label>
     <label>Currency<select value={form.currency} onChange={e=>set("currency",e.target.value)}>{["USD","KES","GBP","EUR"].map(c=><option key={c}>{c}</option>)}</select></label><label>Description<input required value={form.description} onChange={e=>set("description",e.target.value)}/></label>
     <label>Quantity<input type="number" min="0.01" step="0.01" required value={form.quantity} onChange={e=>set("quantity",e.target.value)}/></label><label>Unit price<input type="number" min="0" step="0.01" required value={form.unit_price} onChange={e=>set("unit_price",e.target.value)}/></label><label>Tax amount<input type="number" min="0" step="0.01" value={form.tax} onChange={e=>set("tax",e.target.value)}/></label><label>Notes<input value={form.notes} onChange={e=>set("notes",e.target.value)}/></label>
    </>:tab==="payments"?<>
     <label>Invoice<select required value={form.invoice_id} onChange={e=>{const inv=invoices.find(i=>i.id===e.target.value);setForm((old:any)=>({...old,invoice_id:e.target.value,currency:inv?.currency||"USD",amount:inv?((inv.total_cents-paidFor(inv.id))/100).toFixed(2):""}))}}><option value="">Select invoice…</option>{invoices.filter(i=>["Issued","Part Paid"].includes(i.status)).map(i=><option key={i.id} value={i.id}>{i.invoice_number} · {clientName(i.client_id)} · {currency(i.total_cents-paidFor(i.id),i.currency)} due</option>)}</select></label><label>Amount<input type="number" min="0.01" step="0.01" required value={form.amount} onChange={e=>set("amount",e.target.value)}/></label>
     <label>Currency<select value={form.currency} onChange={e=>set("currency",e.target.value)}>{["USD","KES","GBP","EUR"].map(c=><option key={c}>{c}</option>)}</select></label><label>Paid date<input type="date" required value={form.paid_at} onChange={e=>set("paid_at",e.target.value)}/></label><label>Method<select value={form.method} onChange={e=>set("method",e.target.value)}>{["Wise","Bank transfer","Card","Cash","M-Pesa","Other"].map(x=><option key={x}>{x}</option>)}</select></label><label>Reference<input required value={form.reference} onChange={e=>set("reference",e.target.value)}/></label><label className="wide-field">Notes<input value={form.notes} onChange={e=>set("notes",e.target.value)}/></label>
    </>:tab==="expenses"?<>
     <label>Description<input required value={form.description} onChange={e=>set("description",e.target.value)}/></label><label>Category<input required value={form.category} onChange={e=>set("category",e.target.value)}/></label><label>Amount<input type="number" min="0.01" step="0.01" required value={form.amount} onChange={e=>set("amount",e.target.value)}/></label><label>Currency<select value={form.currency} onChange={e=>set("currency",e.target.value)}>{["KES","USD","GBP","EUR"].map(c=><option key={c}>{c}</option>)}</select></label><label>Date<input type="date" required value={form.expense_date} onChange={e=>set("expense_date",e.target.value)}/></label><label>Supplier<select value={form.supplier_id} onChange={e=>set("supplier_id",e.target.value)}><option value="">No supplier</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Reference<input value={form.reference} onChange={e=>set("reference",e.target.value)}/></label><label>Notes<input value={form.notes} onChange={e=>set("notes",e.target.value)}/></label>
    </>:tab==="suppliers"?<>
     <label>Supplier name<input required value={form.name} onChange={e=>set("name",e.target.value)}/></label><label>Email<input type="email" value={form.email} onChange={e=>set("email",e.target.value)}/></label><label>Phone<input value={form.phone} onChange={e=>set("phone",e.target.value)}/></label><label>Address<input value={form.address} onChange={e=>set("address",e.target.value)}/></label><label className="wide-field">Notes<input value={form.notes} onChange={e=>set("notes",e.target.value)}/></label>
    </>:tab==="employees"?<>
     <label>Employee number<input required value={form.employee_number} onChange={e=>set("employee_number",e.target.value)}/></label><label>Full name<input required value={form.full_name} onChange={e=>set("full_name",e.target.value)}/></label><label>Work email<input type="email" value={form.work_email} onChange={e=>set("work_email",e.target.value)}/></label><label>Phone<input value={form.phone} onChange={e=>set("phone",e.target.value)}/></label><label>Job title<input value={form.job_title} onChange={e=>set("job_title",e.target.value)}/></label><label>Department<input value={form.department} onChange={e=>set("department",e.target.value)}/></label><label>Start date<input type="date" required value={form.start_date} onChange={e=>set("start_date",e.target.value)}/></label><label>Employment type<select value={form.employment_type} onChange={e=>set("employment_type",e.target.value)}>{["Permanent","Contract","Temporary","Probation"].map(x=><option key={x}>{x}</option>)}</select></label><label>Status<select value={form.status} onChange={e=>set("status",e.target.value)}>{["Active","On leave","Suspended","Terminated"].map(x=><option key={x}>{x}</option>)}</select></label><label>End date<input type="date" value={form.end_date} onChange={e=>set("end_date",e.target.value)}/></label><label className="wide-field">HR notes<input value={form.notes} onChange={e=>set("notes",e.target.value)}/></label>
    </>:<>
     <label>Employee<select required value={form.employee_id} onChange={e=>set("employee_id",e.target.value)}><option value="">Select employee…</option>{employees.map(e=><option key={e.id} value={e.id}>{e.employee_number} · {e.full_name}</option>)}</select></label><label>Leave type<select value={form.leave_type} onChange={e=>set("leave_type",e.target.value)}>{["Annual","Sick","Maternity","Paternity","Compassionate","Unpaid","Other"].map(x=><option key={x}>{x}</option>)}</select></label><label>From<input type="date" required value={form.from_date} onChange={e=>set("from_date",e.target.value)}/></label><label>To<input type="date" min={form.from_date} required value={form.to_date} onChange={e=>set("to_date",e.target.value)}/></label><label className="wide-field">Reason<textarea required rows={3} value={form.reason} onChange={e=>set("reason",e.target.value)}/></label>
    </>}
    <div className="wide-field"><button className="primary-action" disabled={saving}>{saving?"Saving…":editing?"Save changes":"Save record"}</button></div>
   </form>
   <p className="workspace-footnote">Financial and HR data is organisation-scoped and protected by database row-level security. Payment records are append-only. Payroll, salary, bank and tax data are not exposed in this workspace.</p>
  </section>}
 </div>;
}
