import {expect,it} from 'vitest';
import {completeDuplicate,requireMediaResponse} from '../supabase/functions/_shared/webhook-media';

it('retries incomplete media records even when duplicate webhook text is unchanged',()=>{
 expect(completeDuplicate({content:'photo'},'photo',1)).toBe(false);
 expect(completeDuplicate({content:'photo',attachments:[{}]},'photo',1)).toBe(false);
 expect(completeDuplicate({content:'photo',attachments:[{path:'saved'}]},'photo',2)).toBe(false);
});
it('skips complete media, blocked oversized media and unchanged text duplicates',()=>{
 expect(completeDuplicate({content:'photo',attachments:[{path:'saved'}]},'photo',1)).toBe(true);
 expect(completeDuplicate({content:'',attachments:[{blocked:true}]},'',1)).toBe(true);
 expect(completeDuplicate({content:'hello'},'hello',0)).toBe(true);
 expect(completeDuplicate({content:'old'},'edited',0)).toBe(false);
 expect(completeDuplicate(undefined,'new',0)).toBe(false);
});
it('fails transient downloads so the webhook returns a retryable failure before ingestion',()=>{
 expect(()=>requireMediaResponse(new Response('unavailable',{status:503}))).toThrow('retry');
 expect(()=>requireMediaResponse(new Response(null,{status:200}))).toThrow('retry');
 expect(()=>requireMediaResponse(new Response('media',{status:200}))).not.toThrow();
});
