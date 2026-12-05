import {describe,it,expect} from "vitest";
import fs from "node:fs";
import {isSameSeedAccount,isServerFinanceJournal,SEED_ACCOUNT_NAMES,type AccountValue} from "./cloud-ledger-reconcile";

const account=(code:string,name:string,extra:Partial<AccountValue>={}):AccountValue=>({code,name,account_type:"Asset",currency:"KES",is_cash:true,is_system:true,active:true,...extra});

describe("built-in chart of accounts reconciliation",()=>{
 it("treats the desktop and cloud wording of a built-in account as the same account",()=>{
  for(const [code,names] of Object.entries(SEED_ACCOUNT_NAMES))for(const name of names)
   expect(isSameSeedAccount(account(code,names[0]),account(code,name))).toBe(true);
 });
 it("accepts the KES / any-currency difference on withholding tax only",()=>{
  expect(isSameSeedAccount(account("2270","Withholding tax payable"),account("2270","Withholding tax payable",{currency:null}))).toBe(true);
  expect(isSameSeedAccount(account("1020","Mobile money (KES)"),account("1020","Mobile money (KES)",{currency:null}))).toBe(false);
 });
 it("still reports real differences",()=>{
  const local=account("1020","M-Pesa / mobile money (KES)");
  expect(isSameSeedAccount(local,account("1020","My savings account"))).toBe(false);
  expect(isSameSeedAccount(local,account("1020","Mobile money (KES)",{account_type:"Liability"}))).toBe(false);
  expect(isSameSeedAccount(local,account("1020","Mobile money (KES)",{active:false}))).toBe(false);
  expect(isSameSeedAccount(account("9999","A"),account("9999","B"))).toBe(false);
 });
 it("covers every built-in name that differs between the two seed sets",()=>{
  const desktop=fs.readFileSync("src/migrations.ts","utf8");
  for(const [code,names] of Object.entries(SEED_ACCOUNT_NAMES))
   expect(desktop).toContain("'"+code+"','"+names[0].replace(/'/g,"''")+"'");
 });
 it("recognises only database-posted finance journals",()=>{
  for(const n of ["FIN-INV-8287117ee6bd4925b15e","FIN-PAY-c004460aa50c4647b1bf","FIN-EXP-REV-abc","FIN-CRN-a","FIN-REF-a","PAY-2026-12"])expect(isServerFinanceJournal(n)).toBe(true);
  for(const n of ["JE-2026-0001","MANUAL-1","FINAL-INV-1","PAY-2026-12-A"])expect(isServerFinanceJournal(n)).toBe(false);
 });
});
