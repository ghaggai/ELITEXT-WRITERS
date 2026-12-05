/* Small shared UI pieces for the V3.7 screens. */
import {useEffect,useRef,useState} from "react";
import {Icon,type IconName} from "./icons";
import * as L from "./lib";
import {useC} from "./ctx";
import {labelled} from "./money";
import {Btn} from "./busy-button";
export function useQ(sql:string,a:any[]=[]){const {tick}=useC();const [r,setR]=useState<any[]>([]);useEffect(()=>{let ok=true;L.q(sql,a).then(x=>{if(ok)setR(x)}).catch(console.error);return()=>{ok=false}},[sql,JSON.stringify(a),tick]);return r}
export const A=(p:string)=>L.allowed(p);
export const I=({l,o,k,set,t="text",...r}:any)=><label className="f">{l}<input type={t} value={o[k]??""} onChange={e=>set({...o,[k]:e.target.value})} {...r}/></label>;
export const Sel=({l,o,k,set,opts}:any)=><label className="f">{l}<select value={o[k]??""} onChange={e=>set({...o,[k]:e.target.value})}>{opts.map((v:any)=>Array.isArray(v)?<option key={v[0]} value={v[0]}>{v[1]}</option>:<option key={v}>{v}</option>)}</select></label>;
export const Ta=({l,o,k,set}:any)=><label className="f">{l}<textarea rows={3} value={o[k]??""} onChange={e=>set({...o,[k]:e.target.value})}/></label>;
/** Page title bar: where you are, what the page is called, and its actions (main action last, on the right). */
export function PageHeader({title,sub,children}:{title:string;sub?:any;children?:any}){const c=useC();const g=c?.crumb;
 return <header className="ph"><div className="ph-t">{g&&<div className="crumb">{g}</div>}<h1>{title}</h1>{sub&&<div className="mut">{sub}</div>}</div>{children&&<div className="ph-a">{children}</div>}</header>}
export const Tabs=({tabs,tab,set}:{tabs:string[];tab:string;set:(t:string)=>void})=><div className="tabs">{tabs.map(t=><Btn key={t} type="button" className={"tab"+(tab===t?" on":"")} aria-current={tab===t?"page":undefined} onClick={()=>set(t)}>{t}</Btn>)}</div>;
/** The open tab of a section. Kept by the app shell, so alerts can link straight to a tab and a search does not lose your place. */
export function useTab(tabs:string[]):[string,(t:string)=>void]{const c=useC();return [tabs.includes(c.tab)?c.tab:tabs[0],c.setTab]}
/** Modal screens that need the wide layout (tables, previews). */
export const wideModals=new Set<any>();
/** Drop-down menu button. Closes on choosing an item, on Escape and on a click outside. */
export function Menu({button,label,className,items,head}:{button:any;label?:string;className?:string;head?:any;items:{label:string;icon?:IconName;onClick:()=>void}[]}){const [on,setOn]=useState(false);const ref=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(!on)return;const out=(e:Event)=>{if(!ref.current?.contains(e.target as Node))setOn(false)},key=(e:KeyboardEvent)=>{if(e.key==="Escape"){e.stopPropagation();setOn(false)}};document.addEventListener("mousedown",out);document.addEventListener("keydown",key,true);return()=>{document.removeEventListener("mousedown",out);document.removeEventListener("keydown",key,true)}},[on]);
 return <div className="menu" ref={ref}><Btn type="button" className={className||"btn"} aria-label={label} aria-haspopup="menu" aria-expanded={on} onClick={()=>setOn(!on)}>{button}</Btn>{on&&<div className="menu-l" role="menu">{head}{items.map(i=><Btn type="button" role="menuitem" key={i.label} onClick={()=>{setOn(false);i.onClick()}}>{i.icon&&<Icon n={i.icon}/>}<span>{i.label}</span></Btn>)}</div>}</div>}
/* In-app text prompt. The system prompt() box is not available inside the Mac app window, so questions are asked here. */
type Ask={title:string;label:string;required?:boolean;ok?:string;done:(v:string|null)=>void};
let showAsk:((a:Ask)=>void)|null=null;
export const askText=(a:{title:string;label:string;required?:boolean;ok?:string})=>new Promise<string|null>(res=>{if(showAsk)showAsk({...a,done:res});else res(null)});
export function PromptHost(){const [a,setA]=useState<Ask|null>(null);const [v,setV]=useState("");
 useEffect(()=>{showAsk=x=>{setV("");setA(x)};return()=>{showAsk=null}},[]);if(!a)return null;
 const end=(r:string|null)=>{setA(null);a.done(r)},ok=!a.required||!!v.trim();
 return <div className="ov ask" onMouseDown={e=>{if(e.target===e.currentTarget)end(null)}}><div className="askbox" role="dialog" aria-modal="true" aria-label={a.title}><h2>{a.title}</h2><label className="f">{a.label}<input autoFocus value={v} onChange={e=>setV(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&ok)end(v);if(e.key==="Escape"){e.stopPropagation();end(null)}}}/></label><div className="row end"><Btn type="button" className="btn s" onClick={()=>end(null)}>Back</Btn><Btn type="button" className="btn" disabled={!ok} onClick={()=>end(v)}>{a.ok||"Confirm"}</Btn></div></div></div>}
export const fmtN=(v:any)=>typeof v==="number"?v.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}):v;
/** Table for report rows. Money columns always show their currency in the heading, so no figure is ever bare. */
export function Grid({rows,ccy}:{rows:any[];ccy?:string}){if(!rows.length)return <p className="empty">No data for this selection.</p>;const rr=ccy?labelled(rows,ccy):rows,k=Object.keys(rr[0]);
 return <div style={{overflowX:"auto"}}><table><thead><tr>{k.map(c=><th key={c} className={typeof rr[0][c]==="number"?"r":""}>{c}</th>)}</tr></thead><tbody>{rr.map((r,i)=><tr key={i} style={{fontWeight:/^TOTAL|NET PROFIT|GROSS PROFIT|Closing|Net change|^Total /.test(String(r.Account||r.Item||r.Supplier||r.Writer||r.Asset||""))?700:400}}>{k.map(c=><td key={c} className={typeof r[c]==="number"?"r":""}>{fmtN(r[c])}</td>)}</tr>)}</tbody></table></div>}
export const run=(fn:()=>Promise<any>,after?:()=>void)=>async()=>{try{await fn();after?.()}catch(e){L.note(e)}};
export const readFileText=(f:File)=>new Promise<string>((res,rej)=>{const r=new FileReader();r.onload=()=>res(String(r.result));r.onerror=()=>rej(new Error("Could not read the file."));r.readAsText(f)});
