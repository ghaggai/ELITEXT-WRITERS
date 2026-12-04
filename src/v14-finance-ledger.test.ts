import {describe,it,expect} from "vitest";
import fs from "node:fs";

const migration=fs.readFileSync(new URL("../supabase/migrations/20261202144030_finance_auto_ledger_posting.sql",import.meta.url),"utf8");
const admin=fs.readFileSync(new URL("./web/AdminWorkspace.tsx",import.meta.url),"utf8");
const cloud=fs.readFileSync(new URL("./web/cloud.ts",import.meta.url),"utf8");
const rls=fs.readFileSync(new URL("../supabase/migrations/20261202223000_finance_auto_post_rls.sql",import.meta.url),"utf8");
const accountRead=fs.readFileSync(new URL("../supabase/migrations/20261202225000_finance_account_read_lock.sql",import.meta.url),"utf8");

describe("V14 browser finance automatic ledger posting",()=>{
 it("posts issued invoices and payments through source-keyed journals",()=>{
  expect(migration).toContain("trg_elitext_finance_invoice_ledger");
  expect(migration).toContain("trg_elitext_finance_payment_ledger");
  expect(migration).toContain("v_source,v_id::text");
  expect(migration).toContain("'payment'");
 });
 it("posts credit notes and refunds as balanced reversals and cash movements",()=>{
  expect(migration).toContain("trg_elitext_finance_credit_note_ledger");
  expect(migration).toContain("trg_elitext_finance_refund_ledger");
  expect(migration).toContain("'credit_note'");
  expect(migration).toContain("'refund'");
 });
 it("posts approved expenses to payables and paid expenses to cash",()=>{
  expect(migration).toContain("trg_elitext_finance_expense_ledger");
  expect(migration).toContain("'expense'");
  expect(migration).toContain("'expense_payment'");
  expect(migration).toContain("'expense_reversal'");
 });
 it("keeps automatic posting idempotent and preserves manual posting permission",()=>{
  expect(migration).toContain("select id into v_id from public.elitext_accounting_journals");
  expect(migration).toContain("source=v_source and source_id=p_source_id");
  expect(migration).toContain("Permission denied: accounting.post");
  expect(migration).toContain("Permission denied: finance.manage");
 });
 it("uses distinct KES and USD receivable and revenue accounts and rejects unsupported currencies",()=>{
  expect(migration).toContain("'1110'");
  expect(migration).toContain("'4010'");
  expect(migration).toContain("'2410'");
  expect(migration).toContain("Ledger posting currently supports KES and USD");
  expect(migration).toContain("lower(new.method) like '%m-pesa%'");
  expect(migration).toContain("finance.manage') or public.elitext_has_permission(p_organization_id,'accounting.post");
 });
 it("allows finance managers to post only source-generated journals under RLS",()=>{
  expect(rls).toContain("source in ('invoice','payment','credit_note','refund','expense','expense_payment','expense_reversal')");
  expect(rls).toContain("elitext_has_permission(organization_id,'finance.manage')");
  expect(rls).toContain("elitext_has_permission(organization_id,'accounting.post')");
  expect(rls).toContain("status='pending'");
  expect(rls).toContain("status='posted'");
  expect(accountRead).not.toContain("FOR SHARE");
 });
 it("exposes expense payment in the browser and loads the payment reference",()=>{
  expect(admin).toContain("markExpensePaid");
  expect(admin).toContain('status:"Paid"');
  expect(cloud).toContain("paid_from,paid_at,payment_reference,paid_by");
 });
});
