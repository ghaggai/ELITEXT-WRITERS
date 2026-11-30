import {describe,it,expect} from "vitest";import fs from "node:fs";
import {buildInvoice,buildReceipt,buildTable,buildWriteOff} from "./pdf";
const img=(p:string)=>{const b=fs.readFileSync(p);return {d:"data:image/png;base64,"+b.toString("base64"),w:b.readUInt32BE(16),h:b.readUInt32BE(20)}};
const im={elx:img("src/assets/elitext.png"),dng:img("src/assets/donga.png"),wise:img("src/assets/pay/wise.png"),remitly:img("src/assets/pay/remitly.png"),mpesa:img("src/assets/pay/mpesa.png")};
const S:any={business_name:"Elitext Writers",parent_company:"Donga Marketing LTD",website:"dongamarketing.co.ke",email:"writerghaggai@gmail.com",address:"",footer:"Thank you for your business.",
 bank_holder:"Haggai Gitonga Nkatha",bank_name:"Wise US Inc",bank_account:"969879646737281",bank_routing:"084009519",bank_swift:"TRWIUS35XXX",bank_address:"108 W 13th St\nWilmington, DE 19801",remitly_name:"Haggai Gitonga Nkatha",remitly_phone:"+254707405005",remitly_country:"Kenya",pay_show:"both"};
