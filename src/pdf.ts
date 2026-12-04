import {jsPDF} from "jspdf";
import {usd,r2,payShow,unitLabel,methodKey,today,kes} from "./calc";
export type Img={d:string;w:number;h:number};
export type Imgs={elx:Img;dng:Img;wise:Img;remitly:Img;mpesa:Img};
type RGB=number[];type Row=[string,string,number?];
type Box={fill:RGB;line:RGB;acc:RGB;logos:Img[];cap:string;rows:Row[];note:string};
const BL:RGB=[22,93,168],OR:RGB=[255,102,0];
const tc=(d:jsPDF,c:RGB)=>d.setTextColor(c[0],c[1],c[2]);
const fc=(d:jsPDF,c:RGB)=>d.setFillColor(c[0],c[1],c[2]);
const dc=(d:jsPDF,c:RGB)=>d.setDrawColor(c[0],c[1],c[2]);
const fit=(d:jsPDF,im:Img,x:number,y:number,h:number)=>{const w=h*im.w/im.h;d.addImage(im.d,"PNG",x,y,w,h,undefined,"FAST");return w};

function head(doc:jsPDF,S:any,im:Imgs,title:string,meta:string[][]){
 fit(doc,im.elx,10,5,36);
 doc.setFont("helvetica","bold").setFontSize(17);tc(doc,BL);doc.text(S.business_name,48,19);
 doc.setFont("helvetica","normal").setFontSize(9).setTextColor(90,90,90).text([`Part of ${S.parent_company}`,S.email,...String(S.address||"").split("\n")].filter(Boolean),48,25);
 doc.setFont("helvetica","bold").setFontSize(22);tc(doc,BL);doc.text(title,198,19,{align:"right"});
 doc.setFontSize(8.5);meta.forEach(([k,v],i)=>{doc.setFont("helvetica","bold").setTextColor(90,90,90).text(k,160,26+i*4.6,{align:"right"});doc.setFont("helvetica","normal").setTextColor(30,30,30).text(String(v),198,26+i*4.6,{align:"right"})});
 dc(doc,BL);doc.setLineWidth(.6).line(12,47,198,47);dc(doc,OR);doc.line(12,47,36,47);doc.setLineWidth(.2);
}
function foot(doc:jsPDF,S:any,im:Imgs){const n=doc.getNumberOfPages();
 for(let p=1;p<=n;p++){doc.setPage(p);doc.setDrawColor(220,220,220).setLineWidth(.2).line(12,268,198,268);fit(doc,im.dng,12,271,16.9);
  doc.setFont("helvetica","normal").setFontSize(8).setTextColor(100,100,100).text([`${S.parent_company}  ·  ${S.website}`,S.email,S.footer||""].filter(Boolean),48,276);doc.text(`Page ${p} of ${n}`,198,284,{align:"right"})}}
function billTo(doc:jsPDF,snap:any,y:number){doc.setFontSize(8).setFont("helvetica","bold").setTextColor(120,120,120).text("BILL TO",12,y);doc.setFontSize(10.5).setTextColor(30,30,30).text(snap.name||"",12,y+5);
 doc.setFont("helvetica","normal").setFontSize(9).setTextColor(70,70,70);
 const bl=[snap.company,...String(snap.address||"").split("\n"),[snap.city,snap.country].filter(Boolean).join(", "),snap.email,snap.tax?"Tax ID: "+snap.tax:""].filter(Boolean);
 doc.text(bl,12,y+10);return y+12+bl.length*4.2+4}

/* ----- payment instructions: Wise (light blue) and Remitly/M-Pesa (light green) ----- */
function boxes(S:any,inv:any,im:Imgs):Box[]{
 const sh=payShow(S.pay_show),out:Box[]=[];
 if(sh.wise)out.push({fill:[234,243,252],line:[188,212,240],acc:[22,93,168],logos:[im.wise],cap:"USD BANK TRANSFER",
  rows:([["Account holder",S.bank_holder],["Bank",S.bank_name],["Account number",S.bank_account,1],["Routing number",S.bank_routing],["SWIFT/BIC",S.bank_swift]] as Row[]).filter(r=>r[1]),
  note:`Send in USD. Please quote ${inv.number} as the payment reference.`});
 if(sh.remitly)out.push({fill:[232,246,236],line:[176,220,188],acc:[26,122,52],logos:[im.remitly,im.mpesa],cap:"MOBILE MONEY",
  rows:([["Send via","Remitly"],["Deliver to","M-Pesa (mobile money)"],["M-Pesa number",S.remitly_phone,1],["Recipient name",S.remitly_name],["Country",S.remitly_country||"Kenya"]] as Row[]).filter(r=>r[1]),
  note:`Send the invoice amount in USD. After paying, please email your Remitly transaction number to ${S.email}.`});
 return out}
