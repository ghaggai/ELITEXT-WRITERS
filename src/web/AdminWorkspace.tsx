import React,{useEffect,useState} from "react";
import {webAdminCreate,webAdminRows,webAdminUpdate,webCreateInvoiceWithLines,webIssueCreditNote,webExpenseSupplierRefs,webInvoiceClients,webInvoiceRefs,webMyPermissions,webSeedAccountingChart,type WebSession} from "./cloud";

type Area="finance"|"people";
const financeTabs=[["invoices","Invoices"],["payments","Payments"],["credit_notes","Credit notes"],["refunds","Refunds"],["expenses","Expenses"],["suppliers","Suppliers"]] as const;
const peopleTabs=[["employees","Employees"],["leave","Leave requests"]] as const;
const currency=(cents:number,code:string)=>new Intl.NumberFormat("en",{style:"currency",currency:code,maximumFractionDigits:2}).format((Number(cents)||0)/100);
const dateToday=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`};
export default function AdminWorkspace({session,area,initialTab,showTabs=true}:{session:WebSession;area:Area;initialTab?:string;showTabs?:boolean}){
 const [tab,setTab]=useState<string>(initialTab||(area==="finance"?"invoices":"employees"));
 const [permissions,setPermissions]=useState<string[]>([]);
 const [clients,setClients]=useState<any[]>([]),[suppliers,setSuppliers]=useState<any[]>([]),[employees,setEmployees]=useState<any[]>([]);
 const [invoices,setInvoices]=useState<any[]>([]),[invoiceLines,setInvoiceLines]=useState<any[]>([]),[payments,setPayments]=useState<any[]>([]),[expenses,setExpenses]=useState<any[]>([]),[creditNotes,setCreditNotes]=useState<any[]>([]),[refunds,setRefunds]=useState<any[]>([]),[leave,setLeave]=useState<any[]>([]);
 const [form,setForm]=useState<any>({}),[editing,setEditing]=useState<any>(null),[showForm,setShowForm]=useState(false);
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[busy,setBusy]=useState(""),[error,setError]=useState(""),[notice,setNotice]=useState(""),[query,setQuery]=useState("");
 const isAdmin=["owner","admin"].includes(session.role);
 const has=(...keys:string[])=>isAdmin||keys.some(key=>permissions.includes(key));
 const financeView:Record<string,string[]>={invoices:["invoices.view","invoices.edit"],payments:["payments.view","payments.edit"],credit_notes:["invoices.view","invoices.edit"],refunds:["payments.view","payments.edit"],expenses:["expenses.view","expenses.submit","expenses.approve","expenses.approve_final","expenses.pay","expenses.configure"],suppliers:["suppliers.view","suppliers.edit","accounting.view","expenses.configure"]};
 const financeManage:Record<string,string[]>={invoices:["invoices.edit"],payments:["payments.edit"],credit_notes:["invoices.edit"],refunds:["payments.edit"],expenses:["expenses.submit","expenses.configure"],suppliers:["suppliers.edit"]};
 const peopleView:Record<string,string[]>={employees:["hr.view","hr.edit","hr.sensitive"],leave:["hr.view","hr.edit","hr.approve","self.service"]};
 const peopleManage:Record<string,string[]>={employees:["hr.edit"],leave:["hr.edit","self.service"]};
 const canView=has(...(area==="finance"?financeView[tab]||[]:peopleView[tab]||[]));
 const canManage=has(...(area==="finance"?financeManage[tab]||[]:peopleManage[tab]||[]));
 const canEditPayments=has("payments.edit");
 const canApproveExpenses=has("expenses.approve","expenses.approve_final");
 const canPayExpenses=has("expenses.pay");
 const canApproveLeave=has("hr.approve","hr.edit");
 const set=(key:string,value:any)=>setForm((old:any)=>({...old,[key]:value}));
 const load=async()=>{
  setLoading(true);setError("");
  try{
   const grants=isAdmin?[]:await webMyPermissions(session);
   setPermissions(grants);
   const allowed=(...keys:string[])=>isAdmin||keys.some(key=>grants.includes(key));
   if(area==="finance"){
    if(isAdmin||grants.includes("accounting.manage"))await webSeedAccountingChart(session);
    const invoiceAccess=allowed("invoices.view","invoices.edit"),paymentAccess=allowed("payments.view","payments.edit"),expenseAccess=allowed("expenses.view","expenses.submit","expenses.approve","expenses.approve_final","expenses.pay","expenses.configure"),supplierAccess=allowed("suppliers.view","suppliers.edit","accounting.view","expenses.configure");
    const [iv,pay,ex,sup,il,cn,rf,cl]=await Promise.all([
     invoiceAccess?webAdminRows(session,"elitext_finance_invoices"):Promise.resolve([]),
     paymentAccess?webAdminRows(session,"elitext_finance_payments"):Promise.resolve([]),
     expenseAccess?webAdminRows(session,"elitext_finance_expenses"):Promise.resolve([]),
     supplierAccess?webAdminRows(session,"elitext_finance_suppliers"):expenseAccess?webExpenseSupplierRefs(session):Promise.resolve([]),
     invoiceAccess?webAdminRows(session,"elitext_finance_invoice_lines"):Promise.resolve([]),
     (invoiceAccess||paymentAccess)?webAdminRows(session,"elitext_finance_credit_notes"):Promise.resolve([]),
     paymentAccess?webAdminRows(session,"elitext_finance_refunds"):Promise.resolve([]),
     (invoiceAccess||paymentAccess)?webInvoiceClients(session):Promise.resolve([])
    ]);
    const refs=!invoiceAccess&&paymentAccess?await webInvoiceRefs(session):[];
    setInvoices(invoiceAccess?iv:refs);setPayments(pay);setExpenses(ex);setSuppliers(sup);setInvoiceLines(il);setCreditNotes(cn);setRefunds(rf);setClients(cl);
   }else{
    const employeeAccess=allowed("hr.view","hr.edit","hr.sensitive"),leaveAccess=allowed("hr.view","hr.edit","hr.approve","self.service");
    const [emp,lv]=await Promise.all([
     employeeAccess?webAdminRows(session,"elitext_hr_employees"):Promise.resolve([]),
     leaveAccess?webAdminRows(session,"elitext_hr_leave_requests"):Promise.resolve([])
    ]);
    setEmployees(emp);setLeave(lv);
   }
  }catch(e){setError((e as Error).message)}finally{setLoading(false)}
 };
 useEffect(()=>{void load()},[session,area]);
 useEffect(()=>{if(showForm)return;const timer=window.setInterval(()=>{void load()},15000);return()=>window.clearInterval(timer)},[session,area,showForm]);
 const openNew=()=>{
  setEditing(null);
  setForm(tab==="invoices"?{invoice_number:"",client_id:"",issue_date:dateToday(),due_date:dateToday(),currency:"USD",items:[{description:"",quantity:"1",unit_price:"0",discount:"0",tax_rate:"0"}],notes:""}:
   tab==="credit_notes"?{invoice_id:"",credit_number:"",issue_date:dateToday(),reason:"",items:[{description:"",quantity:"1",unit_price:"0",discount:"0",tax_rate:"0"}]}:
   tab==="refunds"?{payment_id:"",amount:"",currency:"USD",refunded_at:dateToday(),method:"Wise",reference:"",notes:""}:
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
    if(!form.invoice_number.trim()||!form.client_id||!form.issue_date||!form.due_date||form.due_date<form.issue_date)throw new Error("Complete the invoice number, client and valid dates.");
    const lines=(form.items||[]).map((item:any)=>{const quantity=Number(item.quantity),unit=Math.round(Number(item.unit_price)*100),discount=Math.round(Number(item.discount||0)*100),taxRate=Number(item.tax_rate||0);if(!item.description.trim()||!Number.isFinite(quantity)||quantity<=0||!Number.isSafeInteger(unit)||unit<0||!Number.isSafeInteger(discount)||discount<0||!Number.isFinite(taxRate)||taxRate<0||taxRate>100)throw new Error("Check each invoice line description, quantity, unit price, discount and tax rate.");return {description:item.description.trim(),quantity,unit_price_cents:unit,discount_cents:discount,tax_rate:taxRate};});
    if(!lines.length)throw new Error("Add at least one invoice line.");
    await webCreateInvoiceWithLines(session,{invoice_number:form.invoice_number.trim(),client_id:form.client_id,issue_date:form.issue_date,due_date:form.due_date,currency:form.currency,description:lines[0].description,notes:form.notes.trim()||null},lines);
   }else if(tab==="credit_notes"){
    const invoice=invoices.find(i=>i.id===form.invoice_id);if(!invoice||!["Issued","Part Paid"].includes(invoice.status)||!form.credit_number.trim()||!form.reason.trim())throw new Error("Select an issued invoice and enter a credit note number and reason.");
    const lines=(form.items||[]).map((item:any)=>{const quantity=Number(item.quantity),unit=Math.round(Number(item.unit_price)*100),discount=Math.round(Number(item.discount||0)*100),taxRate=Number(item.tax_rate||0);if(!item.description.trim()||!Number.isFinite(quantity)||quantity<=0||!Number.isSafeInteger(unit)||unit<0||!Number.isSafeInteger(discount)||discount<0||!Number.isFinite(taxRate)||taxRate<0||taxRate>100)throw new Error("Check each credit note line.");return {description:item.description.trim(),quantity,unit_price_cents:unit,discount_cents:discount,tax_rate:taxRate};});
    await webIssueCreditNote(session,{invoice_id:invoice.id,credit_number:form.credit_number.trim(),issue_date:form.issue_date,reason:form.reason.trim(),lines});
   }else if(tab==="refunds"){
    const payment=payments.find(p=>p.id===form.payment_id),amount=Math.round(Number(form.amount)*100);const already=refunds.filter(r=>r.payment_id===form.payment_id).reduce((n,r)=>n+Number(r.amount_cents),0);
    if(!payment||!Number.isSafeInteger(amount)||amount<=0||payment.currency!==form.currency||already+amount>Number(payment.amount_cents))throw new Error("Refund must match the payment currency and cannot exceed its remaining refundable balance.");
    await webAdminCreate(session,"elitext_finance_refunds",{payment_id:payment.id,invoice_id:payment.invoice_id,amount_cents:amount,currency:payment.currency,refunded_at:form.refunded_at,method:form.method,reference:form.reference.trim(),notes:form.notes.trim()||null});
   }else if(tab==="payments"){
    const amount=Math.round(Number(form.amount)*100);
    const invoice=invoices.find(x=>x.id===form.invoice_id);
    if(!invoice||!Number.isSafeInteger(amount)||amount<=0||invoice.currency!==form.currency)throw new Error("Select an invoice and enter a valid payment in the invoice currency.");
    const paid=paidFor(invoice.id),credited=creditedFor(invoice.id);
    if(paid+amount>Number(invoice.total_cents)-credited)throw new Error("Payment exceeds the outstanding invoice balance.");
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
 const markExpensePaid=async(row:any)=>{const reference=window.prompt("Enter the bank or transfer reference for this expense.");if(!reference?.trim())return;const defaultCode=row.currency==="USD"?"1010":"1030";const account=window.prompt("Enter payment account code: 1010 Wise USD, 1020 Mobile money KES, 1030 Bank KES, 1040 Cash KES.",defaultCode);if(!account)return;if(row.currency==="USD"&&account!=="1010"){setError("USD expenses must be paid from the Wise USD account (1010).");return;}if(row.currency==="KES"&&!["1020","1030","1040"].includes(account)){setError("Choose a KES cash or bank account code.");return;}setBusy(row.id);setError("");setNotice("");try{await webAdminUpdate(session,"elitext_finance_expenses",row.id,{status:"Paid",paid_from:account,paid_at:new Date().toISOString(),payment_reference:reference.trim(),paid_by:session.user.id},Number(row.version));setNotice("Expense payment recorded and posted to the ledger.");await load()}catch(e){setError((e as Error).message)}finally{setBusy("")}};
 const decideLeave=async(row:any,status:"Approved"|"Rejected")=>{setBusy(row.id);setError("");try{await webAdminUpdate(session,"elitext_hr_leave_requests",row.id,{status,decided_by:session.user.id,decided_at:new Date().toISOString()},Number(row.version));setNotice("Leave request "+status.toLowerCase()+".");await load()}catch(e){setError((e as Error).message)}finally{setBusy("")}};
 const currentRows=tab==="invoices"?invoices:tab==="payments"?payments:tab==="credit_notes"?creditNotes:tab==="refunds"?refunds:tab==="expenses"?expenses:tab==="suppliers"?suppliers:tab==="employees"?employees:leave;
 const filtered=currentRows.filter(row=>Object.values(row).some(v=>String(v??"").toLowerCase().includes(query.trim().toLowerCase())));
 const paidFor=(id:string)=>payments.filter(p=>p.invoice_id===id).reduce((n,p)=>n+Number(p.amount_cents),0)-refunds.filter(p=>p.invoice_id===id).reduce((n,p)=>n+Number(p.amount_cents),0);
 const creditedFor=(id:string)=>creditNotes.filter(c=>c.invoice_id===id&&c.status==="Issued").reduce((n,c)=>n+Number(c.total_cents),0);
 const updateItem=(i:number,key:string,value:string)=>setForm((old:any)=>({...old,items:old.items.map((item:any,n:number)=>n===i?{...item,[key]:value}:item)}));
 const clientName=(id:string)=>clients.find(c=>c.id===id)?.name||"Client";
 const employeeName=(id:string)=>employees.find(e=>e.id===id)?.full_name||"Employee";
 const financeSummary=area==="finance"?["USD","KES"].map(code=>({code,invoiced:invoices.filter(i=>i.currency===code&&i.status!=="Void").reduce((n,i)=>n+Number(i.total_cents),0)-creditNotes.filter(c=>c.currency===code&&c.status==="Issued").reduce((n,c)=>n+Number(c.total_cents),0),received:payments.filter(p=>p.currency===code).reduce((n,p)=>n+Number(p.amount_cents),0)-refunds.filter(r=>r.currency===code).reduce((n,r)=>n+Number(r.amount_cents),0),expenses:expenses.filter(e=>e.currency===code).reduce((n,e)=>n+Number(e.amount_cents),0)})).filter(x=>x.invoiced||x.received||x.expenses):[];
 if(!canView&&!loading)return <section className="workspace-card"><h2>Access restricted</h2><p>You do not have permission to view this {area==="finance"?"financial":"HR"} workspace. Ask an owner or administrator to grant the appropriate access.</p></section>;
 const tabs=area==="finance"?financeTabs:peopleTabs;
 return <div className="workspace-stack">
  <section className="workspace-card"><div className="workspace-heading"><div><h2>{area==="finance"?(tab==="invoices"?"Invoice register":tab==="payments"?"Payment register":tab==="credit_notes"?"Credit notes":tab==="refunds"?"Refund register":tab==="expenses"?"Expense register":"Supplier directory"):(tab==="employees"?"Employee directory":"Leave management")}</h2><p>{area==="finance"?"Manage this financial workflow using the permissions assigned to your account. Amounts are stored in integer currency cents.":"Employee records and leave requests. Payroll, bank details and tax identifiers remain in the dedicated payroll workspace."}</p></div><div className="campaign-actions"><button className="secondary-action" onClick={()=>void load()} disabled={loading}>{loading?"Loading…":"Refresh"}</button></div></div>
   {showTabs&&<div className="admin-tabs">{tabs.map(([id,label])=><button key={id} className={tab===id?"selected":""} onClick={()=>{setTab(id);setShowForm(false);setQuery("")}}>{label}</button>)}</div>}
   <div className="workspace-heading"><div><h3>{tab==="invoices"?"Invoices":tab==="payments"?"Payments":tab==="expenses"?"Expenses":tab==="suppliers"?"Suppliers":tab==="employees"?"Employees":"Leave requests"}</h3><p>{filtered.length} shown · {currentRows.length} record(s)</p></div><div className="campaign-actions"><input className="workspace-search" type="search" placeholder="Search records…" value={query} onChange={e=>setQuery(e.target.value)}/>{canManage&&<button className="primary-action" onClick={openNew}>+ New {tab==="invoices"?"invoice":tab==="payments"?"payment":tab==="expenses"?"expense":tab==="suppliers"?"supplier":tab==="credit_notes"?"credit note":tab==="refunds"?"refund":tab==="employees"?"employee":"leave request"}</button>}</div></div>
   <div className="admin-summary">
    {area==="finance" ? (
      (isAdmin || (permissions.includes("invoices.view") && permissions.includes("payments.view") && permissions.includes("expenses.view"))) ? (
        financeSummary.length ? financeSummary.map(x=>(
          <div key={x.code}>
            <small>{x.code} · invoiced</small>
            <b>{currency(x.invoiced,x.code)}</b>
            <span>Received {currency(x.received,x.code)} · Expenses {currency(x.expenses,x.code)}</span>
          </div>
        )) : (
          <div>
            <small>Finance overview</small>
            <b>No transactions yet</b>
            <span>Create an invoice or record an expense to start tracking.</span>
          </div>
        )
      ) : null
    ) : (
      <>
        <div><small>Active employees</small><b>{employees.filter(e=>e.status==="Active").length}</b></div>
        <div><small>Pending leave requests</small><b>{leave.filter(x=>x.status==="Pending").length}</b></div>
        <div><small>Employees on leave</small><b>{employees.filter(e=>e.status==="On leave").length}</b></div>
      </>
    )}
   </div>
   {loading?<p className="empty">Loading records…</p>:!filtered.length?<p className="empty">{query?"No matching records.":"No records yet."}</p>:<div className="table-wrap"><table><thead><tr>{tab==="invoices"?<><th>Invoice</th><th>Client</th><th>Issued</th><th>Due</th><th>Lines</th><th>Total</th>{(isAdmin||permissions.includes("payments.view")||permissions.includes("payments.edit"))&&<><th>Received</th><th>Balance</th></>}<th>Status</th><th/></>:tab==="payments"?<><th>Payment date</th><th>Invoice</th><th>Amount</th><th>Method</th><th>Reference</th></>:tab==="credit_notes"?<><th>Credit note</th><th>Invoice</th><th>Date</th><th>Reason</th><th>Total</th><th>Status</th></>:tab==="refunds"?<><th>Refund date</th><th>Invoice</th><th>Payment</th><th>Amount</th><th>Method</th><th>Reference</th></>:tab==="expenses"?<><th>Date</th><th>Description</th><th>Category</th><th>Amount</th><th>Status</th><th/></>:tab==="suppliers"?<><th>Supplier</th><th>Email</th><th>Phone</th><th>Status</th></>:tab==="employees"?<><th>Employee no.</th><th>Name</th><th>Role</th><th>Department</th><th>Start date</th><th>Status</th><th/></>:<><th>Employee</th><th>Leave type</th><th>Period</th><th>Reason</th><th>Status</th><th/></>}</tr></thead><tbody>{filtered.map(row=><tr key={row.id}>{tab==="invoices"?<><td><b>{row.invoice_number}</b></td><td>{clientName(row.client_id)}</td><td>{row.issue_date}</td><td>{row.due_date}</td><td>{invoiceLines.filter(l=>l.invoice_id===row.id).length}</td><td>{currency(row.total_cents,row.currency)}</td>{(isAdmin||permissions.includes("payments.view")||permissions.includes("payments.edit"))&&<><td>{currency(paidFor(row.id),row.currency)}</td><td>{currency(Math.max(0,row.total_cents-creditedFor(row.id)-paidFor(row.id)),row.currency)}</td></>}<td>{row.status}</td><td><div className="campaign-actions">{row.status==="Draft"&&canManage&&<button className="secondary-action" disabled={busy===row.id} onClick={()=>void issueInvoice(row)}>Issue</button>}{canEditPayments&&["Issued","Part Paid"].includes(row.status)&&<button className="secondary-action" onClick={()=>{setTab("payments");setForm({invoice_id:row.id,amount:((row.total_cents-creditedFor(row.id)-paidFor(row.id))/100).toFixed(2),currency:row.currency,paid_at:dateToday(),method:"Wise",reference:"",notes:""});setShowForm(true)}}>Record payment</button>}</div></td></>:tab==="payments"?<><td>{row.paid_at}</td><td>{invoices.find(i=>i.id===row.invoice_id)?.invoice_number||"Invoice"}</td><td>{currency(row.amount_cents,row.currency)}</td><td>{row.method}</td><td>{row.reference}</td></>:tab==="credit_notes"?<><td><b>{row.credit_number}</b></td><td>{invoices.find(i=>i.id===row.invoice_id)?.invoice_number||"Invoice"}</td><td>{row.issue_date}</td><td>{row.reason}</td><td>{currency(row.total_cents,row.currency)}</td><td>{row.status}</td></>:tab==="refunds"?<><td>{row.refunded_at}</td><td>{invoices.find(i=>i.id===row.invoice_id)?.invoice_number||"Invoice"}</td><td>{payments.find(p=>p.id===row.payment_id)?.reference||"Payment"}</td><td>{currency(row.amount_cents,row.currency)}</td><td>{row.method}</td><td>{row.reference}</td></>:tab==="expenses"?<><td>{row.expense_date}</td><td>{row.description}</td><td>{row.category}</td><td>{currency(row.amount_cents,row.currency)}</td><td>{row.status}</td><td>{canApproveExpenses&&row.status==="Recorded"&&<div className="campaign-actions"><button className="secondary-action" disabled={busy===row.id} onClick={()=>void decideExpense(row,"Approved")}>Approve</button><button className="secondary-action" disabled={busy===row.id} onClick={()=>void decideExpense(row,"Rejected")}>Reject</button></div>}{canPayExpenses&&row.status==="Approved"&&<button className="secondary-action" disabled={busy===row.id} onClick={()=>void markExpensePaid(row)}>Mark paid</button>}{row.status==="Paid"&&<span className="muted">Paid · {row.payment_reference||"Payment recorded"}</span>}</td></>:tab==="suppliers"?<><td>{row.name}</td><td>{row.email||"—"}</td><td>{row.phone||"—"}</td><td>{row.active?"Active":"Inactive"}</td></>:tab==="employees"?<><td>{row.employee_number}</td><td>{row.full_name}</td><td>{row.job_title||"—"}</td><td>{row.department||"—"}</td><td>{row.start_date}</td><td>{row.status}</td><td>{canManage&&<button className="secondary-action" onClick={()=>editEmployee(row)}>Edit</button>}</td></>:<><td>{employeeName(row.employee_id)}</td><td>{row.leave_type}</td><td>{row.from_date} – {row.to_date}</td><td>{row.reason}</td><td>{row.status}</td><td>{canApproveLeave&&row.status==="Pending"&&<div className="campaign-actions"><button className="secondary-action" disabled={busy===row.id} onClick={()=>void decideLeave(row,"Approved")}>Approve</button><button className="secondary-action" disabled={busy===row.id} onClick={()=>void decideLeave(row,"Rejected")}>Reject</button></div>}</td></>}</tr>)}</tbody></table></div>}
  </section>
  {error&&<div className="workspace-alert">{error}</div>}{notice&&<div className="workspace-notice">{notice}</div>}
  {showForm&&<section className="workspace-card"><div className="workspace-heading"><h2>{editing?"Edit":"New"} {tab==="invoices"?"invoice":tab==="payments"?"payment":tab==="expenses"?"expense":tab==="suppliers"?"supplier":tab==="credit_notes"?"credit note":tab==="refunds"?"refund":tab==="employees"?"employee":"leave request"}</h2><button className="secondary-action" onClick={()=>setShowForm(false)}>Close</button></div>
   <form className="campaign-form" onSubmit={submit}>
    {tab==="invoices"?<>
     <label>Invoice number<input required maxLength={60} value={form.invoice_number} onChange={e=>set("invoice_number",e.target.value)}/></label><label>Client<select required value={form.client_id} onChange={e=>set("client_id",e.target.value)}><option value="">Select client…</option>{clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
     <label>Issue date<input type="date" required value={form.issue_date} onChange={e=>set("issue_date",e.target.value)}/></label><label>Due date<input type="date" required min={form.issue_date} value={form.due_date} onChange={e=>set("due_date",e.target.value)}/></label>
     <label>Currency<select value={form.currency} onChange={e=>set("currency",e.target.value)}>{["USD","KES"].map(c=><option key={c}>{c}</option>)}</select></label>
     <div className="wide-field"><h3>Invoice line items</h3>{(form.items||[]).map((item:any,i:number)=><div className="journal-line" key={i}><label>Description<input required value={item.description} onChange={e=>updateItem(i,"description",e.target.value)}/></label><label>Quantity<input type="number" min="0.001" step="0.001" value={item.quantity} onChange={e=>updateItem(i,"quantity",e.target.value)}/></label><label>Unit price<input type="number" min="0" step="0.01" value={item.unit_price} onChange={e=>updateItem(i,"unit_price",e.target.value)}/></label><label>Discount<input type="number" min="0" step="0.01" value={item.discount} onChange={e=>updateItem(i,"discount",e.target.value)}/></label><label>Tax rate (%)<input type="number" min="0" max="100" step="0.01" value={item.tax_rate} onChange={e=>updateItem(i,"tax_rate",e.target.value)}/></label><button type="button" className="secondary-action" disabled={form.items.length<=1} onClick={()=>setForm((old:any)=>({...old,items:old.items.filter((_:any,n:number)=>n!==i)}))}>Remove</button></div>)}<button type="button" className="secondary-action" onClick={()=>setForm((old:any)=>({...old,items:[...old.items,{description:"",quantity:"1",unit_price:"0",discount:"0",tax_rate:"0"}]}))}>+ Add invoice line</button></div><label className="wide-field">Notes<input value={form.notes} onChange={e=>set("notes",e.target.value)}/></label>
    </>:tab==="credit_notes"?<>
     <label>Invoice<select required value={form.invoice_id} onChange={e=>set("invoice_id",e.target.value)}><option value="">Select issued invoice…</option>{invoices.filter(i=>["Issued","Part Paid","Paid"].includes(i.status)).map(i=><option key={i.id} value={i.id}>{i.invoice_number} · {clientName(i.client_id)} · {currency(i.total_cents-creditedFor(i.id),i.currency)}</option>)}</select></label><label>Credit note number<input required value={form.credit_number} onChange={e=>set("credit_number",e.target.value)}/></label><label>Issue date<input type="date" required value={form.issue_date} onChange={e=>set("issue_date",e.target.value)}/></label><label className="wide-field">Reason<input required value={form.reason} onChange={e=>set("reason",e.target.value)}/></label><div className="wide-field"><h3>Credit note lines</h3>{(form.items||[]).map((item:any,i:number)=><div className="journal-line" key={i}><label>Description<input required value={item.description} onChange={e=>updateItem(i,"description",e.target.value)}/></label><label>Quantity<input type="number" min="0.001" step="0.001" value={item.quantity} onChange={e=>updateItem(i,"quantity",e.target.value)}/></label><label>Unit price<input type="number" min="0" step="0.01" value={item.unit_price} onChange={e=>updateItem(i,"unit_price",e.target.value)}/></label><label>Discount<input type="number" min="0" step="0.01" value={item.discount} onChange={e=>updateItem(i,"discount",e.target.value)}/></label><label>Tax rate (%)<input type="number" min="0" max="100" step="0.01" value={item.tax_rate} onChange={e=>updateItem(i,"tax_rate",e.target.value)}/></label><button type="button" className="secondary-action" disabled={form.items.length<=1} onClick={()=>setForm((old:any)=>({...old,items:old.items.filter((_:any,n:number)=>n!==i)}))}>Remove</button></div>)}<button type="button" className="secondary-action" onClick={()=>setForm((old:any)=>({...old,items:[...old.items,{description:"",quantity:"1",unit_price:"0",discount:"0",tax_rate:"0"}]}))}>+ Add credit line</button></div>
    </>:tab==="refunds"?<>
     <label>Payment<select required value={form.payment_id} onChange={e=>{const p=payments.find(x=>x.id===e.target.value);const refunded=refunds.filter(x=>x.payment_id===e.target.value).reduce((n,x)=>n+Number(x.amount_cents),0);setForm((old:any)=>({...old,payment_id:e.target.value,currency:p?.currency||"USD",amount:p?((p.amount_cents-refunded)/100).toFixed(2):""}))}}><option value="">Select payment…</option>{payments.filter(p=>p.amount_cents-refunds.filter(r=>r.payment_id===p.id).reduce((n,r)=>n+Number(r.amount_cents),0)>0).map(p=><option key={p.id} value={p.id}>{p.reference} · {invoices.find(i=>i.id===p.invoice_id)?.invoice_number||"Invoice"} · {currency(p.amount_cents-refunds.filter(r=>r.payment_id===p.id).reduce((n,r)=>n+Number(r.amount_cents),0),p.currency)} refundable</option>)}</select></label><label>Refund amount<input type="number" min="0.01" step="0.01" required value={form.amount} onChange={e=>set("amount",e.target.value)}/></label><label>Refund date<input type="date" required value={form.refunded_at} onChange={e=>set("refunded_at",e.target.value)}/></label><label>Method<select value={form.method} onChange={e=>set("method",e.target.value)}>{["Wise","Bank transfer","Card","Cash","M-Pesa","Other"].map(x=><option key={x}>{x}</option>)}</select></label><label>Reference<input required value={form.reference} onChange={e=>set("reference",e.target.value)}/></label><label className="wide-field">Notes<input value={form.notes} onChange={e=>set("notes",e.target.value)}/></label>
    </>:tab==="payments"?<>
     <label>Invoice<select required value={form.invoice_id} onChange={e=>{const inv=invoices.find(i=>i.id===e.target.value);setForm((old:any)=>({...old,invoice_id:e.target.value,currency:inv?.currency||"USD",amount:inv?((inv.total_cents-creditedFor(inv.id)-paidFor(inv.id))/100).toFixed(2):""}))}}><option value="">Select invoice…</option>{invoices.filter(i=>["Issued","Part Paid"].includes(i.status)&&i.total_cents-creditedFor(i.id)-paidFor(i.id)>0).map(i=><option key={i.id} value={i.id}>{i.invoice_number} · {clientName(i.client_id)} · {currency(i.total_cents-creditedFor(i.id)-paidFor(i.id),i.currency)} due</option>)}</select></label><label>Amount<input type="number" min="0.01" step="0.01" required value={form.amount} onChange={e=>set("amount",e.target.value)}/></label>
     <label>Currency<select value={form.currency} onChange={e=>set("currency",e.target.value)}>{["USD","KES"].map(c=><option key={c}>{c}</option>)}</select></label><label>Paid date<input type="date" required value={form.paid_at} onChange={e=>set("paid_at",e.target.value)}/></label><label>Method<select value={form.method} onChange={e=>set("method",e.target.value)}>{["Wise","Bank transfer","Card","Cash","M-Pesa","Other"].map(x=><option key={x}>{x}</option>)}</select></label><label>Reference<input required value={form.reference} onChange={e=>set("reference",e.target.value)}/></label><label className="wide-field">Notes<input value={form.notes} onChange={e=>set("notes",e.target.value)}/></label>
    </>:tab==="expenses"?<>
     <label>Description<input required value={form.description} onChange={e=>set("description",e.target.value)}/></label><label>Category<input required value={form.category} onChange={e=>set("category",e.target.value)}/></label><label>Amount<input type="number" min="0.01" step="0.01" required value={form.amount} onChange={e=>set("amount",e.target.value)}/></label><label>Currency<select value={form.currency} onChange={e=>set("currency",e.target.value)}>{["KES","USD"].map(c=><option key={c}>{c}</option>)}</select></label><label>Date<input type="date" required value={form.expense_date} onChange={e=>set("expense_date",e.target.value)}/></label><label>Supplier<select value={form.supplier_id} onChange={e=>set("supplier_id",e.target.value)}><option value="">No supplier</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Reference<input value={form.reference} onChange={e=>set("reference",e.target.value)}/></label><label>Notes<input value={form.notes} onChange={e=>set("notes",e.target.value)}/></label>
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
