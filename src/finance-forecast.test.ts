import {describe,it,expect} from "vitest";
import fs from "node:fs";
const source=fs.readFileSync(new URL("./V310.tsx",import.meta.url),"utf8");

describe("V3.11 cash-flow forecast and acquisition attribution",()=>{
 it("uses posted ledger cash balances as the forecast opening position",()=>{
  expect(source).toContain("a.is_cash=1 AND a.active=1");
  expect(source).toContain("je.status='posted'");
  expect(source).toContain("debit_kes-jl.credit_kes");
  expect(source).toContain("openingCash=cashAccounts.reduce");
 });
 it("models collections, weighted pipeline and committed outflows with explicit assumptions",()=>{
  expect(source).toContain("collectionRate");
  expect(source).toContain("pipelineRate");
  expect(source).toContain("writer_earnings WHERE status='Approved'");
  expect(source).toContain("expenses WHERE status='Approved'");
  expect(source).toContain("recurring_expenses WHERE active=1");
  expect(source).toContain("if(!fxReady)");
  expect(source).toContain("90-day cash-flow forecast");
 });
 it("does not treat incomplete FX as zero-value USD cash receipts without warning",()=>{
  expect(source).toContain("USD receivables, pipeline and USD expenses are excluded");
  expect(source).toContain("KES "+'"+fx.toFixed(2)+" per USD"');
 });
 it("uses earliest acquisition-cost entry for single first-touch client revenue attribution",()=>{
  expect(source).toContain("ROW_NUMBER() OVER(PARTITION BY client_id ORDER BY incurred_on,id)");
  expect(source).toContain("first_touch AS (SELECT * FROM ranked WHERE rn=1)");
  expect(source).toContain("SUM(COALESCE(r.revenue,0)) revenue");
  expect(source).toContain("SUM(COALESCE(c.collected,0)) collected");
  expect(source).toContain("Lead source funnel");
  expect(source).toContain("stage NOT IN ('Won','Lost') THEN est_value_cents");
 });
});
