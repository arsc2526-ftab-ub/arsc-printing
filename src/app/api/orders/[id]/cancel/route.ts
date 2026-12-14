import {z} from 'zod'
import {customerAuth,readJson,sha256,json,JobError,jobFailure} from '@/lib/api-security'
import {rpc} from '@/lib/print-jobs'

export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
 try{
  const {id}=await params
  const {db,order,token}=await customerAuth(request,id,true)
  const parsed=z.object({expectedVersion:z.number().int().nonnegative()}).strict().safeParse(await readJson(request))
  if(!parsed.success)throw new JobError('INVALID_INPUT',400)

  if(token){
   return json(await rpc(db,'customer_cancel_order',{p_order:id,p_token_hash:sha256(token),p_version:parsed.data.expectedVersion}))
  }

  // Authenticated member cancellation (allowed only before any print job is claimed)
  if(!order.member_id)throw new JobError('FORBIDDEN',403)
  if(order.status==='cancelled'){
   return json({id:order.id,status:order.status,version:order.version,pickupCode:order.pickup_code})
  }
  if(!['pending_verification','queued'].includes(order.status))throw new JobError('INVALID_TRANSITION')
  if(order.version!==parsed.data.expectedVersion)throw new JobError('STALE_VERSION')

  const {data:jobs,error:jobsError}=await db.from('print_jobs').select('id,status,version').eq('order_id',id)
  if(jobsError)throw new JobError('LOCAL_BACKEND_UNAVAILABLE',503)
  if((jobs??[]).some(job=>!['ready','failed'].includes(job.status)))throw new JobError('INVALID_TRANSITION')

  for(const job of (jobs??[]).filter(j=>j.status==='ready')){
   const {data:marked,error:markErr}=await db.from('print_jobs')
    .update({status:'failed',last_error_code:'ORDER_CANCELLED',version:job.version+1})
    .eq('id',job.id).eq('status','ready').eq('version',job.version)
    .select('id').maybeSingle()
   if(markErr||!marked)throw new JobError('INVALID_TRANSITION')
  }

  const now=Date.now()
  const {data:updated,error:updateErr}=await db.from('orders')
   .update({
    status:'cancelled',
    cancelled_at:new Date(now).toISOString(),
    file_expires_at:new Date(now+3600000).toISOString(),
    payment_proof_expires_at:new Date(now+86400000).toISOString(),
    version:parsed.data.expectedVersion+1,
   })
   .eq('id',id)
   .eq('member_id',order.member_id)
   .eq('version',parsed.data.expectedVersion)
   .in('status',['pending_verification','queued'])
   .select('id,status,version,pickup_code')
   .maybeSingle()

  if(updateErr)throw new JobError('LOCAL_BACKEND_UNAVAILABLE',503)
  if(!updated)throw new JobError('STALE_VERSION')
  return json({id:updated.id,status:updated.status,version:updated.version,pickupCode:updated.pickup_code})
 }catch(error){return jobFailure(error)}
}