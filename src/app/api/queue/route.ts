import { localDb, json, jobFailure, JobError } from '@/lib/api-security'

export async function GET() {
  try {
    const { data, error } = await localDb()
      .from('orders')
      .select('estimated_time,revision,print_jobs!inner(revision)')
      .eq('status', 'approved')
      .in('print_jobs.status', ['ready', 'claimed', 'submitted'])
      .limit(1001)

    if (error || !data || data.length >= 1000) {
      throw new JobError('LOCAL_BACKEND_UNAVAILABLE', 503)
    }

    const activeOrders = data.filter(order =>
      order.print_jobs.some(job => job.revision === order.revision),
    )
    return json({
      count: activeOrders.length,
      estimatedTime: activeOrders.reduce(
        (sum, order) => sum + Math.max(0, Number(order.estimated_time) || 0),
        0,
      ),
    })
  } catch (error) {
    return jobFailure(error)
  }
}
