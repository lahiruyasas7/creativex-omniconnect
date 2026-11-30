import {PGlite} from '@electric-sql/pglite';
import {readFileSync,readdirSync} from 'node:fs';
import {beforeAll,afterAll,it,expect} from 'vitest';
let db:PGlite;
const owner='00000000-0000-0000-0000-000000000001',agent='00000000-0000-0000-0000-000000000002',outsider='00000000-0000-0000-0000-000000000003',analyst='00000000-0000-0000-0000-000000000004';
let wid:string;
async function asUser(uid:string,sql:string,params:any[]=[]){await db.exec(`set role authenticated;set request.jwt.claim.sub='${uid}';`);try{return await db.query(sql,params);}finally{await db.exec('reset role;');}}
beforeAll(async()=>{db=new PGlite();await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create schema storage;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid,name text,bucket_id text);alter table storage.objects enable row level security;create function storage.foldername(text) returns text[] language sql as $$ select string_to_array($1,'/') $$;`);
 for(const file of readdirSync('supabase/migrations').filter(x=>x.endsWith('.sql')).sort()) await db.exec(readFileSync('supabase/migrations/'+file,'utf8'));
 for(const [id,email] of [[owner,'owner@example.test'],[agent,'agent@example.test'],[outsider,'other@example.test'],[analyst,'analyst@example.test']])await db.query('insert into auth.users(id,email) values($1,$2)',[id,email]);
 const r=await asUser(owner,`select public.app_action('createWorkspace','{"name":"Barracks test"}') result`);wid=(r.rows[0] as any).result.id;
 await asUser(owner,`select public.app_action('manageMember',$1)`,[{workspaceId:wid,email:'agent@example.test',role:'agent'}]);await asUser(owner,`select public.app_action('manageMember',$1)`,[{workspaceId:wid,email:'analyst@example.test',role:'analyst'}]);
 await db.query(`insert into records values($1,'conversations','','c1',$2),($1,'conversations','','c2',$3)`,[wid,{assignedTo:agent,unreadCount:0,priority:true,status:'pending',createdAt:1,lastActivityAt:1},{assignedTo:null}]);
},30000);
afterAll(async()=>{await db?.close();});
it('isolates workspaces from nonmembers',async()=>{expect((await asUser(outsider,'select * from workspaces')).rows).toHaveLength(0);expect((await asUser(outsider,'select * from records')).rows).toHaveLength(0);});
it('agents see only assigned conversations',async()=>{expect((await asUser(agent,"select id from records where collection='conversations'")).rows).toEqual([{id:'c1'}]);});
it('blocks direct writes and credential reads even for admins',async()=>{await expect(asUser(owner,'select * from provider_credentials')).rejects.toThrow();await expect(asUser(owner,"update records set data='{}'")).rejects.toThrow();});
it('analysts cannot mutate and agents cannot reassign',async()=>{await expect(asUser(analyst,`select public.app_action('updateConversation',$1)`,[{workspaceId:wid,conversationId:'c1',priority:false}])).rejects.toThrow();await expect(asUser(agent,`select public.app_action('updateConversation',$1)`,[{workspaceId:wid,conversationId:'c1',assignedTo:owner}])).rejects.toThrow();});
it('deduplicates ingestion without changing unread count or workflow fields',async()=>{const conversation={author:'Customer',createdAt:2,lastActivityAt:2,status:'open',priority:false,assignedTo:null},message={content:'Hello',direction:'inbound',sentAt:2};const first=await db.query('select ingest_message($1,$2,$3,$4,$5) changed',[wid,'c1','m1',conversation,message]);expect((first.rows[0] as any).changed).toBe(true);const second=await db.query('select ingest_message($1,$2,$3,$4,$5) changed',[wid,'c1','m1',conversation,message]);expect((second.rows[0] as any).changed).toBe(false);const r=await db.query("select data from records where id='c1'");expect((r.rows[0] as any).data).toMatchObject({unreadCount:1,priority:true,status:'pending',assignedTo:agent});});
it('allows only one in-flight send per conversation',async()=>{await db.query('insert into send_operations(workspace_id,id,conversation_id) values($1,gen_random_uuid(),$2)',[wid,'c1']);await expect(db.query('insert into send_operations(workspace_id,id,conversation_id) values($1,gen_random_uuid(),$2)',[wid,'c1'])).rejects.toThrow();});

it('marks imported newer replies answered without letting historical replies hide new inbound messages',async()=>{
 const cid='imported-replies',conversation={createdAt:10,lastActivityAt:10};
 const ingest=async(id:string,direction:string,time:number)=>db.query('select ingest_message($1,$2,$3,$4,$5) changed',[wid,cid,id,conversation,{content:id,direction,sentAt:time}]);
 const state=async()=>(await db.query("select data from records where collection='conversations' and id=$1",[cid])).rows[0] as any;
 await ingest('customer-1','inbound',10);
 await ingest('channel-reply','outbound',20);
 expect((await state()).data).toMatchObject({answered:true,unreadCount:1,lastActivityAt:20});
 expect((await ingest('channel-reply','outbound',20)).rows[0]).toMatchObject({changed:false});
 await ingest('customer-2','inbound',30);
 await ingest('historical-reply','outbound',15);
 expect((await state()).data).toMatchObject({answered:false,unreadCount:2,lastActivityAt:30});
});
