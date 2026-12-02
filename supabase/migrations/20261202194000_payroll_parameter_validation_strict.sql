create or replace function public.elitext_validate_payroll_parameters()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare p jsonb:=new.parameters;v_band jsonb;v_upper numeric;v_rate numeric;v_previous numeric:=0;v_index integer:=0;v_count integer;v_key text;
begin
 if jsonb_typeof(p)<>'object' or jsonb_typeof(p->'on')<>'object' or jsonb_typeof(p->'bands')<>'array' then raise exception 'Payroll parameters must include statutory toggles and PAYE bands';end if;
 foreach v_key in array array['relief','nssfRate','nssfLel','nssfUel','shifRate','shifMin','ahlEmp','ahlEr','nita','insRate','insCap'] loop
  if p->>v_key is null then raise exception 'Missing payroll parameter: %',v_key;end if;
 end loop;
 if coalesce((p->>'nssfBase'),'gross') not in ('gross','basic') then raise exception 'NSSF pensionable pay basis must be gross or basic';end if;
 if (p->>'relief')::numeric<0 or (p->>'nssfRate')::numeric not between 0 and 100
  or (p->>'nssfLel')::numeric<=0 or (p->>'nssfUel')::numeric<(p->>'nssfLel')::numeric
  or (p->>'shifRate')::numeric not between 0 and 100 or (p->>'shifMin')::numeric<0
  or (p->>'ahlEmp')::numeric not between 0 and 100 or (p->>'ahlEr')::numeric not between 0 and 100
  or (p->>'nita')::numeric<0 or (p->>'insRate')::numeric not between 0 and 100 or (p->>'insCap')::numeric<0 then
  raise exception 'Payroll rates, limits and relief amounts are outside valid ranges';
 end if;
 v_count:=jsonb_array_length(p->'bands');
 if v_count<1 then raise exception 'At least one PAYE tax band is required';end if;
 for v_band in select value from jsonb_array_elements(p->'bands') loop
  v_index:=v_index+1;
  if jsonb_typeof(v_band)<>'array' or jsonb_array_length(v_band)<>2 then raise exception 'Each PAYE band must contain an upper limit and rate';end if;
  if v_band->>1 is null then raise exception 'PAYE band rate is required';end if;
  v_rate:=(v_band->>1)::numeric;
  if v_rate<0 or v_rate>100 then raise exception 'PAYE band rates must be between zero and 100';end if;
  if v_band->0='null'::jsonb then
   if v_index<>v_count then raise exception 'Only the final PAYE band may be unlimited';end if;
  else
   v_upper:=(v_band->>0)::numeric;
   if v_upper<=v_previous or v_upper<=0 then raise exception 'PAYE band upper limits must be strictly increasing';end if;
   v_previous:=v_upper;
  end if;
 end loop;
 if (p->'bands'->(v_count-1)->0) is distinct from 'null'::jsonb then raise exception 'The final PAYE band must be unlimited';end if;
 if jsonb_typeof(p#>'{on,paye}') is distinct from 'boolean' or jsonb_typeof(p#>'{on,nssf}') is distinct from 'boolean'
  or jsonb_typeof(p#>'{on,shif}') is distinct from 'boolean' or jsonb_typeof(p#>'{on,ahl}') is distinct from 'boolean'
  or jsonb_typeof(p#>'{on,nita}') is distinct from 'boolean' then raise exception 'Statutory calculation toggles must be boolean';end if;
 return new;
end $$;
revoke all on function public.elitext_validate_payroll_parameters() from public,anon,authenticated;
