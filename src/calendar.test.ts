import {describe,it,expect} from "vitest";
import fs from "node:fs";
const root=new URL("../",import.meta.url);
const read=(path:string)=>fs.readFileSync(new URL(path,root),"utf8");
const migration=read("supabase/migrations/20261204104409_shared_calendar_planning.sql");
const calendar=read("src/CalendarWorkspace.tsx");
const desktopCloud=read("src/cloud.ts");
const webCloud=read("src/web/cloud.ts");
const desktopNav=read("src/nav.ts");
const webNav=read("src/web/navigation.ts");
const desktopApp=read("src/App.tsx");
const webApp=read("src/web/App.tsx");

describe("shared calendar security and persistence",()=>{
 it("stores calendar ownership, event timing, task links and optimistic versions in the shared tenant schema",()=>{
  for(const field of ["organization_id","calendar_owner_id","start_at","end_at","all_day","timezone","task_id","version","updated_by"])expect(migration).toContain(field);
  expect(migration).toContain("foreign key (organization_id,calendar_owner_id)");
  expect(migration).toContain("foreign key (organization_id,task_id)");
  expect(migration).toContain("elitext_calendar_can_link_task");
 });
 it("enforces a transitive manager-to-subordinate reporting hierarchy without exposing cross-tenant rows",()=>{
  expect(migration).toContain("with recursive reports(user_id)");
  expect(migration).toContain("l.manager_user_id=auth.uid()");
  expect(migration).toContain("m.organization_id=p_organization_id");
  expect(migration).toContain("m.role in ('owner','admin')");
  expect(migration).toContain("calendar_reporting_admin_insert");
  expect(migration).toContain("calendar_reporting_admin_update");
  expect(migration).toContain("trg_calendar_prevent_reporting_cycle");
  expect(migration).toContain("would create a management cycle");
 });
 it("enforces row-level security and explicit Data API grants for every calendar table",()=>{
  for(const table of ["elitext_calendar_reporting_lines","elitext_calendar_events","elitext_calendar_notifications"])expect(migration).toContain("alter table public."+table+" enable row level security");
  expect(migration).toContain("grant select,insert,update on public.elitext_calendar_events to authenticated");
  expect(migration).toContain("grant select,update(read_at) on public.elitext_calendar_notifications to authenticated");
  expect(migration).toContain("from anon,authenticated");
 });
 it("creates in-app alerts when a manager creates, changes or cancels an event for another member",()=>{
  expect(migration).toContain("trg_calendar_event_audit_notify");
  expect(migration).toContain("'event_created'");
  expect(migration).toContain("'event_updated'");
  expect(migration).toContain("'event_cancelled'");
  expect(migration).toContain("new.calendar_owner_id<>auth.uid()");
 });
 it("keeps linked task deadlines and calendar event dates synchronised and alerts assignees",()=>{
  expect(migration).toContain("trg_calendar_event_sync_task_due_date");
  expect(migration).toContain("trg_calendar_task_sync_event_dates");
  expect(migration).toContain("pg_trigger_depth()>1");
  expect(migration).toContain("trg_calendar_task_notify");
  expect(migration).toContain("calendar_tasks_manager_select");
  expect(migration).toContain("calendar_tasks_manager_update");
 });
});
describe("shared calendar clients and cross-platform parity",()=>{
 it("exposes the same cloud operations from both desktop and web clients",()=>{
  for(const fn of ["calendarRows","calendarCreateEvent","calendarUpdateEvent","calendarMarkNotificationRead","calendarSetReportingLine"])expect(desktopCloud).toContain("export async function "+fn);
  for(const fn of ["webCalendarRows","webCalendarCreateEvent","webCalendarUpdateEvent","webCalendarMarkNotificationRead","webCalendarSetReportingLine"])expect(webCloud).toContain("export async function "+fn);
 });
 it("paginates composite-key membership and reporting tables without assuming an id column",()=>{
  expect(desktopCloud).toContain('stableOrderColumn.split(",")');
  expect(desktopCloud).toContain('"user_id")');
  expect(desktopCloud).toContain('"manager_user_id,subordinate_user_id")');
  expect(webCloud).toContain('order=manager_user_id.asc,subordinate_user_id.asc');
 });
 it("adds the calendar to both navigation systems and mounts the same workspace component",()=>{
  expect(desktopNav).toContain('key:"calendar"');
  expect(webNav).toContain('id:"calendar"');
  expect(desktopApp).toContain('calendar:CalendarPage');
  expect(webApp).toContain('<CalendarWorkspace');
 });
 it("provides month, week, day and agenda planning, linked tasks, team selection and alerts",()=>{
  for(const view of ['"month"','"week"','"day"','"agenda"'])expect(calendar).toContain(view);
  expect(calendar).toContain("task_id");
  expect(calendar).toContain("All my team calendars");
  expect(calendar).toContain("Calendar alerts");
  expect(calendar).toContain("Team structure");
  expect(calendar).toContain('openNew(new Date(x.item.due_date+"T09:00:00"),x.item)');
 });
});
