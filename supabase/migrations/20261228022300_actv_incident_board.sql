begin;
create table actv_payments.ops_cases (
 id uuid primary key default gen_random_uuid(),
 live_mode boolean not null,
 source text not null,
 opened_at timestamptz not null default clock_timestamp(),
 owner_id uuid,
 phase text not null default 'open' check (phase in ('open','assigned','acknowledged','submitted','verified')),
 deadline timestamptz not null default clock_timestamp()+interval '15 minutes',
 escalated_at timestamptz,
 submitted_at timestamptz,
 revision integer not null default 0
);
create unique index ops_case_active on actv_payments.ops_cases(live_mode,source) where phase<>'verified';
create table actv_payments.ops_case_events (
 case_id uuid not null references actv_payments.ops_cases(id),
 revision integer not null,
 occurred_at timestamptz not null default clock_timestamp(),
 actor uuid,
 action text not null,
 memo text,
 snapshot jsonb not null,
 primary key(case_id,revision)
);
alter table actv_payments.ops_cases enable row level security;
alter table actv_payments.ops_case_events enable row level security;
revoke all on actv_payments.ops_cases,actv_payments.ops_case_events from public,anon,authenticated,service_role;

-- Snapshot every revision inside the same transaction, including system transitions.
create function actv_payments.case_log(p_case actv_payments.ops_cases,p_action text,p_actor uuid,p_note text,p_sample timestamptz default null)
returns void language sql set search_path='' as $$
 insert into actv_payments.ops_case_events(case_id,revision,action,actor,memo,snapshot)
 values(p_case.id,p_case.revision,p_action,p_actor,p_note,to_jsonb(p_case)||jsonb_build_object('verified_sample',p_sample))
$$;

create function actv_payments.current_alerts(p_live boolean)
returns table(source text) language sql stable set search_path='' as $$
 select 'health:'||unnest(s.signals) from (
   select signals from actv_payments.health_samples where live_mode=p_live
    and observed_minute between now()-interval '3 minutes' and now()
    order by observed_minute desc limit 1) s
 union select 'order:'||id from actv_payments.orders where live_mode=p_live and state='review'
 union select 'order:'||order_id from actv_payments.expired_payment_orders(p_live) where provider_reference
 union select 'order:'||order_id from actv_payments.overdue_mp_attempts(p_live)
$$;

create function actv_payments.sync_cases(p_live boolean) returns void
language plpgsql security definer set search_path='' as $$
declare c actv_payments.ops_cases;
 sole_owner uuid;
 latest actv_payments.health_samples;
 missed integer:=0;
begin
 perform pg_advisory_xact_lock(220023,p_live::integer);
 select case when count(*)=1 then min(user_id::text)::uuid end into sole_owner
   from actv_payments.staff where active and role='manager';
 select * into latest from actv_payments.health_samples where live_mode=p_live order by observed_minute desc limit 1;
 for c in insert into actv_payments.ops_cases(live_mode,source,owner_id,phase)
    select p_live,a.source,sole_owner,case when sole_owner is null then 'open' else 'assigned' end from actv_payments.current_alerts(p_live) a
    on conflict do nothing returning *
 loop
   perform actv_payments.case_log(c,'opened',null,null);
   if sole_owner is not null then
     update actv_payments.ops_cases set revision=revision+1 where id=c.id returning * into c;
     perform actv_payments.case_log(c,'assign',null,'Titular único');
   end if;
 end loop;
 for c in update actv_payments.ops_cases set escalated_at=clock_timestamp(),revision=revision+1
    where live_mode=p_live and phase<>'verified' and escalated_at is null and deadline<=clock_timestamp()
    returning *
 loop
   missed:=missed+1;
   perform actv_payments.case_log(c,'escalated',null,'Plazo vencido · Atención del titular');
 end loop;
 if missed>0 then
   insert into actv_payments.health_incidents(live_mode,observed_at,signals,metrics,delivery_state)
     values(p_live,clock_timestamp(),array['incident_deadline_missed'],
       jsonb_build_object('missed_deadlines',missed),
       case when (latest.metrics->>'notifications_enabled')::boolean is true then 'pending' else 'disabled' end);
 end if;
 -- Only a subsequent, current sample and a fresh check of the original source can close the case.
 if latest.observed_minute between now()-interval '3 minutes' and now() then
   for c in update actv_payments.ops_cases i set phase='verified',revision=revision+1
     where live_mode=p_live and phase='submitted' and submitted_at<latest.observed_minute
       and not exists(select from actv_payments.current_alerts(p_live) a where a.source=i.source)
     returning *
   loop
     perform actv_payments.case_log(c,'verified',null,'Señal ausente en muestra posterior',latest.observed_minute);
   end loop;
 end if;
