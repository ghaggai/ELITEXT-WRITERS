import {describe,expect,it} from "vitest";
import {readFileSync} from "node:fs";

describe("V14 multi-line invoice header compatibility",()=>{
 it("removes the legacy single-line subtotal invariant while retaining line-derived invoice totals",()=>{
  const migration=readFileSync(new URL("../supabase/migrations/20261202140034_multiline_invoice_header_totals.sql",import.meta.url),"utf8");
  expect(migration).toContain("drop constraint if exists elitext_finance_invoice_subtotal_check");
  expect(migration).toContain("line rollup trigger");
  expect(migration).toContain("issue guard");
 });
 it("keeps credit notes available for issued, part-paid and paid invoices across migration replacements",()=>{
  const paths=[
   "../supabase/migrations/20261202100956_invoice_credit_refund_reconciliation.sql",
   "../supabase/migrations/20261202101228_invoice_balance_refresh.sql",
   "../supabase/migrations/20261202135319_allow_paid_invoice_credit_notes.sql"
  ];
  for(const path of paths){
   const migration=readFileSync(new URL(path,import.meta.url),"utf8");
   expect(migration).toContain("status in ('Issued','Part Paid','Paid')");
  }
 });
});
