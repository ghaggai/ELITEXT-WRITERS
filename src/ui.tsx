/* Small shared UI pieces for the V3.7 screens. */
import {useEffect,useState} from "react";
import * as L from "./lib";
import {useC} from "./ctx";
import {labelled} from "./money";
export function useQ(sql:string,a:any[]=[]){const {tick}=useC();const [r,setR]=useState<any[]>([]);useEffect(()=>{let ok=true;L.q(sql,a).then(x=>{if(ok)setR(x)}).catch(console.error);return()=>{ok=false}},[sql,JSON.stringify(a),tick]);return r}
export const A=(p:string)=>L.allowed(p);
export const I=({l,o,k,set,t="text",...r}:any)=><label className="f">{l}<input type={t} value={o[k]??""} onChange={e=>set({...o,[k]:e.target.value})} {...r}/></label>;
export const Sel=({l,o,k,set,opts}:any)=><label className="f">{l}<select value={o[k]??""} onChange={e=>set({...o,[k]:e.target.value})}>{opts.map((v:any)=>Array.isArray(v)?<option key={v[0]} value={v[0]}>{v[1]}</option>:<option key={v}>{v}</option>)}</select></label>;
export const Ta=({l,o,k,set}:any)=><label className="f">{l}<textarea rows={3} value={o[k]??""} onChange={e=>set({...o,[k]:e.target.value})}/></label>;
export const Tabs=({tabs,tab,set}:{tabs:string[];tab:string;set:(t:string)=>void})=><>{tabs.map(t=><button key={t} className={"btn s sm"+(tab===t?" sel":"")} onClick={()=>set(t)}>{t}</button>)}</>;
export const fmtN=(v:any)=>typeof v==="number"?v.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}):v;
/** Table for report rows. Money columns always show their currency in the heading, so no figure is ever bare. */
export function Grid({rows,ccy}:{rows:any[];ccy?:string}){if(!rows.length)return <p className="mut">No data for this selection.</p>;const rr=ccy?labelled(rows,ccy):rows,k=Object.keys(rr[0]);
 return <div style={{overflowX:"auto"}}><table><thead><tr>{k.map(c=><th key={c} className={typeof rr[0][c]==="number"?"r":""}>{c}</th>)}</tr></thead><tbody>{rr.map((r,i)=><tr key={i} style={{fontWeight:/^TOTAL|NET PROFIT|GROSS PROFIT|Closing|Net change|^Total /.test(String(r.Account||r.Item||r.Supplier||r.Writer||r.Asset||""))?700:400}}>{k.map(c=><td key={c} className={typeof r[c]==="number"?"r":""}>{fmtN(r[c])}</td>)}</tr>)}</tbody></table></div>}
export const run=(fn:()=>Promise<any>,after?:()=>void)=>async()=>{try{await fn();after?.()}catch(e){L.note(e)}};
export const readFileText=(f:File)=>new Promise<string>((res,rej)=>{const r=new FileReader();r.onload=()=>res(String(r.result));r.onerror=()=>rej(new Error("Could not read the file."));r.readAsText(f)});