const cols=(w:number)=>w>120?2:1;
function boxH(doc:jsPDF,b:Box,w:number){const per=Math.ceil(b.rows.length/cols(w));doc.setFont("helvetica","normal").setFontSize(7.5);return 19+per*6.4+2+doc.splitTextToSize(b.note,w-10).length*3.5+3}
function drawBox(doc:jsPDF,b:Box,x:number,y:number,w:number,h:number){
 fc(doc,b.fill);dc(doc,b.line);doc.setLineWidth(.3).roundedRect(x,y,w,h,2.5,2.5,"FD");
 let lx=x+5;for(const l of b.logos)lx+=fit(doc,l,lx,y+3.5,6.4)+2;
 doc.setFont("helvetica","bold").setFontSize(6.5);tc(doc,b.acc);if(x+w-5-lx>doc.getTextWidth(b.cap)+4)doc.text(b.cap,x+w-5,y+7.8,{align:"right"});
 dc(doc,b.line);doc.setLineWidth(.3).line(x+5,y+13,x+w-5,y+13);
 const c=cols(w),per=Math.ceil(b.rows.length/c),cw=(w-10)/c;
 b.rows.forEach((r,i)=>{const rx=x+5+Math.floor(i/per)*cw,ry=y+19.5+(i%per)*6.4;
  doc.setFont("helvetica","normal").setFontSize(7.5).setTextColor(105,115,125).text(r[0],rx,ry);
  doc.setFont("helvetica",r[2]?"bold":"normal").setFontSize(r[2]?9.5:8.5);if(r[2])tc(doc,b.acc);else doc.setTextColor(30,30,30);doc.text(String(r[1]),rx+(c===1?29:27),ry)});
 doc.setFont("helvetica","normal").setFontSize(7.5).setTextColor(85,95,105).text(doc.splitTextToSize(b.note,w-10),x+5,y+19.5+(per-1)*6.4+6)}
function paySection(doc:jsPDF,S:any,inv:any,im:Imgs,y:number){
 const bx=boxes(S,inv,im);
 if(!bx.length){doc.setFont("helvetica","bold").setFontSize(9);tc(doc,[180,60,0]);doc.text("All payments must be made in USD.",12,y+2);return y+8}
 const w=bx.length===2?91:186,h=Math.max(...bx.map(b=>boxH(doc,b,w)));
 if(y+h+12>264){doc.addPage();y=20}
 doc.setFont("helvetica","bold").setFontSize(10);tc(doc,BL);doc.text("HOW TO PAY",12,y+2);
 doc.setFont("helvetica","normal").setFontSize(8).setTextColor(110,110,110).text(bx.length===2?"Choose either option. All amounts are in USD.":"All amounts are in USD.",198,y+2,{align:"right"});
 bx.forEach((b,i)=>drawBox(doc,b,12+i*95,y+6,w,h));return y+6+h+5}

export function buildInvoice(S:any,inv:any,items:any[],snap:any,im:Imgs){
 const doc=new jsPDF({unit:"mm",format:"a4"});
 const meta=[["Invoice No.",inv.number],["Issue date",inv.issue_date],["Due date",inv.due_date]];if(inv.reference)meta.push(["Project",inv.reference]);if(inv.po)meta.push(["PO ref.",inv.po]);
 head(doc,S,im,"INVOICE",meta);
 let y=billTo(doc,snap,55);
 const th=()=>{fc(doc,BL);doc.rect(12,y,186,8,"F");doc.setTextColor(255,255,255).setFont("helvetica","bold").setFontSize(9);doc.text("Service",15,y+5.5);doc.text("Qty",114,y+5.5,{align:"right"});doc.text("Rate (USD)",140,y+5.5,{align:"right"});doc.text("Disc.",160,y+5.5,{align:"right"});doc.text("Total (USD)",195,y+5.5,{align:"right"});y+=8};
 th();
 for(const it of items){const detail=[it.description||"",it.word_count!=null?`${Number(it.word_count).toLocaleString("en-US")} billable words (title page and references excluded; 275 words per page)`: ""].filter(Boolean).join("\n");const dl:string[]=detail?doc.splitTextToSize(detail,92):[],h=8+dl.length*4;
  if(y+h>250){doc.addPage();y=18;th()}
  doc.setTextColor(30,30,30).setFont("helvetica","bold").setFontSize(9).text(it.service_name,15,y+5);
  doc.setFont("helvetica","normal").text(`${it.qty} ${unitLabel(it.qty,it.unit)}`,114,y+5,{align:"right"});doc.text(usd(it.rate),140,y+5,{align:"right"});doc.text(it.discount_pct?it.discount_pct+"%":"-",160,y+5,{align:"right"});doc.text(usd(it.total),195,y+5,{align:"right"});
  if(dl.length)doc.setFontSize(8).setTextColor(110,110,110).text(dl,15,y+9);
  y+=h;doc.setDrawColor(235,235,235).setLineWidth(.2).line(12,y-1,198,y-1)}
 if(y>215){doc.addPage();y=20}
 y+=4;const row=(k:string,v:string,b=false)=>{doc.setFont("helvetica",b?"bold":"normal").setFontSize(b?11:9);if(b)tc(doc,BL);else doc.setTextColor(60,60,60);doc.text(k,150,y,{align:"right"});doc.text(v,195,y,{align:"right"});y+=b?8:5.5};
 row("Subtotal",usd(inv.subtotal));if(inv.discount>0)row("Discount","-"+usd(inv.discount));
 if(inv.tax_rate>0)row(`Commercial price uplift (${inv.tax_rate}%)`,usd(r2(inv.total-(inv.subtotal-inv.discount))));
 row("TOTAL DUE (USD)",usd(inv.total),true);
 const wo=+inv.wo||0,bal=r2(inv.total-inv.paid-wo),wof=wo>0&&bal<=0.004;
 if(inv.paid>0||wo>0){if(inv.paid>0)row("Paid to date","-"+usd(inv.paid));if(wo>0)row("Written off","-"+usd(wo));row("Balance due (USD)",usd(Math.max(0,bal)),true)}
 if(wof){doc.setFont("helvetica","bold").setFontSize(10);tc(doc,[167,101,0]);doc.text("WRITTEN OFF - no further payment is due on this invoice.",12,y+5);y+=11}else y=paySection(doc,S,inv,im,y+3);
 doc.setFont("helvetica","normal").setFontSize(9).setTextColor(70,70,70);
 if(inv.instructions){const t=doc.splitTextToSize("Notes: "+inv.instructions,186);if(y+t.length*4>262){doc.addPage();y=20}doc.text(t,12,y);y+=t.length*4+3}
 if(y>260){doc.addPage();y=20}
 doc.setFont("helvetica","bold").setFontSize(9.5);tc(doc,BL);doc.text(`Thank you for choosing ${S.business_name}. We truly appreciate your business.`,12,y+2);
 foot(doc,S,im);return doc}
