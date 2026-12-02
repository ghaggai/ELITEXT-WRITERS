import {describe,it,expect} from "vitest";
import fs from "node:fs";

const migration=fs.readFileSync(new URL("../supabase/migrations/20261202210000_finance_auto_ledger_posting.sql",import.meta.url),"utf8");
const admin=fs.readFileSync(new URL("./web/AdminWorkspace.tsx",import.meta.url),"utf8");
const cloud=fs.readFileSync(new URL("./web/cloud.ts",import.meta.url),"utf8");

describe("V14 browser finance automatic ledger posting",()=>{
 it("posts issued invoices and payments through source-keyed journals",()=>{
  expect(migration).toContain("trg_elitext_finance_invoice_ledger");
  expect(migration).toContain("trg_elitext_finance_payment_ledger");
  expect(migration).toContain("'invoice',v_id::text");
  expect(migration).toContain("'payment',v_id::text");
 });
 it("posts credit notes and refunds as balanced reversals and cash movements",()=>{
  expect(migration).toContain("trg_elitext_finance_credit_note_ledger");
  expect(migration).toContain("trg_elitext_finance_refund_ledger");
  expect(migration).toContain("'credit_note',v_id::text");
  expect(migration).toContain("'refund',v_id::text");
 });
 it("posts approved expenses to payables and paid expenses to cash",()=>{
  expect(migration).toContain("trg_elitext_finance_expense_ledger");
  expect(migration).toContain("'expense',v_id::text");
  expect(migration).toContain("'expense_payment',v_id::text");
  expect(migration).toContain("'expense_reversal',v_id::text");
 });
 it("keeps automatic posting idempotent and preserves manual posting permission",()=>{
  expect(migration).toContain("select id into v_id from public.elitext_accounting_journals");
  expect(migration).toContain("ix_elitext_accounting_journal_source");
  expect(migration).toContain("Permission denied: accounting.post");
  expect(migration).toContain("Permission denied: finance.manage");
 });
 it("uses distinct KES and USD receivable and revenue accounts and rejects unsupported currencies",()=>{
  expect(migration).toContain("'1110'");
  expect(migration).toContain("'4010'");
  expect(migration).toContain("'2410'");
  expect(migration).toContain("Ledger posting currently supports KES and USD");
 });
 it("exposes expense payment in the browser and loads the payment reference",()=>{
  expect(admin).toContain("markExpensePaid");
  expect(admin).toContain('status:"Paid"');
  expect(cloud).toContain("paid_from,paid_at,payment_reference,paid_by");
 });
});
