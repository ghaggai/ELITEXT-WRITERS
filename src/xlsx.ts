/* Minimal, dependency-free .xlsx writer (V3.7). Produces a real Excel workbook: bold header row, frozen header,
   numbers stored as numbers (2 decimals), text as text, auto column widths, one sheet per table.
   The ZIP container uses the "stored" method (no compression), which every Excel version opens. */
import {labelled} from "./money";
export type Sheet={name:string;rows:any[];title?:string;subtitle?:string;ccy?:string;boldRow?:(r:any)=>boolean};

const enc=new TextEncoder();
let T:Uint32Array|null=null;
function crc32(b:Uint8Array){if(!T){T=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;T[n]=c>>>0}}
 let c=0xffffffff;for(let i=0;i<b.length;i++)c=T[(c^b[i])&255]^(c>>>8);return (c^0xffffffff)>>>0}
const u16=(n:number)=>[n&255,(n>>>8)&255],u32=(n:number)=>[n&255,(n>>>8)&255,(n>>>16)&255,(n>>>24)&255];

export function zipStore(files:{name:string;data:Uint8Array}[]):Uint8Array{
 const parts:number[][]=[],central:number[][]=[];let off=0;
 const dt=u16((12<<11)|(1<<5)|1),dd=u16(((2026-1980)<<9)|(1<<5)|1); // 2026-01-01 12:00 (fixed, reproducible)
 for(const f of files){const nm=Array.from(enc.encode(f.name)),c=crc32(f.data),sz=f.data.length;
  const lh=[0x50,0x4b,3,4,...u16(20),...u16(0x0800),...u16(0),...dt,...dd,...u32(c),...u32(sz),...u32(sz),...u16(nm.length),...u16(0),...nm];
  parts.push(lh,Array.from(f.data));
  central.push([0x50,0x4b,1,2,...u16(20),...u16(20),...u16(0x0800),...u16(0),...dt,...dd,...u32(c),...u32(sz),...u32(sz),...u16(nm.length),...u16(0),...u16(0),...u16(0),...u16(0),...u32(0),...u32(off),...nm]);
  off+=lh.length+sz}
 const cd=central.reduce((a,b)=>a+b.length,0);
 const end=[0x50,0x4b,5,6,...u16(0),...u16(0),...u16(files.length),...u16(files.length),...u32(cd),...u32(off),...u16(0)];
 const total=off+cd+end.length,out=new Uint8Array(total);let p=0;for(const a of [...parts,...central,end]){out.set(a,p);p+=a.length}return out}

const esc=(s:string)=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,"");
const colName=(i:number)=>{let s="";for(i++;i>0;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s};
const safeName=(n:string,used:Set<string>)=>{let b=(n||"Sheet").replace(/[\[\]:*?\/\\]/g," ").trim().slice(0,31)||"Sheet",k=b,i=2;while(used.has(k.toLowerCase())){k=b.slice(0,28)+" "+i++}used.add(k.toLowerCase());return k};

function sheetXml(s:Sheet){
 const rows=s.ccy?labelled(s.rows,s.ccy):s.rows,keys=rows.length?Object.keys(rows[0]):[],out:string[]=[];let r=1;
 const cellStr=(c:number,row:number,v:string,st:number)=>`<c r="${colName(c)}${row}" s="${st}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
 const widths=keys.map(k=>Math.max(8,String(k).length+2));
 // money columns (tagged with a currency, or holding cents) show 2 decimals; whole-number columns (days, counts) show none
 const dec=keys.map(k=>/\((KES|USD)\)/.test(k)||rows.some(r=>typeof r[k]==="number"&&!Number.isInteger(r[k])));
 if(s.title){out.push(`<row r="${r}">${cellStr(0,r,s.title,3)}</row>`);r++}
 if(s.subtitle){out.push(`<row r="${r}">${cellStr(0,r,s.subtitle,0)}</row>`);r++}
 if(s.title||s.subtitle)r++;
 const headRow=r;
 if(keys.length){out.push(`<row r="${r}">${keys.map((k,i)=>cellStr(i,r,k,1)).join("")}</row>`);r++}
 for(const row of rows){const bold=s.boldRow?s.boldRow(row):/TOTAL|NET PROFIT|GROSS PROFIT|Closing|Net change/.test(String(row.Account||row.Item||row.Supplier||""));
  out.push(`<row r="${r}">${keys.map((k,i)=>{const v=row[k];
   if(typeof v==="number"&&isFinite(v)){widths[i]=Math.max(widths[i],String(v.toFixed(2)).length+3);return `<c r="${colName(i)}${r}" s="${dec[i]?(bold?4:2):(bold?7:6)}"><v>${v}</v></c>`}
   const t=v==null?"":String(v);widths[i]=Math.min(60,Math.max(widths[i],t.length+2));return t===""?"":cellStr(i,r,t,bold?5:0)}).join("")}</row>`);r++}
 const cols=keys.length?`<cols>${widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join("")}</cols>`:"";
 const pane=keys.length?`<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headRow}" topLeftCell="A${headRow+1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`:"";
 return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${pane}${cols}<sheetData>${out.join("")}</sheetData></worksheet>`}

const STYLES=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00;[Red]-#,##0.00"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF165DA8"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF165DA8"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="3" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

export function buildXlsx(sheets:Sheet[]):Uint8Array{
 if(!sheets.length)sheets=[{name:"Sheet1",rows:[]}];
 const used=new Set<string>(),names=sheets.map(s=>safeName(s.name,used)),X='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
 const files=[
  {name:"[Content_Types].xml",data:enc.encode(`${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`)},
  {name:"_rels/.rels",data:enc.encode(`${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`)},
  {name:"xl/workbook.xml",data:enc.encode(`${X}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n,i)=>`<sheet name="${esc(n)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join("")}</sheets></workbook>`)},
  {name:"xl/_rels/workbook.xml.rels",data:enc.encode(`${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`)},
  {name:"xl/styles.xml",data:enc.encode(STYLES)},
  ...sheets.map((s,i)=>({name:`xl/worksheets/sheet${i+1}.xml`,data:enc.encode(sheetXml(s))}))];
 return zipStore(files)}