export function buildReceipt(S:any,r:any,snap:any,im:Imgs){
 const doc=new jsPDF({unit:"mm",format:"a4"});
 head(doc,S,im,"RECEIPT",[["Receipt No.",r.receipt],["Payment date",r.date],["Invoice",r.inv_no]]);
 let y=billTo(doc,snap,55)+4;const rem=methodKey(r.method)==="remitly";
 const wo=+r.wo||0,rb=Math.max(0,r2(r.total-r.paid_to_date-wo)),wof=wo>0&&rb<=0.004;
 fc(doc,rem?[232,246,236]:[234,243,252]);doc.roundedRect(12,y,186,30,2.5,2.5,"F");
 let lx=16;for(const l of rem?[im.remitly,im.mpesa]:[im.wise])lx+=fit(doc,l,lx,y+3.5,6.4)+2;
 doc.setFont("helvetica","normal").setFontSize(10).setTextColor(60,60,60).text("Amount received (USD)",16,y+19);
 doc.setFont("helvetica","bold").setFontSize(22);tc(doc,rem?[26,122,52]:BL);doc.text(usd(r.amount),194,y+21,{align:"right"});
 if(wof){fc(doc,[255,236,200]);doc.roundedRect(150,y+3.5,44,7,3.5,3.5,"F");doc.setFont("helvetica","bold").setFontSize(7.5);tc(doc,[167,101,0]);doc.text("WRITTEN OFF",172,y+8.4,{align:"center"})}
 y+=40;
 const rows=[["Payment method",r.method||"Wise bank transfer (USD)"],[rem?"Remitly transaction no.":"Wise transaction ref.",r.reference||"-"],["Related invoice",r.inv_no],["Invoice total",usd(r.total)]];if(wo>0)rows.push(["Amount written off",usd(wo)]);rows.push(["Remaining balance",wof?"$0.00 - WRITTEN OFF":usd(rb)]);
 if(rem&&S.remitly_phone)rows.splice(1,0,["Delivered to",`M-Pesa ${S.remitly_phone}`]);
 if(r.overpay)rows.push(["Note","Overpayment - flagged for review"]);
 rows.forEach(([k,v])=>{doc.setFont("helvetica","bold").setFontSize(10).setTextColor(90,90,90).text(k,14,y);doc.setFont("helvetica","normal").setTextColor(20,20,20).text(String(v),80,y);doc.setDrawColor(235,235,235).line(12,y+2.5,198,y+2.5);y+=8});
 doc.setFont("helvetica","bold");tc(doc,BL);doc.text(`Thank you for your payment. - ${S.business_name}`,12,y+8);
 if(wof){doc.setFont("helvetica","normal").setFontSize(9);tc(doc,[167,101,0]);doc.text("This invoice has been closed by write-off. No further payment is due.",12,y+14)}
 foot(doc,S,im);return doc}
