import {describe,it,expect} from "vitest";
import fs from "node:fs";

const migration = fs.readFileSync(
  new URL("../supabase/migrations/20261201000200_core_cloud_data.sql", import.meta.url),
  "utf8"
);

describe("V3.11 core cloud data migration",()=>{
  it("creates only the approved first-tranche operational entities",()=>{
    for(const table of ["elitext_local_id_map","elitext_clients","elitext_services","elitext_leads","elitext_orders"])
      expect(migration).toContain(`create table if not exists public.${table}`);
    for(const excluded of ["payroll_runs","payslips","employees","writer_earnings","journal_entries","payments"])
      expect(migration).not.toContain(`create table if not exists public.${excluded}`);
  });

  it("enforces organisation membership through row-level security",()=>{
    for(const table of ["elitext_local_id_map","elitext_clients","elitext_services","elitext_leads","elitext_orders"])
      expect(migration).toContain(`alter table public.${table} enable row level security`);
    expect(migration).toContain("elitext_clients_owner_admin_select");
    expect(migration).toContain("elitext_orders_owner_admin_update");
    expect(migration).toContain("organization_id <> old.organization_id");
  });

  it("uses stable cloud IDs and device-scoped local ID mappings",()=>{
    expect(migration).toContain("device_id uuid not null");
    expect(migration).toContain("local_id bigint not null check (local_id > 0)");
    expect(migration).toContain("unique (organization_id, device_id, entity_type, cloud_id)");
    expect(migration).toContain("id uuid primary key default gen_random_uuid()");
  });

  it("protects tenant relationships and tracks record versions",()=>{
    expect(migration).toContain("foreign key (organization_id, client_id)");
    expect(migration).toContain("foreign key (organization_id, service_id)");
    expect(migration).toContain("new.version := old.version + 1");
    expect(migration).toContain("new.updated_by := auth.uid()");
  });

  it("does not grant physical deletion or anonymous access",()=>{
    expect(migration).toContain("revoke all on public.elitext_clients, public.elitext_services,");
    expect(migration).toContain("from anon, authenticated");
    expect(migration).not.toMatch(/grant[^;]*delete/i);
  });
});
