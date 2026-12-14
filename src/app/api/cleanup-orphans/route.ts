import {requireCron,localDb,json,jobFailure} from '@/lib/api-security'
import {cleanupExpired} from '@/lib/storage'

async function handleCleanupOrphans(request:Request){
 try{
  requireCron(request)
  // Never infer orphan status from a root-bucket listing: in-flight uploads may not be linked yet.
  // Until a transactional upload manifest exists, this endpoint only cleans referenced expired files.
  return json({...await cleanupExpired(localDb()),mode:'referenced_expired_only',orphanSweep:'disabled'})
 }catch(error){return jobFailure(error)}
}

export async function GET(request:Request){return handleCleanupOrphans(request)}
export async function POST(request:Request){return handleCleanupOrphans(request)}