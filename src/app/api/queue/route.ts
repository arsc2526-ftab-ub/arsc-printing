import { localDb, json, jobFailure, JobError } from '@/lib/api-security'
import { summarizePublicQueue } from '@/lib/queue-summary'

export async function GET() {
  try {
    const { data, error } = await localDb()
      .from('orders')
      .select('estimated_time,revision,print_jobs!inner(revision,status,created_at)')
      .in('status', ['approved', 'queued'])
      .in('print_jobs.status', ['ready', 'claimed', 'submitted'])
      .limit(1001)

    if (error || !data || data.length >= 1000) {
      throw new JobError('LOCAL_BACKEND_UNAVAILABLE', 503)
    }

    return json(summarizePublicQueue(data))
  } catch (error) {
    return jobFailure(error)
  }
}