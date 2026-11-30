import {adminAuth,JobError,json,jobFailure} from '@/lib/api-security'
import {rpc} from '@/lib/print-jobs'
import {searchParams} from '@/lib/admin-api'
export async function GET(request:Request){try{
 const {db}=await adminAuth(request),result=await rpc(db,'admin_order_search',searchParams(new URL(request.url).searchParams))
 const items=Array.isArray(result?.items)?result.items:[],ids=items.map((o:Record<string,unknown>)=>o.id).filter((id):id is string=>typeof id==='string')
 if(!ids.length)return json(result)
 const {data,error}=await db.from('orders').select('id,member_id,member_auto_print').in('id',ids)
 if(error)throw new JobError('LOCAL_BACKEND_UNAVAILABLE',503)
 const memberIds=[...new Set((data??[]).map(o=>o.member_id).filter((id):id is string=>typeof id==='string'))]
 const memberships=memberIds.length?await db.from('member_memberships').select('user_id,status').in('user_id',memberIds):{data:[],error:null}
 if(memberships.error)throw new JobError('LOCAL_BACKEND_UNAVAILABLE',503)
 const memberStatus=new Map((memberships.data??[]).map(m=>[m.user_id,m.status]))
 const statusById=new Map((data??[]).map(o=>[o.id,o.member_id?memberStatus.get(o.member_id)??'unverified_member':'guest']))
 return json({...result,items:items.map((o:Record<string,unknown>)=>({...o,memberStatus:statusById.get(String(o.id))??'guest'}))})
}catch(error){return jobFailure(error)}}
