/* Approval limits and levels for writer payments and payroll (V3.7). Expenses keep their own rule table (approval_rules); this one serves the other kinds. */
import {q,x,audit,allowed} from "./lib";
import {toCents} from "./calc";
export const KINDS:{[k:string]:string}={earning:"Writer payments (per order, KES)",payroll:"Payroll runs (total net pay, KES)"};
/** Number of approval levels (0, 1 or 2) for an amount in KES cents: the rule with the highest threshold not above the amount. */
export async function levelsFor(kind:string,kesCents:number){const r=await q("SELECT min_kes_cents m,levels l FROM approval_policy WHERE kind=? ORDER BY m DESC",[kind]);const hit=r.find((z:any)=>kesCents>=z.m);return hit?hit.l as number:1}
export async function savePolicy(kind:string,minKes:any,levels:number){if(!allowed("expenses.configure"))throw new Error("Permission denied (expenses.configure). Ask the administrator for access.");
 if(!KINDS[kind])throw new Error("Unknown approval type.");const m=toCents(minKes);if(m<0||![0,1,2].includes(+levels))throw new Error("Enter a minimum amount and 0, 1 or 2 approval levels.");
 const b=(await q("SELECT levels FROM approval_policy WHERE kind=? AND min_kes_cents=?",[kind,m]))[0]?.levels??null;
 await x("INSERT INTO approval_policy(kind,min_kes_cents,levels) VALUES(?,?,?) ON CONFLICT(kind,min_kes_cents) DO UPDATE SET levels=excluded.levels",[kind,m,+levels]);await audit("approval rule",kind,m/100,"",b,+levels)}
export async function deletePolicy(kind:string,min:number){if(!allowed("expenses.configure"))throw new Error("Permission denied (expenses.configure). Ask the administrator for access.");
 if(min===0)throw new Error("The base rule (from KES 0) cannot be deleted; edit its levels instead.");await x("DELETE FROM approval_policy WHERE kind=? AND min_kes_cents=?",[kind,min]);await audit("delete rule",kind,min/100,"",null,null)}
export const stepsFor=(kind:string,id:number)=>q("SELECT * FROM approval_steps WHERE kind=? AND ref_id=? ORDER BY id",[kind,id]);
