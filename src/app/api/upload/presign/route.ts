import {z} from 'zod'
import {assertOrigin,customerAuth,memberAuth,readJson,JobError,json,jobFailure,storageBucket} from '@/lib/api-security'
import {canUploadToOrder,presignUploadPath} from '@/lib/storage'

export const runtime='nodejs'

const presignSchema=z.object({
 orderId:z.string().uuid(),
 kind:z.enum(['document','proof']),
 fileName:z.string().trim().min(1).max(128),
 mime:z.enum(['application/pdf','image/png','image/jpeg']),
 size:z.number().int().positive(),
}).strict()

export async function POST(request:Request){
 try{
  assertOrigin(request)
  const member=request.headers.has('authorization')?await memberAuth(request):null
  if(!member&&!/^[a-f0-9]{64}$/.test(request.headers.get('x-csrf-token')??''))throw new JobError('FORBIDDEN',403)
  const parsed=presignSchema.safeParse(await readJson(request))
  if(!parsed.success)throw new JobError('INVALID_INPUT',400)
  const {orderId,kind,mime,size}=parsed.data
  const maxBytes=(kind==='document'?10:5)*1024*1024
  if(size>maxBytes)throw new JobError('PAYLOAD_TOO_LARGE',413)
  if(kind==='document'&&mime!=='application/pdf')throw new JobError('FILE_INVALID',400)
  if(kind==='proof'&&!['image/png','image/jpeg'].includes(mime))throw new JobError('FILE_INVALID',400)

  const {db,order}=await customerAuth(request,orderId,true)
  if(!canUploadToOrder(order,kind))throw new JobError('INVALID_TRANSITION')

  const path=presignUploadPath(order.id,kind,mime)
  const {data,error}=await db.storage.from(storageBucket).createSignedUploadUrl(path)
  if(error||!data)throw new JobError('LOCAL_BACKEND_UNAVAILABLE',503)
  return json({path:data.path??path,token:data.token,signedUrl:data.signedUrl,expiresIn:120})
 }catch(error){return jobFailure(error)}
}