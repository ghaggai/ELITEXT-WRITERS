import {describe,expect,it} from "vitest";
import {readFileSync} from "node:fs";

describe("V14 multi-line invoice header compatibility",()=>{
 it("removes the legacy single-line subtotal invariant while retaining line-derived invoice totals",()=>{
  const migration=readFileSync(new URL("../supabase/migrations/20261202195000_multiline_invoice_header_totals.sql",import.meta.url),"utf8");
  expect(migration).toContain("drop constraint if exists elitext_finance_invoice_subtotal_check");
  expect(migration).toContain("line rollup trigger");
  expect(migration).toContain("issue guard");
 });
});