export function buildTable(title:string,rows:any[],ccy="USD"){
 const doc=new jsPDF({unit:"mm",format:"a4",orientation:"landscape"});doc.setFont("helvetica","bold").setFontSize(14);tc(doc,BL);doc.text(title+(ccy?" ("+ccy+")":""),12,16);
 if(!rows.length){doc.setFontSize(10).text("No data for this period.",12,26);return doc}
 const k=Object.keys(rows[0]),w=273/k.length;let y=26;
 const hd=()=>{doc.setFontSize(8).setFont("helvetica","bold").setTextColor(60,60,60);k.forEach((c,i)=>doc.text(c,12+i*w,y));y+=5};hd();
 doc.setFont("helvetica","normal");for(const r of rows){if(y>195){doc.addPage();y=14;hd();doc.setFont("helvetica","normal")}
  k.forEach((c,i)=>{const v=r[c];doc.text((typeof v==="number"?v.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}):String(v??"")).slice(0,Math.floor(w/1.9)),12+i*w,y)});y+=5}
 doc.setFontSize(7).setTextColor(130,130,130).text(`Generated ${today()} - Elitext Writers, part of Donga Marketing LTD - dongamarketing.co.ke`,12,205);return doc}
export function buildWriteOff(S:any,w:any,snap:any,im:Imgs){
 const doc=new jsPDF({unit:"mm",format:"a4"});const amber:RGB=[167,101,0];
 head(doc,S,im,"WRITE-OFF",[["Notice No.",w.number],["Date",w.date],["Invoice",w.inv_no]]);
 let y=billTo(doc,snap,55)+4;const rb=Math.max(0,r2(w.total-w.paid-w.wo_cum)),full=rb<=0.004;
 fc(doc,[255,247,230]);doc.roundedRect(12,y,186,30,2.5,2.5,"F");
 fc(doc,[255,236,200]);doc.roundedRect(16,y+3.5,38,7,3.5,3.5,"F");doc.setFont("helvetica","bold").setFontSize(7.5);tc(doc,amber);doc.text(full?"WRITTEN OFF":"PARTIAL WRITE-OFF",35,y+8.4,{align:"center"});
 doc.setFont("helvetica","normal").setFontSize(10).setTextColor(60,60,60).text("Amount written off (USD)",16,y+22);
 doc.setFont("helvetica","bold").setFontSize(22);tc(doc,amber);doc.text(usd(w.amount),194,y+21,{align:"right"});y+=40;
 const rows=[["Invoice",w.inv_no],["Invoice date",w.issue_date],["Due date",w.due_date],["Invoice total",usd(w.total)],["Paid to date",usd(w.paid)],["Amount written off",usd(w.amount)],["Balance after write-off",full?"$0.00 - WRITTEN OFF":usd(rb)]];
 rows.forEach(([k,v])=>{doc.setFont("helvetica","bold").setFontSize(10).setTextColor(90,90,90).text(k,14,y);doc.setFont("helvetica","normal").setTextColor(20,20,20).text(String(v),80,y);doc.setDrawColor(235,235,235).line(12,y+2.5,198,y+2.5);y+=8});
 y+=4;doc.setFont("helvetica","normal").setFontSize(9.5).setTextColor(70,70,70);
 const msg=doc.splitTextToSize(w.notes||(full?"The outstanding balance on this invoice has been written off and is no longer payable.":"Part of the outstanding balance on this invoice has been written off. The remaining balance is still payable."),186);doc.text(msg,12,y);y+=msg.length*4.5+4;
 doc.setFont("helvetica","bold");tc(doc,BL);doc.text(`Thank you for your business. - ${S.business_name}`,12,y+4);
 foot(doc,S,im);return doc}
