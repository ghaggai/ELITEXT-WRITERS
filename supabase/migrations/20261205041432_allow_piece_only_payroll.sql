-- Payroll sync failed with "Employee ... has no effective compensation record" for
-- employees paid only per page. The desktop prepares such payslips with zero basic
-- salary and allowances. Accept them when the slip carries piece pay; the existing
-- check below still requires basic and allowances to equal the (zero) expected amounts.
do $migration$
declare
 v_def text;
 v_old text := $old$if v_comp_count=0 then raise exception$old$;
 v_new text := $new$if v_comp_count=0 and coalesce((v_line->>'piece_cents')::bigint,0)<=0 then raise exception$new$;
begin
 select pg_get_functiondef('public.elitext_create_payroll_run(uuid,text,uuid,smallint,jsonb)'::regprocedure) into v_def;
 if position(v_new in v_def)>0 then return; end if;
 if position(v_old in v_def)=0 then raise exception 'elitext_create_payroll_run no longer has the expected compensation check'; end if;
 execute replace(v_def,v_old,v_new);
end
$migration$;

notify pgrst, 'reload schema';
