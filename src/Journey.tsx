import React,{useEffect,useState} from "react";
import {useC} from "./ctx";
import {PageHeader} from "./ui";
import {note} from "./lib";
import * as W from "./workflow";
import {Btn} from "./busy-button";
function Timeline({row,onClose}:any){
 const [events,setEvents]=useState<any[]>([]);
 useEffect(()=>{W.history(row.entity_type,row.entity_id).then(setEvents).catch(note)},[row.entity_type,row.entity_id]);
 return <div className="card"><div className="row"><h2>{row.record_name} · Timeline</h2><span className="sp"/><Btn className="btn s" onClick={onClose}>Close</Btn></div>{events.map((e:any,i:number)=><div key={i} className="tl"><b>{e.previous_stage?e.previous_stage+" → ":""}{e.stage}</b><p>{e.detail}</p><small className="mut">{e.by_user} · {String(e.created_at).slice(0,16)}</small></div>)}{!events.length&&<p className="empty">No journey events recorded.</p>}</div>
}
export function Journey(){
 const {tick,open}=useC();const [rows,setRows]=useState<any[]>([]);const [filter,setFilter]=useState("Active");const [busy,setBusy]=useState(false);
 const load=async()=>{setBusy(true);try{await W.reconcileJourneys();setRows(await W.journeyRows())}catch(e){note(e)}finally{setBusy(false)}};
 useEffect(()=>{load()},[tick]);
 const visible=rows.filter(r=>filter==="All"||(filter==="Active"?!["Lost","Cancelled"].includes(r.stage):r.stage===filter));
 const counts=W.JOURNEY_STAGES.map(stage=>({stage,count:rows.filter(r=>r.stage===stage).length})).filter(x=>x.count);
 return <><PageHeader title="Client journey" sub="One connected view from first enquiry through delivery, payment and retention"><Btn className="btn s" disabled={busy} onClick={load}>{busy?"Refreshing…":"Refresh"}</Btn></PageHeader>
 <p className="mut">Existing CRM, client, order, invoice and payment records remain the source of truth. Stage changes are logged and create linked follow-up tasks. Invoice and payment records continue through existing finance controls.</p>
 <div className="grid g4" style={{marginBottom:14}}>{[{stage:"All",count:rows.length},{stage:"Active",count:rows.filter(r=>!["Lost","Cancelled"].includes(r.stage)).length},...counts].slice(0,8).map(x=><Btn key={x.stage} className={"card stat"+(filter===x.stage?" on":"")} onClick={()=>setFilter(x.stage)} style={{textAlign:"left",cursor:"pointer"}}><div className="k">{x.stage}</div><div className="v">{x.count}</div></Btn>)}</div>
 <div className="row toolbar"><select aria-label="Filter journey stage" value={filter} onChange={e=>setFilter(e.target.value)}>{["Active","All",...W.JOURNEY_STAGES].map(s=><option key={s}>{s}</option>)}</select><span className="mut">{visible.length} records</span></div>
 <div className="card"><table><thead><tr><th>Lead / client</th><th>Stage</th><th>Owner</th><th>Last updated</th><th/></tr></thead><tbody>{visible.map(r=><tr key={r.entity_type+":"+r.entity_id}><td><b>{r.record_name}</b><div className="mut">{r.record_number} · {r.kind}</div></td><td><span className="b">{r.stage}</span></td><td>{r.owner||"—"}</td><td>{String(r.updated_at||"").slice(0,10)}</td><td><Btn className="btn s sm" onClick={()=>open(<Timeline row={r} onClose={()=>{}}/>)}>Timeline</Btn></td></tr>)}</tbody></table>{!visible.length&&<p className="empty">No journey records in this view. Create a lead or client, then refresh.</p>}</div>
 </>;
}