export function buildPayslip(S:any,s:any,e:any,im:Imgs){
 const doc=new jsPDF({unit:"mm",format:"a4"});head(doc,S,im,"PAYSLIP",[["Pay period",s.period],["Employee no.",e.emp_no],["Status",s.status==="Paid"?"Paid "+s.paid_at:"Unpaid"]]);
 let y=55;doc.setFont("helvetica","bold").setFontSize(8).setTextColor(120,120,120).text("EMPLOYEE",12,y);doc.setFontSize(11).setTextColor(30,30,30).text(e.full_name,12,y+5.5);
 doc.setFont("helvetica","normal").setFontSize(9).setTextColor(70,70,70).text([[e.job_title,e.department].filter(Boolean).join(" · "),e.kra_pin?"KRA PIN: "+e.kra_pin:"",e.nssf_no?"NSSF no.: "+e.nssf_no:"",e.shif_no?"SHIF no.: "+e.shif_no:""].filter(Boolean),12,y+10.5);y+=30;
 const col=(x0:number,title:string,rows:string[][],total:string[])=>{let yy=y;fc(doc,BL);doc.rect(x0,yy,90,7,"F");doc.setFont("helvetica","bold").setFontSize(9).setTextColor(255,255,255).text(title,x0+3,yy+5);yy+=7;
  rows.filter(r=>r[2]!=="0").forEach(r=>{doc.setFont("helvetica","normal").setFontSize(9).setTextColor(40,40,40).text(r[0],x0+3,yy+5.5);doc.text(r[1],x0+87,yy+5.5,{align:"right"});doc.setDrawColor(235,235,235).line(x0,yy+8,x0+90,yy+8);yy+=8});
  doc.setFont("helvetica","bold");doc.setFillColor(243,247,252);doc.rect(x0,yy,90,8,"F");doc.setTextColor(BL[0],BL[1],BL[2]).text(total[0],x0+3,yy+5.5);doc.text(total[1],x0+87,yy+5.5,{align:"right"});return yy+8};
 const R=(l:string,c:number)=>[l,kes(c),String(c)];
 const a=col(12,"EARNINGS",[R("Basic salary",s.basic_cents),R("Allowances",s.allowances_cents),R("Per-page writer pay",s.piece_cents),R("Bonus",s.bonus_cents),R("Overtime",s.overtime_cents)],["GROSS PAY",kes(s.gross_cents)]);
 const ded=s.nssf_cents+s.shif_cents+s.ahl_cents+s.paye_cents+s.other_ded_cents;
 const b=col(108,"DEDUCTIONS",[R("NSSF (pension)",s.nssf_cents),R("SHIF (health)",s.shif_cents),R("Affordable Housing Levy",s.ahl_cents),R("PAYE",s.paye_cents),R("Other deductions",s.other_ded_cents)],["TOTAL DEDUCTIONS",kes(ded)]);
 y=Math.max(a,b)+8;fc(doc,[234,243,252]);doc.roundedRect(12,y,186,22,2.5,2.5,"F");doc.setFont("helvetica","normal").setFontSize(10).setTextColor(60,60,60).text("NET PAY",18,y+13);doc.setFont("helvetica","bold").setFontSize(20);tc(doc,BL);doc.text(kes(s.net_cents),192,y+14,{align:"right"});y+=30;
 doc.setFont("helvetica","normal").setFontSize(8.5).setTextColor(110,110,110).text([`Taxable pay ${kes(s.taxable_cents)} · Tax before relief ${kes(s.tax_cents)} · Reliefs ${kes(s.relief_cents)}`,`Employer contributions (not deducted from you): NSSF ${kes(s.nssf_er_cents)} · Housing levy ${kes(s.ahl_er_cents)} · NITA ${kes(s.nita_cents)}`,s.days_paid!=null&&s.days_basis&&s.days_paid<s.days_basis?`Pay is for ${s.days_paid} of ${s.days_basis} days in the month.`:"",s.proration_note||"",s.pay_ref?`Payment reference: ${s.pay_ref}`:""].filter(Boolean),12,y,{maxWidth:186});
 foot(doc,S,im);return doc}

const kk=(c:number)=>kes(c);
export function buildWhtCertificate(S:any,c:any,d:any,im:Imgs){
 const doc=new jsPDF({unit:"mm",format:"a4"});head(doc,S,im,"WITHHOLDING TAX CERTIFICATE",[["Certificate no.",c.number],["Period",d.period],["Issued",(c.issued_at||today()).slice(0,10)]]);
 let y=56;const box=(t:string,lines:string[],x0:number)=>{doc.setFont("helvetica","bold").setFontSize(8).setTextColor(120,120,120).text(t,x0,y);doc.setFont("helvetica","bold").setFontSize(11).setTextColor(30,30,30).text(lines[0],x0,y+5.5);doc.setFont("helvetica","normal").setFontSize(9).setTextColor(70,70,70).text(lines.slice(1).filter(Boolean),x0,y+10.5)};
 box("WITHHOLDING AGENT (PAYER)",[S.business_name,`Part of ${S.parent_company}`,S.kra_pin?"KRA PIN: "+S.kra_pin:"KRA PIN: ____________"],12);box("PAYEE (WRITER)",[d.writer.full_name,"KRA PIN: "+(d.writer.kra_pin||"-"),d.writer.classification||""],110);y+=26;
 fc(doc,BL);doc.rect(12,y,186,7,"F");doc.setFont("helvetica","bold").setFontSize(8.5).setTextColor(255,255,255);[["Date",14],["Order",44],["Reference",78]].forEach(([t,xx]:any)=>doc.text(t,xx,y+4.8));[["Gross (KES)",138],["Tax withheld (KES)",166],["Net paid (KES)",196]].forEach(([t,xx]:any)=>doc.text(t,xx,y+4.8,{align:"right"}));y+=7;
 doc.setFont("helvetica","normal").setFontSize(8.5).setTextColor(40,40,40);
 for(const r of d.rows){doc.text(String(r.paid_at||""),14,y+5);doc.text(String(r.order_no),44,y+5);doc.text(String(r.pay_ref||"").slice(0,22),78,y+5);doc.text(kk(r.gross).replace("KES ",""),138,y+5,{align:"right"});doc.text(kk(r.wht).replace("KES ",""),166,y+5,{align:"right"});doc.text(kk(r.gross-r.wht).replace("KES ",""),196,y+5,{align:"right"});doc.setDrawColor(235,235,235).line(12,y+7,198,y+7);y+=7}
 fc(doc,[243,247,252]);doc.rect(12,y,186,8,"F");doc.setFont("helvetica","bold").setTextColor(BL[0],BL[1],BL[2]).text("TOTAL",14,y+5.4);doc.text(kk(d.gross).replace("KES ",""),138,y+5.4,{align:"right"});doc.text(kk(d.wht).replace("KES ",""),166,y+5.4,{align:"right"});doc.text(kk(d.net).replace("KES ",""),196,y+5.4,{align:"right"});y+=16;
 doc.setFont("helvetica","normal").setFontSize(9).setTextColor(70,70,70).text([`Effective withholding rate this month: ${d.rate}% of gross.`,"This certificate confirms that the tax shown above was withheld from the payee and is held for payment to the Kenya Revenue Authority.","The payee may use it to claim credit for the tax withheld. All amounts are in Kenya shillings (KES)."],12,y,{maxWidth:186});
 doc.setDrawColor(150,150,150).line(12,y+34,80,y+34);doc.setFontSize(8).text("Authorised signature",12,y+38);foot(doc,S,im);return doc}
