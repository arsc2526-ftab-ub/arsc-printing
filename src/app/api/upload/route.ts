import {randomUUID} from 'node:crypto'
import {z} from 'zod'
import {assertOrigin,customerAuth,memberAuth,readJson,JobError,json,jobFailure,storageBucket} from '@/lib/api-security'
import {canUploadToOrder,canonicalPath,computePrice,estimatePrintTime,readUpload,sanitizeFileName,validateFile} from '@/lib/storage'
import {rpc} from '@/lib/print-jobs'

export const runtime='nodejs'

const finalizeSchema=z.object({
 orderId:z.string().uuid(),
 kind:z.enum(['document','proof']),
 path:z.string().min(1).max(300),
 fileName:z.string().trim().min(1).max(128),
 mime:z.enum(['application/pdf','image/png','image/jpeg']),
}).strict()

export async function POST(request:Request){
 try{
  assertOrigin(request)
  // Validate member credentials before parsing body; guests use capability+CSRF.
  const member=request.headers.has('authorization')?await memberAuth(request):null
  if(!member&&!/^[a-f0-9]{64}$/.test(request.headers.get('x-csrf-token')??''))throw new JobError('FORBIDDEN',403)

  const contentType=request.headers.get('content-type')??''
  if(contentType.startsWith('application/json')){
   // Direct-to-private-bucket finalize mode (bypasses Vercel 4.5 MB serverless body limit).
   const parsed=finalizeSchema.safeParse(await readJson(request))
   if(!parsed.success)throw new JobError('INVALID_INPUT',400)
   const {orderId,kind,path:rawPath,fileName,mime}=parsed.data
   const {db,order}=await customerAuth(request,orderId,true)
   if(!canUploadToOrder(order,kind))throw new JobError('INVALID_TRANSITION')
   const path=canonicalPath(order.id,kind,rawPath)

   const {data:blob,error:downloadError}=await db.storage.from(storageBucket).download(path)
   if(downloadError||!blob)throw new JobError('FILE_INVALID',400)
   const bytes=new Uint8Array(await blob.arrayBuffer())

   let validated:Awaited<ReturnType<typeof validateFile>>
   try{
    validated=await validateFile(kind,bytes,mime)
   }catch(validationError){
    await db.storage.from(storageBucket).remove([path]).catch(()=>{})
    throw validationError
   }

   const old=kind==='document'?order.file_path:order.payment_proof_path
   if(old){
    if(old!==path&&!(kind==='document'&&order.file_sha256===validated.sha256)){
     await db.storage.from(storageBucket).remove([path]).catch(()=>{})
     throw new JobError('IDEMPOTENCY_CONFLICT')
    }
    if(kind==='document'&&order.member_id){
     if(!member||member.user.id!==order.member_id)throw new JobError('FORBIDDEN',403)
     await rpc(db,'member_enqueue_order',{p_order:order.id,p_member:member.user.id})
    }
    return json({uploaded:true,actualPages:order.actual_pages,amountDue:order.amount_due})
   }

   const amount=kind==='document'?computePrice(validated.pages!,order.copies,order.color_mode,order.layout):order.amount_due
   const patch=kind==='document'?{
    file_path:path,file_name:sanitizeFileName(fileName),file_sha256:validated.sha256,file_size:validated.size,file_mime:validated.mime,
    actual_pages:validated.pages,pages:validated.pages,amount_due:amount,
    estimated_time:estimatePrintTime(validated.pages!,order.copies,order.color_mode,order.layout),
    file_deleted:false,file_url:null,payment_status:'pending',verified_by:null,verified_at:null,
   }:{payment_proof_path:path,payment_proof_deleted:false,payment_proof_url:null,payment_status:'pending',verified_by:null,verified_at:null}

   const {data,error}=await db.from('orders').update({...patch,version:order.version+1}).eq('id',order.id).eq('version',order.version).eq('status',order.status).select('id').maybeSingle()
   if(error||!data){
    const cleanup=await db.storage.from(storageBucket).remove([path])
    if(cleanup.error)throw new JobError('STORAGE_DELETE_PENDING',503)
    throw new JobError('STALE_VERSION')
   }
   if(kind==='document'&&order.member_id){
    if(!member||member.user.id!==order.member_id)throw new JobError('FORBIDDEN',403)
    await rpc(db,'member_enqueue_order',{p_order:order.id,p_member:member.user.id})
   }
   return json({uploaded:true,actualPages:validated.pages,amountDue:amount})
  }

  const raw=await readUpload(request)
  const {db,order}=await customerAuth(request,raw.id,true)
  if(!canUploadToOrder(order,raw.kind))throw new JobError('INVALID_TRANSITION')
  const upload={...raw,...await validateFile(raw.kind,raw.bytes,raw.file.type)}
  const old=upload.kind==='document'?order.file_path:order.payment_proof_path
  const suffix=upload.sha256+(upload.mime==='application/pdf'?'.pdf':upload.mime==='image/png'?'.png':'.jpg')
  if(old){
   if(!old.endsWith('_'+suffix))throw new JobError('IDEMPOTENCY_CONFLICT')
   if(upload.kind==='document'&&order.member_id){
    if(!member||member.user.id!==order.member_id)throw new JobError('FORBIDDEN',403)
    await rpc(db,'member_enqueue_order',{p_order:order.id,p_member:member.user.id})
   }
   return json({uploaded:true,actualPages:order.actual_pages,amountDue:order.amount_due})
  }
  const path='orders/'+order.id+'/'+upload.kind+'/'+randomUUID()+'_'+suffix
  const amount=upload.kind==='document'?computePrice(upload.pages!,order.copies,order.color_mode,order.layout):order.amount_due
  const {error:storageError}=await db.storage.from(storageBucket).upload(path,upload.bytes,{contentType:upload.mime,cacheControl:'0',upsert:false})
  if(storageError)throw new JobError('LOCAL_BACKEND_UNAVAILABLE',503)
  const patch=upload.kind==='document'?{
   file_path:path,file_name:sanitizeFileName(upload.file.name),file_sha256:upload.sha256,file_size:upload.size,file_mime:upload.mime,
   actual_pages:upload.pages,pages:upload.pages,amount_due:amount,
   estimated_time:estimatePrintTime(upload.pages!,order.copies,order.color_mode,order.layout),
   file_deleted:false,file_url:null,payment_status:'pending',verified_by:null,verified_at:null,
  }:{payment_proof_path:path,payment_proof_deleted:false,payment_proof_url:null,payment_status:'pending',verified_by:null,verified_at:null}
  const {data,error}=await db.from('orders').update({...patch,version:order.version+1}).eq('id',order.id).eq('version',order.version).eq('status',order.status).select('id').maybeSingle()
  if(error||!data){
   const cleanup=await db.storage.from(storageBucket).remove([path])
   if(cleanup.error)throw new JobError('STORAGE_DELETE_PENDING',503)
   throw new JobError('STALE_VERSION')
  }
  if(upload.kind==='document'&&order.member_id){
   if(!member||member.user.id!==order.member_id)throw new JobError('FORBIDDEN',403)
   await rpc(db,'member_enqueue_order',{p_order:order.id,p_member:member.user.id})
  }
  return json({uploaded:true,actualPages:upload.pages,amountDue:amount})
 }catch(error){return jobFailure(error)}
}