const snap={name:"Jane Client",company:"Example University",address:"1 College Road",city:"Boston",country:"USA",email:"jane@example.edu"};
const lines=(n:number)=>Array.from({length:n},(_,i)=>({service_name:["Academic Writing","Editing","Proofreading"][i%3],description:"Sample assignment text for line "+(i+1),qty:[20,15,10][i%3],unit:"page",rate:[10,5,3][i%3],discount_pct:0,total:[200,75,30][i%3]}));
const inv:any={number:"ELX-2026-0001",issue_date:"2026-11-20",due_date:"2026-12-04",reference:"Thesis ch.1",subtotal:305,discount:0,tax_rate:0,total:305,paid:0,instructions:"Thanks!"};
const out=(n:string,d:any)=>{if(process.env.PDF_OUT)fs.writeFileSync(`${process.env.PDF_OUT}/${n}.pdf`,Buffer.from(d.output("arraybuffer")))};
const txt=(d:any)=>d.output();
describe("invoice pdf payment sections",()=>{
 it("both",()=>{const d=buildInvoice(S,inv,lines(3),snap,im);out("inv-both",d);const t=txt(d);expect(t).toContain("969879646737281");expect(t).toContain("+254707405005");expect(t).not.toContain("Wilmington");expect(d.getNumberOfPages()).toBe(1)});
 it("wise only",()=>{const d=buildInvoice({...S,pay_show:"wise"},inv,lines(3),snap,im);out("inv-wise",d);const t=txt(d);expect(t).toContain("969879646737281");expect(t).not.toContain("+254707405005")});
 it("remitly only",()=>{const d=buildInvoice({...S,pay_show:"remitly"},inv,lines(3),snap,im);out("inv-remitly",d);const t=txt(d);expect(t).toContain("+254707405005");expect(t).not.toContain("969879646737281")});
 it("none",()=>{const d=buildInvoice({...S,pay_show:"none"},inv,lines(3),snap,im);const t=txt(d);expect(t).not.toContain("969879646737281");expect(t).toContain("must be made in USD")});
 it("multi-page",()=>{const d=buildInvoice(S,{...inv,total:5000,subtotal:5000},lines(40),snap,im);out("inv-long",d);expect(d.getNumberOfPages()).toBeGreaterThan(1)});
 it("receipts",()=>{const a=buildReceipt(S,{receipt:"RCT-2026-0001",date:"2026-11-21",inv_no:"ELX-2026-0001",amount:100,reference:"WISE123",total:305,paid_to_date:100,method:"Wise bank transfer (USD)"},snap,im);out("rcpt-wise",a);
  const b=buildReceipt(S,{receipt:"RCT-2026-0002",date:"2026-11-22",inv_no:"ELX-2026-0001",amount:205,reference:"RMT998877",total:305,paid_to_date:305,method:"Remitly to M-Pesa (mobile money)"},snap,im);out("rcpt-remitly",b);
  expect(txt(b)).toContain("RMT998877");expect(txt(a)).toContain("WISE123")});
 it("report table",()=>expect(buildTable("Test",[{A:1,B:2}]).getNumberOfPages()).toBe(1));
});
describe("write-offs pdf",()=>{
 it("notice, receipt and invoice",()=>{
  const w:any={number:"WO-2026-0001",date:"2026-12-20",inv_no:"ELX-2026-0001",total:305,paid:100,amount:205,wo_cum:205,issue_date:"2026-11-20",due_date:"2026-12-04",notes:""};
  const n=buildWriteOff(S,w,snap,im);out("writeoff-notice",n);expect(n.output()).toContain("WO-2026-0001");expect(n.output()).toContain("WRITTEN OFF");
  const r=buildReceipt(S,{receipt:"RCT-2026-0001",date:"2026-11-21",inv_no:"ELX-2026-0001",amount:100,reference:"WISE123",total:305,paid_to_date:100,wo:205,method:"Wise bank transfer (USD)"},snap,im);out("rcpt-writeoff",r);expect(r.output()).toContain("Amount written off");expect(r.output()).toContain("$0.00 - WRITTEN OFF");
  const v=buildInvoice(S,{...inv,paid:100,wo:205},lines(3),snap,im);out("inv-writeoff",v);expect(v.output()).not.toContain("969879646737281");expect(v.output()).toContain("no further payment is due");
  const p=buildInvoice(S,{...inv,paid:100,wo:100},lines(3),snap,im);expect(p.output()).toContain("969879646737281")})
});
import {buildPayslip} from "./pdf";import {compute,DEFAULT_PARAMS} from "./payroll";
describe("payslip pdf",()=>{it("renders figures",()=>{const r=compute({basic:10000000,allowances:0,bonus:0,overtime:0,otherDed:0,insurance:0,resident:true,exempt:{}},DEFAULT_PARAMS);
 const s={period:"2026-03",status:"Paid",paid_at:"2026-03-31",pay_ref:"MP1",basic_cents:10000000,allowances_cents:0,piece_cents:0,bonus_cents:0,overtime_cents:0,gross_cents:r.gross,nssf_cents:r.nssf,nssf_er_cents:r.nssfEr,shif_cents:r.shif,ahl_cents:r.ahl,ahl_er_cents:r.ahlEr,nita_cents:r.nita,taxable_cents:r.taxable,tax_cents:r.tax,relief_cents:r.relief,paye_cents:r.paye,other_ded_cents:0,net_cents:r.net};
 const d=buildPayslip(S,s,{emp_no:"EMP-2026-0001",full_name:"Alice Wanjiru",job_title:"Operations Assistant",department:"Admin",kra_pin:"A000000000Z"},im);out("payslip",d);const t=d.output();expect(t).toContain("PAYSLIP");expect(t).toContain("70,441.65");expect(t).toContain("19,308.35")})});

import {buildP9} from "./pdf";
describe("P9 and payslip notes (V3.8)",()=>{
 it("builds a landscape P9 with twelve months and a total",()=>{const rows=Array.from({length:12},(_,i)=>({month:"M"+i,cash:1000000,benefits:0,quarters:0,gross:1000000,nssf:100000,shif:27500,ahl:15000,chargeable:857500,tax:100000,personal:240000>100000?100000:240000,insurance:0,paye:0}));
  const total={...rows[0],month:"TOTAL"};const doc=buildP9({business_name:"Elitext",kra_pin:"P000000001A"},{year:2026,employee:{full_name:"Alice",kra_pin:"A123456789B",emp_no:"E1",resident:1},rows,total},im as any);
  expect(doc.getNumberOfPages()).toBe(1);expect(doc.internal.pageSize.getWidth()).toBeGreaterThan(290)});
});