export function buildEarningsStatement(S:any,d:any,im:Imgs){
 const doc=new jsPDF({unit:"mm",format:"a4"});head(doc,S,im,"EARNINGS STATEMENT",[["Writer",d.writer.full_name],["From",d.from],["To",d.to]]);let y=55;
 const tile=(l:string,v:string,x0:number)=>{fc(doc,[243,247,252]);doc.roundedRect(x0,y,43,15,2,2,"F");doc.setFont("helvetica","normal").setFontSize(7.5).setTextColor(100,100,100).text(l,x0+3,y+5);doc.setFont("helvetica","bold").setFontSize(10).setTextColor(BL[0],BL[1],BL[2]).text(v,x0+3,y+11.5)};
 tile("Earned (approved)",kk(d.earned),12);tile("Paid",kk(d.paid),58);tile("Tax withheld",kk(d.withheld),104);tile("Approved, unpaid",kk(d.approvedUnpaid),150);y+=21;
 fc(doc,BL);doc.rect(12,y,186,7,"F");doc.setFont("helvetica","bold").setFontSize(8).setTextColor(255,255,255);doc.text("Order",14,y+4.8);doc.text("Pages",86,y+4.8,{align:"right"});doc.text("Rate",104,y+4.8,{align:"right"});doc.text("Total",126,y+4.8,{align:"right"});doc.text("Tax",146,y+4.8,{align:"right"});doc.text("Status",150,y+4.8);doc.text("Paid / ref",174,y+4.8);y+=7;
 doc.setFont("helvetica","normal").setFontSize(8).setTextColor(40,40,40);
 for(const r of d.rows){if(y>255){doc.addPage();y=20}doc.text(`${r.order_no} ${String(r.title||"").slice(0,26)}`,14,y+5);doc.text(String(r.pages),86,y+5,{align:"right"});doc.text(kk(r.rate_cents).replace("KES ",""),104,y+5,{align:"right"});doc.text(kk(r.gross_cents+r.bonus_cents).replace("KES ",""),126,y+5,{align:"right"});doc.text(kk(r.wht_cents).replace("KES ",""),146,y+5,{align:"right"});doc.text(String(r.status).replace("Pending approval","Pending"),150,y+5);doc.text(`${r.paid_at||""} ${String(r.pay_ref||"").slice(0,12)}`.trim(),174,y+5);doc.setDrawColor(235,235,235).line(12,y+7,198,y+7);y+=7}
 if(!d.rows.length)doc.text("No earnings in this period.",14,y+6);y+=14;if(y>250){doc.addPage();y=20}
 doc.setFont("helvetica","bold").setFontSize(10).setTextColor(BL[0],BL[1],BL[2]).text(`Net paid to you in this period: ${kk(d.netPaid)}`,12,y);doc.setFont("helvetica","normal").setFontSize(8.5).setTextColor(100,100,100).text(`Awaiting approval: ${kk(d.pending)}. All amounts are in Kenya shillings (KES). Totals count only approved and paid work.`,12,y+6,{maxWidth:186});
 foot(doc,S,im);return doc}

