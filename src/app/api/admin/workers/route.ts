import {adminAuth,json,JobError,jobFailure} from '@/lib/api-security'
import {summarizeWorkerQueue} from '@/lib/queue-summary'

export async function GET(request:Request){
 try{
  const {db}=await adminAuth(request)
  const [{data:workers,error:workerError},{data:jobs,error:jobsError},{data:events,error:eventsError}]=await Promise.all([
   db.from('print_workers').select('id,printer_key,enabled').order('id'),
   db.from('print_jobs').select('target_worker_id,status,created_at').in('status',['ready','claimed','submitted','needs_reconciliation']).limit(1000),
   db.from('print_job_events').select('worker_id,created_at').not('worker_id','is',null).order('created_at',{ascending:false}).limit(200),
  ])
  if(workerError||!workers)throw new JobError('LOCAL_BACKEND_UNAVAILABLE',503)
  if(jobsError||eventsError)throw new JobError('LOCAL_BACKEND_UNAVAILABLE',503)
  return json(summarizeWorkerQueue(workers,jobs??[],events??[]))
 }catch(error){return jobFailure(error)}
}