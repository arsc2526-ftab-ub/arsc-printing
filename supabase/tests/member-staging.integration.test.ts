import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID,createHash} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {createClient} from '@supabase/supabase-js'
import {PrintWorker} from '../../worker/main.mjs'
import {FakePrinterAdapter} from '../../worker/fake-printer.mjs'

const base=process.env.ARSC_E2E_API_URL
const url=process.env.ARSC_LOCAL_SUPABASE_URL
const service=process.env.ARSC_LOCAL_SUPABASE_SERVICE_ROLE_KEY
const anon=process.env.ARSC_LOCAL_SUPABASE_ANON_KEY
const opEmail=process.env.ARSC_TEST_OPERATOR_EMAIL
const opPassword=process.env.ARSC_TEST_OPERATOR_PASSWORD
const memberEmail=process.env.ARSC_TEST_MEMBER_EMAIL
const memberPassword=process.env.ARSC_TEST_MEMBER_PASSWORD
const integration=base&&url&&service&&anon&&opEmail&&opPassword&&memberEmail&&memberPassword?test:test.skip

integration('staging member and guest authorization + real worker API flow',{timeout:180_000},async()=>{
  assert.equal(new URL(base!).hostname,'127.0.0.1','test must target the local bridge to isolated arsc-test')
  assert.equal(new URL(url!).origin,'https://hibojpijrkzgyqdxkuoe.supabase.co')
  assert.equal(process.env.ARSC_DB_SCHEMA,'arsc_printing')
  assert.equal(process.env.ARSC_STORAGE_BUCKET,'arsc_printing_documents')
  const backend=createClient(url!,service!,{db:{schema:'arsc_printing'},auth:{persistSession:false}})
  const anonClient=createClient(url!,anon!,{auth:{persistSession:false}})
  const signIn=async(email:string,password:string)=>{
    const {data,error}=await anonClient.auth.signInWithPassword({email,password})
    assert.equal(error,null,'staging test account must authenticate')
    assert.ok(data.session)
    return data.session!.access_token
  }
  const operator=await signIn(opEmail!,opPassword!)
  const member=await signIn(memberEmail!,memberPassword!)
  const memberDataClient=createClient(url!,anon!,{db:{schema:'arsc_printing'},global:{headers:{Authorization:`Bearer ${member}`}},auth:{persistSession:false,autoRefreshToken:false}})
  const operatorHeaders={Authorization:`Bearer ${operator}`,Origin:base!,'Content-Type':'application/json'}
  const memberHeaders={Authorization:`Bearer ${member}`,Origin:base!,'Content-Type':'application/json'}
  const workerId=randomUUID(),workerSecret=randomBytes(32).toString('hex')
  const insertedWorker=await backend.from('print_workers').insert({id:workerId,credential_hash:createHash('sha256').update(workerSecret).digest('hex'),printer_key:'fake'})
  assert.equal(insertedWorker.error,null)
  const createdOrders:string[]=[]
  const temp=mkdtempSync(path.join(tmpdir(),'arsc-member-staging-'))
  const pdf=readFileSync('tests/fixtures/minimal.pdf')
  const proof=readFileSync('tests/fixtures/proof.png')
  const createOrder=async(headers:Record<string,string>,auth:boolean)=>{
    const response=await fetch(`${base}/api/orders`,{method:'POST',headers:{...headers,'Idempotency-Key':randomUUID()},body:JSON.stringify({customer_name:auth?'Synthetic member':'Synthetic guest',contact:'synthetic-only',copies:1,color_mode:'bw',paper_size:'A4'})})
    assert.equal(response.status,201)
    const result=await response.json() as {id:string;status:string;csrfToken?:string}
    createdOrders.push(result.id)
    return {result,cookie:response.headers.get('set-cookie')?.split(';')[0]??''}
  }
  const upload=async(id:string,kind:'document'|'proof',bytes:Buffer,headers:Record<string,string>,cookie='')=>{
    const copy=new Uint8Array(bytes.byteLength);copy.set(bytes)
    const form=new FormData();form.append('orderId',id);form.append('kind',kind);form.append('file',new Blob([copy.buffer],{type:kind==='document'?'application/pdf':'image/png'}),kind==='document'?'synthetic.pdf':'synthetic.png')
    const uploadHeaders=Object.fromEntries(Object.entries(headers).filter(([key])=>key.toLowerCase()!=='content-type'))
    const response=await fetch(`${base}/api/upload`,{method:'POST',headers:{...uploadHeaders,...(cookie?{Cookie:cookie}:{})},body:form})
    assert.equal(response.status,200,`synthetic ${kind} upload should succeed`)
    return response.json()
  }
  try{
    const memberOrder=await createOrder(memberHeaders,true)
    const guestOrder=await createOrder({'Origin':base!,'Content-Type':'application/json'},false)
    const directRls=await memberDataClient.from('orders').select('id')
    assert.equal(directRls.error,null)
    assert.deepEqual(directRls.data,[],'member has no direct table read; owner filtering is server-side')
    const memberOwn=await fetch(`${base}/api/orders?id=${memberOrder.result.id}`,{headers:{Authorization:`Bearer ${member}`}})
    assert.equal(memberOwn.status,200)
    const memberOther=await fetch(`${base}/api/orders?id=${guestOrder.result.id}`,{headers:{Authorization:`Bearer ${member}`}})
    assert.equal(memberOther.status,403)
    assert.equal((await fetch(`${base}/api/admin/orders`,{headers:{Authorization:`Bearer ${member}`}})).status,403)
    assert.equal((await fetch(`${base}/api/admin/orders/${memberOrder.result.id}/document?kind=document`,{headers:{Authorization:`Bearer ${member}`}})).status,403)
    const historyResponse=await fetch(`${base}/api/member/orders`,{headers:{Authorization:`Bearer ${member}`} })
    assert.equal(historyResponse.status,200)
    const history=await historyResponse.json() as {items:Array<{id:string}>}
    assert.ok(history.items.some(order=>order.id===memberOrder.result.id))
    assert.ok(!history.items.some(order=>order.id===guestOrder.result.id),'member history must omit guest orders')

    await upload(memberOrder.result.id,'document',pdf,memberHeaders)
    const memberState=await backend.from('orders').select('id,status,payment_status,member_id,member_auto_print,version,print_jobs(id,status,printer_key)').eq('id',memberOrder.result.id).single()
    assert.equal(memberState.error,null)
    assert.equal(memberState.data.status,'queued')
    assert.equal(memberState.data.payment_status,'pending')
    assert.equal(memberState.data.member_auto_print,true)
    assert.ok(memberState.data.print_jobs?.some((job:{status:string})=>job.status==='ready'))

    const guestCookie=guestOrder.cookie
    assert.ok(guestCookie)
    const guestCsrf=guestOrder.result.csrfToken!
    const guestAuth={'Origin':base!,'Content-Type':'application/json','X-CSRF-Token':guestCsrf}
    await upload(guestOrder.result.id,'document',pdf,guestAuth,guestCookie)
    await upload(guestOrder.result.id,'proof',proof,guestAuth,guestCookie)
    const guestBefore=await backend.from('orders').select('status,payment_status,version,print_jobs(id)').eq('id',guestOrder.result.id).single()
    assert.equal(guestBefore.data?.status,'pending_verification')
    assert.equal(guestBefore.data?.payment_status,'pending')
    assert.equal(guestBefore.data?.print_jobs?.length??0,0)
    const verified=await fetch(`${base}/api/admin/orders/${guestOrder.result.id}/action`,{method:'POST',headers:operatorHeaders,body:JSON.stringify({action:'verify_payment',expectedVersion:guestBefore.data!.version})})
    assert.equal(verified.status,200)
    const approved=await fetch(`${base}/api/admin/orders/${guestOrder.result.id}/action`,{method:'POST',headers:operatorHeaders,body:JSON.stringify({action:'approve',expectedVersion:guestBefore.data!.version+1,workerId,printerKey:'fake'})})
    assert.equal(approved.status,200)
    const guestAfter=await backend.from('orders').select('status,payment_status,print_jobs(id,status)').eq('id',guestOrder.result.id).single()
    assert.equal(guestAfter.data?.status,'approved')
    assert.equal(guestAfter.data?.payment_status,'verified')
    assert.ok(guestAfter.data?.print_jobs?.some((job:{status:string})=>job.status==='ready'))

    const list=await fetch(`${base}/api/admin/orders?page=1`,{headers:{Authorization:`Bearer ${operator}`}})
    assert.equal(list.status,200)
    const listBody=await list.json() as {items:Array<{id:string;memberStatus:string;payment_status:string}>}
    const listed=listBody.items.find(order=>order.id===memberOrder.result.id)
    assert.equal(listed?.memberStatus,'verified')
    assert.equal(listed?.payment_status,'pending')

    const worker=new PrintWorker({workerId,workerSecret,apiBaseUrl:base!,allowedOrigins:[url!],storageOrigin:url!,stateDir:path.join(temp,'state'),tempDir:path.join(temp,'downloads'),printer:new FakePrinterAdapter({printerKey:'fake',receiptsDir:path.join(temp,'receipts')})})
    assert.equal(worker.state.acquireLock(workerId),true)
    try{
      const claimed=await worker.claimJob()
      assert.ok(claimed)
      assert.equal(claimed.orderId,memberOrder.result.id,'unpaid verified-member job must be claimable')
      const completion=await worker.processJob(claimed)
      assert.equal(completion.success,true)
      assert.equal(completion.status,'backend_completed')
    }finally{worker.stopHeartbeat();worker.state.releaseLock()}

    const memberOrderNow=await backend.from('orders').select('version').eq('id',memberOrder.result.id).single()
    const markPaid=await fetch(`${base}/api/admin/orders/${memberOrder.result.id}/action`,{method:'POST',headers:operatorHeaders,body:JSON.stringify({action:'verify_payment',expectedVersion:memberOrderNow.data!.version})})
    assert.equal(markPaid.status,200,'operator can record payment for a member order without blocking print')
    const paid=await backend.from('orders').select('payment_status').eq('id',memberOrder.result.id).single()
    assert.equal(paid.data?.payment_status,'verified')
  }finally{
    const testJobs=await backend.from('print_jobs').select('id').in('order_id',createdOrders)
    const jobIds=(testJobs.data??[]).map(j=>j.id)
    if(jobIds.length)await backend.from('print_job_events').delete().in('job_id',jobIds)
    if(createdOrders.length)await backend.from('print_jobs').delete().in('order_id',createdOrders)
    for(const id of createdOrders){
      const row=await backend.from('orders').select('file_path,payment_proof_path').eq('id',id).maybeSingle()
      const paths=[row.data?.file_path,row.data?.payment_proof_path].filter((p):p is string=>!!p)
      if(paths.length){const removed=await backend.storage.from(process.env.ARSC_STORAGE_BUCKET!).remove(paths);assert.equal(removed.error,null,'test-owned storage objects must be removed')}
    }
    if(createdOrders.length){
      const deleted=await backend.from('orders').delete().in('id',createdOrders)
      assert.equal(deleted.error,null)
      const remain=await backend.from('orders').select('id').in('id',createdOrders)
      assert.deepEqual(remain.data,[],'test-owned orders must be removed')
    }
    const workerDeleted=await backend.from('print_workers').delete().eq('id',workerId)
    assert.equal(workerDeleted.error,null)
    rmSync(temp,{recursive:true,force:true})
  }
})
