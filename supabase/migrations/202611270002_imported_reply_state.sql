-- Preserve answered state when a newer provider-authored reply is imported.
create or replace function public.ingest_message(wid uuid,cid text,mid text,conversation jsonb,message jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare existing jsonb; fresh boolean; inbound boolean:=message->>'direction'='inbound';
begin
 perform pg_advisory_xact_lock(hashtextextended(wid::text||cid,0));
 select data into existing from public.records where workspace_id=wid and collection='messages' and parent_id=cid and id=mid;
 if existing is not distinct from message then return false;end if;
 fresh:=existing is null;
 insert into public.records values(wid,'messages',cid,mid,message) on conflict(workspace_id,collection,parent_id,id) do update set data=excluded.data;
 insert into public.records values(wid,'conversations','',cid,conversation||jsonb_build_object('unreadCount',case when inbound then 1 else 0 end,'status','open','assignedTo',null,'priority',false,'answered',not inbound))
 on conflict(workspace_id,collection,parent_id,id) do update set data=public.records.data||
 (conversation - 'createdAt' - 'lastActivityAt' - 'preview' - 'lastInboundAt' - 'assignedTo' - 'priority' - 'status' - 'unreadCount' - 'answered' - 'uncertainReply') ||
 case when (message->>'sentAt')::bigint>=coalesce((public.records.data->>'lastActivityAt')::bigint,0) then jsonb_build_object('preview',message->>'content','lastActivityAt',(message->>'sentAt')::bigint) else '{}'::jsonb end ||
 case when fresh and inbound then jsonb_build_object('unreadCount',coalesce((public.records.data->>'unreadCount')::int,0)+1,'answered',false,'lastInboundAt',greatest((message->>'sentAt')::bigint,coalesce((public.records.data->>'lastInboundAt')::bigint,0))) else '{}'::jsonb end ||
 case when not inbound and (message->>'sentAt')::bigint>=coalesce((public.records.data->>'lastActivityAt')::bigint,0) then jsonb_build_object('answered',true) else '{}'::jsonb end;
 return true;
end $$;
revoke all on function public.ingest_message(uuid,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ingest_message(uuid,text,text,jsonb,jsonb) to service_role;
