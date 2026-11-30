-- Supabase is the sole application backend. No public access to provider credentials.
create table public.workspaces (id uuid primary key default gen_random_uuid(), name text not null check(length(name) between 2 and 80), owner_id uuid not null references auth.users(id), details jsonb not null default '{}', created_at timestamptz not null default now());
create table public.workspace_members (workspace_id uuid references public.workspaces(id) on delete cascade, user_id uuid references auth.users(id) on delete cascade, role text not null check(role in ('admin','marketing','agent','analyst')), name text not null, email text not null, primary key(workspace_id,user_id));
create table public.records (workspace_id uuid references public.workspaces(id) on delete cascade, collection text not null check(collection in ('accounts','conversations','messages','notes','savedReplies','notifications','auditLogs')), parent_id text not null default '', id text not null, data jsonb not null default '{}', primary key(workspace_id,collection,parent_id,id));
create index records_activity on public.records(workspace_id,collection,((data->>'lastActivityAt')::bigint) desc) where collection='conversations';
create table public.provider_credentials (workspace_id uuid references public.workspaces(id) on delete cascade, account_id text not null, platform text not null, external_id text not null, secret jsonb not null, primary key(workspace_id,account_id));
create index provider_external on public.provider_credentials(platform,external_id);
create table public.oauth_states (id text primary key, workspace_id uuid references public.workspaces(id) on delete cascade, user_id uuid references auth.users(id), platform text not null, verifier text, expires_at timestamptz not null);
create table public.send_operations (workspace_id uuid references public.workspaces(id), id uuid not null, conversation_id text not null, status text not null default 'sending', result jsonb, created_at timestamptz default now(), primary key(workspace_id,id));
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.records enable row level security;
alter table public.provider_credentials enable row level security;
alter table public.oauth_states enable row level security;
alter table public.send_operations enable row level security;
revoke all on public.provider_credentials,public.oauth_states,public.send_operations from anon,authenticated;
revoke all on public.workspaces,public.workspace_members,public.records from anon,authenticated;
grant select on public.workspaces,public.workspace_members,public.records to authenticated;
grant all on public.workspaces,public.workspace_members,public.records,public.provider_credentials,public.oauth_states,public.send_operations to service_role;
create function public.member_role(wid uuid) returns text language sql stable security definer set search_path='' as $$ select role from public.workspace_members where workspace_id=wid and user_id=auth.uid() $$;
create function public.can_read_conversation(wid uuid,cid text) returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.records r where r.workspace_id=wid and r.collection='conversations' and r.id=cid and (public.member_role(wid) in ('admin','marketing','analyst') or (public.member_role(wid)='agent' and r.data->>'assignedTo'=auth.uid()::text))) $$;
create policy workspace_read on public.workspaces for select to authenticated using(public.member_role(id) is not null);
create policy members_read on public.workspace_members for select to authenticated using(public.member_role(workspace_id) is not null);
create policy records_read on public.records for select to authenticated using(
 public.member_role(workspace_id) is not null and case
 when collection='auditLogs' then public.member_role(workspace_id)='admin'
 when collection='notifications' then public.member_role(workspace_id) in ('admin','marketing','analyst')
 when collection='conversations' then public.can_read_conversation(workspace_id,id)
 when collection in ('messages','notes') then public.can_read_conversation(workspace_id,parent_id)
 else true end
);
create function public.app_action(action text,payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); wid uuid; rid text; r text; doc jsonb; patch jsonb; target uuid; moment bigint:=(extract(epoch from clock_timestamp())*1000)::bigint;
begin
 if uid is null then raise exception 'Sign in first'; end if;
 if action='createWorkspace' then
  if coalesce(length(trim(payload->>'name')),0) not between 2 and 80 then raise exception 'Workspace name must be 2–80 characters'; end if;
  insert into public.workspaces(name,owner_id) values(trim(payload->>'name'),uid) returning id into wid;
  insert into public.workspace_members select wid,uid,'admin',coalesce(raw_user_meta_data->>'full_name',email,'Owner'),coalesce(email,'') from auth.users where id=uid;
  return jsonb_build_object('id',wid);
 end if;
 wid:=(payload->>'workspaceId')::uuid;r:=public.member_role(wid);
 if r is null then raise exception 'Workspace access denied'; end if;
 if action='updateWorkspace' then
  if r<>'admin' then raise exception 'Administrator access required'; end if;
  if coalesce(length(trim(payload->>'name')),0) not between 2 and 80 or length(coalesce(payload->>'description',''))>1000 then raise exception 'Invalid company details'; end if;
  update public.workspaces set name=trim(payload->>'name'),details=jsonb_build_object('supportEmail',payload->>'supportEmail','website',payload->>'website','description',payload->>'description') where id=wid;
 elsif action='manageMember' then
  if r<>'admin' then raise exception 'Administrator access required'; end if;
  select id into target from auth.users where lower(email)=lower(payload->>'email');
  if target is null then raise exception 'Ask this person to register first'; end if;
  if target=(select owner_id from public.workspaces where id=wid) then raise exception 'The workspace owner cannot be removed or demoted'; end if;
  if coalesce((payload->>'remove')::boolean,false) then delete from public.workspace_members where workspace_id=wid and user_id=target;
  else insert into public.workspace_members select wid,id,payload->>'role',coalesce(raw_user_meta_data->>'full_name',email),email from auth.users where id=target on conflict(workspace_id,user_id) do update set role=excluded.role;end if;
 elsif action='saveTemplate' then
  if r not in ('admin','marketing') then raise exception 'Manager access required'; end if;
  rid:=coalesce(nullif(payload->>'templateId',''),gen_random_uuid()::text);
  if coalesce((payload->>'remove')::boolean,false) then delete from public.records where workspace_id=wid and collection='savedReplies' and id=rid;
  else
   if coalesce(length(trim(payload->>'title')),0) not between 1 and 100 or coalesce(length(trim(payload->>'content')),0) not between 1 and 4000 then raise exception 'Invalid reply template';end if;
   insert into public.records values(wid,'savedReplies','',rid,jsonb_build_object('title',payload->>'title','content',payload->>'content','category',payload->>'category')) on conflict(workspace_id,collection,parent_id,id) do update set data=excluded.data;
  end if;
 elsif action='markNotification' then
  if r='agent' then raise exception 'Access denied';end if;
  update public.records set data=data||'{"read":true}'::jsonb where workspace_id=wid and collection='notifications' and id=payload->>'notificationId' and data->>'read' is distinct from 'true';
 elsif action in ('updateConversation','addNote') then
  rid:=payload->>'conversationId';
  if r='analyst' or not public.can_read_conversation(wid,rid) then raise exception 'Conversation access denied';end if;
  select data into doc from public.records where workspace_id=wid and collection='conversations' and id=rid for update;
  if action='addNote' then
   if coalesce(length(trim(payload->>'text')),0) not between 1 and 4000 then raise exception 'Note must be 1–4000 characters';end if;
   insert into public.records values(wid,'notes',rid,gen_random_uuid()::text,jsonb_build_object('content',payload->>'text','author',(select name from public.workspace_members where workspace_id=wid and user_id=uid),'createdAt',moment));
  else
   patch:='{}';
   if payload?'status' then if payload->>'status' not in ('open','pending','resolved','archived') then raise exception 'Invalid status';end if;patch:=patch||jsonb_build_object('status',payload->>'status','resolvedAt',case when payload->>'status'='resolved' then moment else null end);end if;
   if payload?'priority' then patch:=patch||jsonb_build_object('priority',(payload->>'priority')::boolean);end if;
   if payload?'unreadCount' then if (payload->>'unreadCount')::int<>0 then raise exception 'Only marking read is allowed';end if;patch:=patch||'{"unreadCount":0}';end if;
   if payload?'assignedTo' then
    if r not in ('admin','marketing') then raise exception 'Manager access required';end if;
    if payload->>'assignedTo' is not null and not exists(select 1 from public.workspace_members where workspace_id=wid and user_id=(payload->>'assignedTo')::uuid) then raise exception 'Assignee must belong to this workspace';end if;
    patch:=patch||jsonb_build_object('assignedTo',payload->'assignedTo');
   end if;
   update public.records set data=data||patch where workspace_id=wid and collection='conversations' and id=rid and data is distinct from data||patch;
  end if;
 else raise exception 'Unknown action';end if;
 -- Intentional actions are audited; background reads and idle sync never call this RPC.
 insert into public.records values(wid,'auditLogs','',gen_random_uuid()::text,jsonb_build_object('action',action,'target',coalesce(rid,target::text,wid::text),'uid',uid,'createdAt',moment));
 return '{"ok":true}';