end $$;

-- The existing minute sampler continues escalation with every browser closed.
create function actv_payments.sample_cases() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform actv_payments.sync_cases(new.live_mode);
 return null;
end $$;
create trigger maintenance_sample after insert or update on actv_payments.health_samples
 for each row execute function actv_payments.sample_cases();
revoke all on function actv_payments.case_log(actv_payments.ops_cases,text,uuid,text,timestamptz),
 actv_payments.current_alerts(boolean),actv_payments.sync_cases(boolean),actv_payments.sample_cases()
 from public,anon,authenticated,service_role;

create function public.actv_incident_board(p_live_mode boolean,p_command jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor_id uuid:=auth.uid();
 op text:=p_command->>'action';
 note text:=nullif(btrim(p_command->>'note'),'');

 c actv_payments.ops_cases;

 page_start integer:=coalesce((p_command->>'offset')::integer,0);
begin
 if actor_id is null or not actv_payments.is_manager(actor_id) then raise insufficient_privilege; end if;
 if p_live_mode is null or page_start<0 or op is null or op not in ('list','history','assign','ack','submit','reopen') then
   raise invalid_parameter_value;
 end if;
 if op='history' then
   return (select coalesce(jsonb_agg(to_jsonb(e) order by e.revision),'[]'::jsonb)
     from actv_payments.ops_case_events e join actv_payments.ops_cases i on i.id=e.case_id
     where i.live_mode=p_live_mode and i.id=(p_command->>'id')::uuid);
 end if;
 perform actv_payments.sync_cases(p_live_mode);
 if op<>'list' then
   select * into strict c from actv_payments.ops_cases where id=(p_command->>'id')::uuid and live_mode=p_live_mode for update;
   if c.revision is distinct from (p_command->>'revision')::integer then
     return jsonb_build_object('conflict',true);
   end if;
   if c.phase='verified' or length(note)>500 or (op in ('submit','reopen','assign') and coalesce(length(note),0)<8) then
     raise invalid_parameter_value;
   end if;
   if op='assign' and actor_id is distinct from c.owner_id and
      (c.owner_id is null or not actv_payments.is_manager(c.owner_id)) then
     c.owner_id:=actor_id;
     if c.phase<>'submitted' then c.phase:='assigned'; end if;
   elsif op='ack' and c.phase='assigned' and actor_id=c.owner_id then
     c.phase:='acknowledged';
     c.deadline:=clock_timestamp()+interval '60 minutes';
     c.escalated_at:=null;
   elsif op='submit' and c.phase='acknowledged' and actor_id=c.owner_id then
     c.phase:='submitted';
     c.submitted_at:=clock_timestamp();
     c.deadline:=c.submitted_at+interval '15 minutes';
     c.escalated_at:=null;
   elsif op='reopen' and c.phase='submitted' and c.owner_id=actor_id then
     c.phase:='acknowledged';
     c.submitted_at:=null;
     -- A failed recovery cannot buy a fresh SLA.
   else raise insufficient_privilege;
   end if;
   update actv_payments.ops_cases set phase=c.phase,owner_id=c.owner_id,deadline=c.deadline,
     submitted_at=c.submitted_at,escalated_at=c.escalated_at,revision=revision+1 where id=c.id returning * into c;
   perform actv_payments.case_log(c,op,actor_id,note);
 end if;
 return jsonb_build_object('viewer',actor_id,
   'managers',(select jsonb_agg(jsonb_build_object('id',s.user_id,'email',u.email) order by u.email)
     from actv_payments.staff s join auth.users u on u.id=s.user_id where s.active and s.role='manager'),
   'total',(select count(*) from actv_payments.ops_cases where live_mode=p_live_mode and (phase='verified')=coalesce((p_command->>'closed')::boolean,false)),
   'cases',coalesce((select jsonb_agg(to_jsonb(q)) from (
      select * from actv_payments.ops_cases where live_mode=p_live_mode and (phase='verified')=coalesce((p_command->>'closed')::boolean,false)
      order by escalated_at nulls last,deadline,id offset page_start limit 10) q),'[]'::jsonb));
end $$;
revoke all on function public.actv_incident_board(boolean,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.actv_incident_board(boolean,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