export function buildP9(S:any,d:any,im:Imgs){
 const doc=new jsPDF({unit:"mm",format:"a4",orientation:"landscape"});const W=297;
 fc(doc,BL);doc.rect(0,0,W,22,"F");doc.setTextColor(255,255,255).setFont("helvetica","bold").setFontSize(15).text("TAX DEDUCTION CARD (P9)",12,13);doc.setFont("helvetica","normal").setFontSize(9).text(`Year of income ${d.year}`,W-12,13,{align:"right"});
 doc.setTextColor(40,40,40).setFontSize(9).setFont("helvetica","bold").text("Employer",12,30);doc.setFont("helvetica","normal").text([S.business_name||"",S.kra_pin?"Employer PIN: "+S.kra_pin:"Employer PIN: ____________"],12,35);
 doc.setFont("helvetica","bold").text("Employee",110,30);doc.setFont("helvetica","normal").text([d.employee.full_name,"Employee PIN: "+(d.employee.kra_pin||"____________"),`Employee no. ${d.employee.emp_no}${d.employee.resident?"":" (non-resident)"}`],110,35);
 const cols:[string,string,number][]=[["Month","month",12],["Cash pay (A)","cash",34],["Non-cash benefits (B)","benefits",56],["Value of quarters (C)","quarters",78],["Total gross pay (D)","gross",100],["NSSF contribution (E)","nssf",122],["SHIF","shif",144],["Housing levy","ahl",164],["Chargeable pay (H)","chargeable",186],["Tax charged (J)","tax",210],["Personal relief (K)","personal",232],["Insurance relief (L)","insurance",254],["PAYE tax (M)","paye",276]];
 let y=52;fc(doc,BL);doc.rect(10,y,W-20,9,"F");doc.setTextColor(255,255,255).setFont("helvetica","bold").setFontSize(7);cols.forEach(([t,k,x0])=>doc.text(t,k==="month"?x0:x0+19,y+5.5,k==="month"?undefined:{align:"right"},0));y+=9;
 doc.setFont("helvetica","normal").setFontSize(8).setTextColor(40,40,40);const num=(c:number)=>(c/100).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
 for(const r of [...d.rows,d.total]){const tot=r===d.total;if(tot){fc(doc,[243,247,252]);doc.rect(10,y,W-20,7,"F");doc.setFont("helvetica","bold").setTextColor(BL[0],BL[1],BL[2])}
  cols.forEach(([t,k,x0])=>doc.text(k==="month"?String(r.month):num(r[k]),k==="month"?x0:x0+19,y+5,k==="month"?undefined:{align:"right"},0));doc.setDrawColor(235,235,235).line(10,y+7,W-10,y+7);y+=7}
 doc.setFont("helvetica","normal").setFontSize(8).setTextColor(100,100,100).text(["All amounts in Kenya shillings (KES). Cash pay (A) is basic salary plus allowances, per-page pay, bonus and overtime. Non-cash benefits and value of quarters are not tracked by this system (zero).","The housing levy and SHIF are deducted before the chargeable pay, as in the payroll calculation. This card mirrors the P9 layout; check it against the current KRA form before filing."],12,y+8,{maxWidth:W-24});
 doc.setDrawColor(150,150,150).line(12,y+28,90,y+28);doc.text("Employer's signature and stamp",12,y+32);foot(doc,S,im);return doc}


