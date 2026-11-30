import {memberAuth,JobError,json,jobFailure} from '@/lib/api-security'
export const runtime='nodejs'
const columns='id,pickup_code,status,version,payment_status,amount_due,created_at,estimated_time,copies,pages,actual_pages,paper_size,color_mode,layout,scale_mode,orientation,print_jobs(id,revision,status,created_at)'
export async function GET(request:Request){
 try{
  if(new URL(request.url).search)throw new JobError('INVALID_INPUT',400)
  const {db,user}=await memberAuth(request)
  const {data,error}=await db.from('orders').select(columns).eq('member_id',user.id).order('created_at',{ascending:false}).limit(100)
  if(error)throw new JobError('LOCAL_BACKEND_UNAVAILABLE',503)
  return json({items:(data??[]).map(o=>({...o,pickupCode:o.pickup_code}))})
 }catch(error){return jobFailure(error)}
}
