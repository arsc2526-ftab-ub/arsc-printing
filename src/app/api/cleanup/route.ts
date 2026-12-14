import {requireCron,localDb,json,jobFailure} from '@/lib/api-security'
import {cleanupExpired} from '@/lib/storage'

async function handleCleanup(request:Request){
 try{requireCron(request);return json(await cleanupExpired(localDb()))}catch(error){return jobFailure(error)}
}

export async function GET(request:Request){return handleCleanup(request)}
export async function POST(request:Request){return handleCleanup(request)}