function proposalSection(doc:jsPDF,title:string,value:string,y:number){
 if(!value||!String(value).trim())return y;
 const lines=doc.splitTextToSize(String(value),186),h=7+lines.length*4.2;
 if(y+h>260){doc.addPage();y=20}
 doc.setFont("helvetica","bold").setFontSize(10);tc(doc,BL);doc.text(title,12,y);
 doc.setFont("helvetica","normal").setFontSize(9).setTextColor(55,65,80).text(lines,12,y+5);
 return y+5+lines.length*4.2+4;
}
function proposalItems(doc:jsPDF,items:any[],y:number){
 const header=()=>{fc(doc,BL);doc.rect(12,y,186,8,"F");doc.setFont("helvetica","bold").setFontSize(8.5).setTextColor(255,255,255);doc.text("Description",15,y+5.5);doc.text("Qty",125,y+5.5,{align:"right"});doc.text("Rate (USD)",148,y+5.5,{align:"right"});doc.text("Disc.",172,y+5.5,{align:"right"});doc.text("Total (USD)",195,y+5.5,{align:"right"});y+=8};
 header();
 for(const item of items){
  const lines=doc.splitTextToSize(String(item.description||""),98),h=Math.max(8,lines.length*4+4);
  if(y+h>255){doc.addPage();y=20;header()}
  doc.setFont("helvetica","normal").setFontSize(8.5).setTextColor(35,45,60).text(lines,15,y+5);
  doc.text(String(item.qty)+" "+String(item.unit||"unit"),125,y+5,{align:"right"});
  doc.text(usd(item.rate_usd),148,y+5,{align:"right"});
  doc.text(String(Number(item.discount_pct||0))+"%",172,y+5,{align:"right"});
  doc.text(usd(item.total_usd),195,y+5,{align:"right"});
  y+=h;doc.setDrawColor(235,235,235).setLineWidth(.2).line(12,y-1,198,y-1);
 }
 return y+3;
}
function proposalTotals(doc:jsPDF,p:any,y:number){
 if(y>245){doc.addPage();y=20}
 const rows:[string,string,boolean][]=[
  ["Subtotal",usd(p.subtotal_usd||0),false],
  ["Discount","-"+usd(p.discount_usd||0),false],
  ["Tax ("+Number(p.tax_rate||0)+"%)",usd(Math.max(0,(Number(p.subtotal_usd||0)-Number(p.discount_usd||0))*Number(p.tax_rate||0)/100)),false],
  ["TOTAL (USD)",usd(p.amount_usd||0),true],
 ];
 for(const [label,value,bold] of rows){
  doc.setFont("helvetica",bold?"bold":"normal").setFontSize(bold?11:9);
  if(bold)tc(doc,BL);else doc.setTextColor(65,75,90);
  doc.text(label,150,y,{align:"right"});doc.text(value,195,y,{align:"right"});y+=bold?8:5.5;
 }
 return y+3;
}
export function buildProposal(S:any,p:any,items:any[],snap:any,im:Imgs){
 const doc=new jsPDF({unit:"mm",format:"a4"});
 const title=p.kind==="Quotation"?"QUOTATION":"PROPOSAL";
 const meta:[string,string][]=[["Reference",String(p.reference||"")],["Date",String(p.created_at||today()).slice(0,10)]];
 if(p.valid_until)meta.push(["Valid until",p.valid_until]);
 head(doc,S,im,title,meta);
 let y=billTo(doc,snap,55)+2;
 doc.setFont("helvetica","bold").setFontSize(15);tc(doc,BL);doc.text(p.title||title,12,y);y+=9;
 y=proposalSection(doc,"OVERVIEW",p.overview,y);
 y=proposalSection(doc,"SCOPE OF WORK",p.scope,y);
 y=proposalSection(doc,"DELIVERABLES",p.deliverables,y);
 y=proposalSection(doc,"TIMELINE",p.timeline,y);
 if(items.length){if(y>235){doc.addPage();y=20}doc.setFont("helvetica","bold").setFontSize(10);tc(doc,BL);doc.text("PRICING",12,y);y+=4;y=proposalItems(doc,items,y)}
 y=proposalTotals(doc,p,y);
 y=proposalSection(doc,"PAYMENT TERMS",p.payment_terms,y);
 y=proposalSection(doc,"TERMS AND CONDITIONS",p.terms,y);
 if(p.valid_until)y=proposalSection(doc,"VALIDITY","This quotation / proposal is valid until "+p.valid_until+".",y);
 if(y>260){doc.addPage();y=20}
 doc.setFont("helvetica","bold").setFontSize(9.5);tc(doc,BL);doc.text("We look forward to working with you.",12,y+2);
 foot(doc,S,im);return doc;
}
export function buildAgreement(S:any,p:any,items:any[],snap:any,im:Imgs){
 const doc=new jsPDF({unit:"mm",format:"a4"});
 const meta:[string,string][]=[["Agreement",String(p.reference||"")],["Effective",String(p.effective_date||"To be agreed")]];
 if(p.end_date)meta.push(["End date",p.end_date]);
 head(doc,S,im,"SERVICE AGREEMENT",meta);
 let y=billTo(doc,snap,55)+2;
 doc.setFont("helvetica","bold").setFontSize(15);tc(doc,BL);doc.text(p.title||"Service Agreement",12,y);y+=10;
 y=proposalSection(doc,"1. PARTIES AND PURPOSE",p.overview||"This agreement records the services to be provided by "+S.business_name+" to the client named above.",y);
 y=proposalSection(doc,"2. SCOPE OF SERVICES",p.scope,y);
 y=proposalSection(doc,"3. DELIVERABLES",p.deliverables,y);
 y=proposalSection(doc,"4. TIMELINE",p.timeline,y);
 if(items.length){if(y>235){doc.addPage();y=20}doc.setFont("helvetica","bold").setFontSize(10);tc(doc,BL);doc.text("5. FEES AND SERVICES",12,y);y+=4;y=proposalItems(doc,items,y)}
 y=proposalTotals(doc,p,y);
 y=proposalSection(doc,"6. PAYMENT TERMS",p.payment_terms,y);
 y=proposalSection(doc,"7. TERMS AND CONDITIONS",p.terms,y);
 const term="This agreement takes effect on "+(p.effective_date||"the date of acceptance")+(p.end_date?" and continues until "+p.end_date:" until the services are completed or the agreement is terminated under the terms above")+".";
 y=proposalSection(doc,"8. TERM",term,y);
 if(y>225){doc.addPage();y=20}else y+=6;
 doc.setFont("helvetica","bold").setFontSize(10);tc(doc,BL);doc.text("ACCEPTANCE AND SIGNATURES",12,y);y+=9;
 const sign=(x:number,label:string)=>{doc.setDrawColor(120,130,145).setLineWidth(.3).line(x,y+22,x+82,y+22);doc.setFont("helvetica","bold").setFontSize(8.5).setTextColor(45,55,70).text(label,x,y+28);doc.setFont("helvetica","normal").setFontSize(8).setTextColor(90,100,115).text("Name: __________________________",x,y+35);doc.text("Date: ___________________________",x,y+42)};
 sign(12,"For "+S.business_name);sign(112,"For the client");
 doc.setFont("helvetica","italic").setFontSize(7.5).setTextColor(120,120,120).text("This PDF is a draft until signed by both parties. Electronic signatures are not collected by this system.",12,258,{maxWidth:186});
 foot(doc,S,im);return doc;
}