end $$;
revoke all on function public.app_action(text,jsonb) from public,anon;
grant execute on function public.app_action(text,jsonb) to authenticated;
-- Atomic, duplicate-safe ingestion. Identical provider messages produce no INSERT/UPDATE.
create function public.ingest_message(wid uuid,cid text,mid text,conversation jsonb,message jsonb) returns boolean language plpgsql security definer set search_path='' as $$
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
 case when fresh and inbound then jsonb_build_object('unreadCount',coalesce((public.records.data->>'unreadCount')::int,0)+1,'answered',false,'lastInboundAt',greatest((message->>'sentAt')::bigint,coalesce((public.records.data->>'lastInboundAt')::bigint,0))) else '{}'::jsonb end;
 return true;
end $$;
revoke all on function public.ingest_message(uuid,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ingest_message(uuid,text,text,jsonb,jsonb) to service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('message-media','message-media',false,31457280,array['image/jpeg','image/png','video/mp4','audio/mpeg','audio/mp4','audio/ogg','audio/aac','audio/webm']) on conflict(id) do update set public=false,file_size_limit=31457280,allowed_mime_types=excluded.allowed_mime_types;
create policy media_read on storage.objects for select to authenticated using(bucket_id='message-media' and public.can_read_conversation((storage.foldername(name))[1]::uuid,(storage.foldername(name))[2]));
create unique index one_active_send on public.send_operations(workspace_id,conversation_id) where status in ('sending','unknown');
