import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,randomBytes,createHash} from 'node:crypto'
import {readFileSync,mkdirSync,rmSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {createClient} from '@supabase/supabase-js'
import {PDFDocument,PDFPage,StandardFonts,rgb} from 'pdf-lib'

const integration=process.env.ARSC_E2E_API_URL&&process.env.ARSC_LOCAL_SUPABASE_URL&&process.env.ARSC_LOCAL_SUPABASE_SERVICE_ROLE_KEY&&process.env.ARSC_LOCAL_SUPABASE_ANON_KEY?test:test.skip
const integrationTimeout=process.env.ARSC_E2E_PHYSICAL==='epson-l3210'?180_000:60_000
integration('Next API + real Node worker + real Supabase full synthetic flow',{timeout:integrationTimeout},async()=>{
 const base=process.env.ARSC_E2E_API_URL??'http://127.0.0.1:3100'
 const apiUrl=new URL(base)
 if(apiUrl.hostname!=='127.0.0.1'){
  assert.match(apiUrl.origin,/^https:\/\/arsc-printing-[a-z0-9-]+-arsc2526\.vercel\.app$/)
  assert.equal(new URL(process.env.ARSC_LOCAL_SUPABASE_URL!).origin,'https://hibojpijrkzgyqdxkuoe.supabase.co')
  assert.equal(process.env.ARSC_DB_SCHEMA,'arsc_printing')
  assert.equal(process.env.ARSC_STORAGE_BUCKET,'arsc_printing_documents')
  assert.notEqual(process.env.ARSC_E2E_PHYSICAL,'epson-l3210')
 }
 const backend=createClient(process.env.ARSC_LOCAL_SUPABASE_URL!,process.env.ARSC_LOCAL_SUPABASE_SERVICE_ROLE_KEY!,{db:{schema:process.env.ARSC_DB_SCHEMA??'public'},auth:{persistSession:false}})
 let testUserId:string|undefined
 let testWorkerId:string|undefined
 let testOrderId:string|undefined
 let workerStateDir:string|undefined
 try {
 const email=`arsc-${randomUUID()}@synthetic.invalid`,password=randomBytes(32).toString('hex')
 const created=await backend.auth.admin.createUser({email,password,email_confirm:true})
 assert.ok(!created.error&&created.data.user,'synthetic auth admin creation must succeed')
 const uid=created.data.user!.id
 testUserId=uid
 const grant=await backend.from('user_roles').insert({user_id:uid,role:'admin'});assert.equal(grant.error,null)
 const login=createClient(process.env.ARSC_LOCAL_SUPABASE_URL!,process.env.ARSC_LOCAL_SUPABASE_ANON_KEY!,{auth:{persistSession:false}})
 const signed=await login.auth.signInWithPassword({email,password});assert.ok(!signed.error&&signed.data.session,'synthetic admin login must succeed')
 const auth={'Authorization':'Bearer '+signed.data.session!.access_token,'Origin':base,'Content-Type':'application/json'}
 const physical=process.env.ARSC_E2E_PHYSICAL==='epson-l3210'
 const printerKey=physical?'epson-l3210':'fake'
 const worker=randomUUID(),secret=randomBytes(32).toString('hex')
 testWorkerId=worker
 const registered=await backend.from('print_workers').insert({id:worker,credential_hash:createHash('sha256').update(secret).digest('hex'),printer_key:printerKey})
 assert.equal(registered.error,null)
 const orderResponse=await fetch(base+'/api/orders',{method:'POST',headers:{Origin:base,'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:JSON.stringify({customer_name:physical?'Nadia Mahasiswa Simulasi':'Synthetic E2E customer',contact:'synthetic-only',copies:physical?1:2,color_mode:'bw',paper_size:'A4'})})
 assert.equal(orderResponse.status,201,'create order')
 const order=await orderResponse.json() as {id:string;status:string;csrfToken:string}
 testOrderId=order.id
 assert.equal(order.status,'pending_verification')
 const cookie=orderResponse.headers.get('set-cookie')!.split(';')[0]
 console.log('E2E order',order.id,'pending_verification')
 let physicalPdf: Uint8Array | null = null
 if(physical){
  const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold)
  const pages=[doc.addPage([595.28,841.89]),doc.addPage([595.28,841.89]),doc.addPage([595.28,841.89])]
  const ink=rgb(0.08,0.12,0.18),muted=rgb(0.32,0.38,0.45),rule=rgb(0.72,0.77,0.82)
  const header=(page:PDFPage,index:number)=>{
   page.drawText('CONTOH TUGAS KULIAH - SIMULASI', {x:58,y:794,size:9,font:bold,color:muted})
   page.drawLine({start:{x:58,y:782},end:{x:537,y:782},thickness:0.7,color:rule})
   page.drawLine({start:{x:58,y:48},end:{x:537,y:48},thickness:0.7,color:rule})
   page.drawText('Dokumen latihan, bukan dokumen akademik resmi', {x:58,y:32,size:8,font,color:muted})
   page.drawText(`${index} / 3`, {x:500,y:32,size:8,font,color:muted})
  }
  const cover=pages[0];header(cover,1)
  cover.drawText('LEMBAR JUDUL', {x:58,y:720,size:11,font:bold,color:muted})
  cover.drawText('Pengelolaan Arsip Digital', {x:58,y:665,size:25,font:bold,color:ink})
  cover.drawText('pada Organisasi Mahasiswa', {x:58,y:630,size:21,font:bold,color:ink})
  cover.drawText('Tugas simulasi - Manajemen Informasi', {x:58,y:588,size:13,font,color:muted})
  cover.drawText('Disusun oleh', {x:58,y:470,size:11,font,color:muted})
  cover.drawText('Nadia Mahasiswa Simulasi', {x:58,y:446,size:15,font:bold,color:ink})
  cover.drawText('NIM: SIM-2026-001 (fiktif)', {x:58,y:421,size:11,font,color:ink})
  cover.drawText('Kelas: Contoh A', {x:58,y:400,size:11,font,color:ink})
  cover.drawText('Fakultas dan institusi: tidak dicantumkan', {x:58,y:379,size:11,font,color:ink})
  cover.drawText('Naskah ini dibuat hanya untuk uji alur cetak A4.', {x:58,y:120,size:10,font,color:muted})
  const approval=pages[1];header(approval,2)
  approval.drawText('LEMBAR PERSETUJUAN (SIMULASI)', {x:58,y:715,size:18,font:bold,color:ink})
  approval.drawText('Judul: Pengelolaan Arsip Digital pada Organisasi Mahasiswa', {x:58,y:673,size:11,font,color:ink})
  approval.drawText('Identitas dan pihak penilai di bawah ini sepenuhnya fiktif.', {x:58,y:647,size:10,font,color:muted})
  approval.drawText('Disusun oleh: Nadia Mahasiswa Simulasi', {x:58,y:613,size:11,font,color:ink})
  approval.drawText('Nomor simulasi: SIM-2026-001', {x:58,y:591,size:11,font,color:ink})
  approval.drawText('Pernyataan: halaman ini bukan pengesahan resmi dan tidak memuat tanda tangan.', {x:58,y:558,size:10,font,color:ink})
  approval.drawText('Penyusun (simulasi)', {x:75,y:397,size:10,font,color:ink})
  approval.drawText('Penilai (simulasi)', {x:335,y:397,size:10,font,color:ink})
  approval.drawLine({start:{x:75,y:330},end:{x:240,y:330},thickness:0.8,color:ink})
  approval.drawLine({start:{x:335,y:330},end:{x:500,y:330},thickness:0.8,color:ink})
  approval.drawText('TANPA TANDA TANGAN', {x:93,y:309,size:8,font:bold,color:muted})
  approval.drawText('TANPA TANDA TANGAN', {x:353,y:309,size:8,font:bold,color:muted})
  approval.drawText('Tanggal simulasi: 26 November 2026', {x:58,y:246,size:10,font,color:muted})
  const essay=pages[2];header(essay,3)
  essay.drawText('RINGKASAN DAN PEMBAHASAN', {x:58,y:715,size:17,font:bold,color:ink})
  essay.drawText('Pengelolaan Arsip Digital pada Organisasi Mahasiswa', {x:58,y:681,size:12,font:bold,color:ink})
  const lines=[
   'Pendahuluan',
   'Organisasi mahasiswa menghasilkan surat, notula, proposal, dan laporan kegiatan.',
   'Jika berkas hanya tersimpan pada perangkat pribadi, pengurus berikutnya sulit',
   'menemukan riwayat keputusan. Arsip digital memberi cara teratur untuk menyimpan',
   'dan mencari dokumen, selama akses dan salinannya dikelola dengan baik.',
   '',
   'Pembahasan',
   'Langkah pertama adalah menetapkan struktur folder yang sederhana berdasarkan',
   'tahun, kegiatan, dan jenis dokumen. Setiap berkas perlu nama yang konsisten,',
   'tanggal, pemilik proses, serta status versi. Dokumen final dipisahkan dari draf',
   'agar anggota tidak keliru memakai berkas yang belum disetujui.',
   '',
   'Hak akses sebaiknya mengikuti tugas. Pengurus dapat menyunting dokumen kerja,',
   'sementara anggota lain memperoleh akses baca sesuai kebutuhan. Tautan berbagi',
   'perlu dibatasi dan ditinjau kembali setelah masa kepengurusan berakhir. Salinan',
   'cadangan berkala juga perlu diuji pemulihannya, bukan hanya dibuat.',
   '',
   'Kesimpulan dan saran',
   'Arsip digital bermanfaat ketika tata nama, versi, akses, dan pencadangan berjalan',
   'bersama. Organisasi dapat memulai dengan panduan singkat, penanggung jawab arsip,',
   'dan pemeriksaan berkala. Uji ini memakai isi fiktif untuk memeriksa tata letak,',
   'keterbacaan, tiga halaman A4, dan alur dari unggah web sampai antrean printer.'
  ]
  let y=648
  for(const line of lines){
   if(line===''){y-=10;continue}
   const section=['Pendahuluan','Pembahasan','Kesimpulan dan saran'].includes(line)
   essay.drawText(line,{x:58,y,size:section?11:10,font:section?bold:font,color:ink})
   y-=section?22:17
  }
  physicalPdf=await doc.save()
  assert.equal(doc.getPageCount(),3,'physical document must be exactly three A4 pages')
  if(process.env.ARSC_E2E_DOCUMENT_PDF)writeFileSync(process.env.ARSC_E2E_DOCUMENT_PDF,physicalPdf)
 }
 for(const [kind,name,mime] of [['document',physical?'website-paper-test.pdf':'minimal.pdf','application/pdf'],['proof','proof.png','image/png']]){
  const fileBytes=kind==='document'&&physicalPdf
   ? physicalPdf.buffer.slice(physicalPdf.byteOffset,physicalPdf.byteOffset+physicalPdf.byteLength) as ArrayBuffer
   : readFileSync('tests/fixtures/'+name)
  const form=new FormData();form.set('orderId',order.id);form.set('kind',kind);form.set('file',new Blob([fileBytes],{type:mime}),name)
  const response=await fetch(base+'/api/upload',{method:'POST',headers:{Origin:base,Cookie:cookie,'X-CSRF-Token':order.csrfToken},body:form})
  const result=await response.json();assert.equal(response.status,200,`upload ${kind}: ${JSON.stringify(result)}`)
  if(kind==='document'){assert.equal(result.actualPages,physical?3:1);assert.equal(result.amountDue,physical?1500:1000)}
 }
 const act=async(body:Record<string,unknown>)=>{
  const response=await fetch(base+`/api/admin/orders/${order.id}/action`,{method:'POST',headers:auth,body:JSON.stringify(body)})
  const result=await response.json();assert.equal(response.status,200,`admin ${body.action}: ${JSON.stringify(result)}`);return result
 }
 const verified=await act({action:'verify_payment',expectedVersion:2})
 const approved=await act({action:'approve',expectedVersion:verified.order.version,workerId:worker,printerKey})
 console.log('E2E approved job',approved.job.id,'ready')
 for(const [kind,mime] of [['document','application/pdf'],['proof','image/png']]){
  const endpoint=base+`/api/admin/orders/${order.id}/document?kind=${kind}`
  const denied=await fetch(endpoint)
  assert.ok([401,403].includes(denied.status),'guest cannot open private files')
  const signed=await fetch(endpoint,{headers:auth})
  assert.equal(signed.status,200)
  const file=await fetch((await signed.json()).url)
  assert.equal(file.status,200)
  assert.match(file.headers.get('content-type')??'',new RegExp(mime))
  assert.ok((await file.arrayBuffer()).byteLength>0)
 }
 const code=`import {PrintWorker} from './worker/main.mjs';import {FakePrinterAdapter} from './worker/fake-printer.mjs';
 const dir=process.env.ARSC_E2E_STATE;
 const printer=new FakePrinterAdapter({receiptsDir:dir+'/receipts'});
 const w=new PrintWorker({workerId:process.env.ARSC_E2E_WORKER,workerSecret:process.env.ARSC_E2E_SECRET,apiBaseUrl:process.env.ARSC_E2E_BASE,stateDir:dir+'/state',tempDir:dir+'/temp',printer,allowedOrigins:[process.env.ARSC_LOCAL_SUPABASE_URL]});
 if(!w.state.acquireLock(w.workerId))throw Error('lock');
 try{const job=await w.claimJob();if(!job)throw Error('no claim');const result=await w.processJob(job);console.log(JSON.stringify({status:result.status,success:result.success,jobId:job.id}));if(!result.success)process.exitCode=1;}finally{w.stopHeartbeat();w.state.releaseLock();}`
 const stateRoot=process.env.ARSC_E2E_STATE_ROOT??'E:/OpenBot/tmp/arsc-printing-e2e'
 mkdirSync(stateRoot,{recursive:true})
 const state=path.join(stateRoot,randomUUID());mkdirSync(state,{recursive:true});workerStateDir=state
 if(physical){
  const env={
   ARSC_WORKER_ID:worker,ARSC_WORKER_SECRET:secret,PRINTER_KEY:printerKey,CUPS_QUEUE:'ARSC_L3210',
   ARSC_WORKER_DATA_DIR:`./test-state-e2e/${worker}`,ARSC_WORKER_API_ORIGIN:process.env.ARSC_E2E_WORKER_API_ORIGIN??base,
   ARSC_WORKER_STORAGE_ORIGIN:process.env.ARSC_E2E_WORKER_STORAGE_ORIGIN??process.env.ARSC_LOCAL_SUPABASE_URL,
   ARSC_WORKER_SIGNED_STORAGE_ORIGIN:process.env.ARSC_E2E_WORKER_SIGNED_STORAGE_ORIGIN??process.env.ARSC_LOCAL_SUPABASE_URL,
  }
  const launch='Object.assign(process.env,'+JSON.stringify(env)+'); await import("./code/run-cups.mjs"); if(process.exitCode==null||process.exitCode===0){const fs=await import("node:fs"),path=await import("node:path"),root=path.resolve("test-state-e2e"),target=path.resolve(root,'+JSON.stringify(worker)+');if(path.dirname(target)!==root||! /^[a-f0-9-]{36}$/.test(path.basename(target)))throw Error("Unsafe physical E2E cleanup target");fs.rmSync(target,{recursive:true,force:true})}'
  const run=spawnSync('ssh',['-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','t530-arsc',
   'cd "$HOME/arsc-printing-worker" && node --input-type=module - --once'],
   {input:launch,encoding:'utf8',timeout:150000})
  assert.equal(run.status,0,'physical worker failed: '+run.stdout+' '+run.stderr)
 }else{
  const run=spawnSync(process.execPath.includes('bun')?'node':process.execPath,['--input-type=module','-e',code],{cwd:process.cwd(),encoding:'utf8',timeout:60000,env:{...process.env,ARSC_E2E_STATE:state,ARSC_E2E_WORKER:worker,ARSC_E2E_SECRET:secret,ARSC_E2E_BASE:base}})
  assert.equal(run.status,0,'real Node worker must finish: '+run.stdout+' '+run.stderr)
  assert.equal(JSON.parse(run.stdout.trim()).status,'backend_completed')
 }
 if(physical){
  const {data:physicalJob}=await backend.from('print_jobs').select('status,backend_job_id').eq('id',approved.job.id).single()
  assert.equal(physicalJob?.status,'backend_completed')
  assert.match(physicalJob?.backend_job_id??'',/^ARSC_L3210-\d+$/)
  console.log('CUPS receipt:',physicalJob?.backend_job_id)
  const stored=await backend.from('orders').select('file_path,payment_proof_path').eq('id',order.id).single()
  const paths=[stored.data?.file_path,stored.data?.payment_proof_path].filter((value):value is string=>Boolean(value))
  const removed=paths.length?await backend.storage.from(process.env.ARSC_STORAGE_BUCKET??'documents').remove(paths):{error:null}
  if(stored.error||removed.error){console.warn('Synthetic E2E storage cleanup needs operator follow-up');return}
  const cleanup=[
   await backend.from('print_job_events').delete().eq('job_id',approved.job.id),
   await backend.from('print_jobs').delete().eq('id',approved.job.id),
   await backend.from('orders').delete().eq('id',order.id),
   await backend.from('print_workers').delete().eq('id',worker),
   await backend.from('user_roles').delete().eq('user_id',uid),
  ]
  if(cleanup.some(result=>result.error)){console.warn('Synthetic E2E row cleanup needs operator follow-up');return}
  const deletedUser=await backend.auth.admin.deleteUser(uid)
  if(deletedUser.error) console.warn('Synthetic E2E auth cleanup needs operator follow-up')
  else console.log('Synthetic E2E rows, private uploads and test identity cleaned')
  return
 }
 const delivered=await act({action:'deliver',expectedVersion:approved.order.version})
 assert.equal(delivered.order.status,'delivered');console.log('E2E order',order.id,'delivered')
 const events=await backend.from('print_job_events').select('type').eq('job_id',approved.job.id).order('created_at')
 console.log('E2E events',events.data?.map(row=>row.type).join(' -> '))
 assert.ok(events.data?.some(row=>row.type==='backend_completed'))
 } finally {
  // Fake-worker E2E data is disposable. Physical jobs are retained on
  // uncertain outcomes so operators can reconcile without losing evidence.
  if(process.env.ARSC_E2E_PHYSICAL!=='epson-l3210'&&testOrderId){
   const stored=await backend.from('orders').select('file_path,payment_proof_path').eq('id',testOrderId).maybeSingle()
   if(!stored.error&&stored.data){
    const files=[stored.data.file_path,stored.data.payment_proof_path].filter((value):value is string=>typeof value==='string'&&value.length>0)
    const removed=files.length?await backend.storage.from(process.env.ARSC_STORAGE_BUCKET??'documents').remove(files):{error:null}
    if(!removed.error){
     const jobs=await backend.from('print_jobs').select('id').eq('order_id',testOrderId)
     let cleanupFailed=Boolean(jobs.error)
     for(const row of jobs.data??[]){
      const jobId=row.id as string
      const events=await backend.from('print_job_events').delete().eq('job_id',jobId)
      const job=await backend.from('print_jobs').delete().eq('id',jobId)
      cleanupFailed ||= Boolean(events.error||job.error)
     }
     if(!cleanupFailed){
      const order=await backend.from('orders').delete().eq('id',testOrderId)
      cleanupFailed=Boolean(order.error)
     }
     if(cleanupFailed)console.warn('Synthetic fake E2E cleanup incomplete; order retained where possible')
    }else console.warn('Synthetic fake E2E storage cleanup incomplete; order retained')
   }else if(stored.error)console.warn('Synthetic fake E2E order lookup failed; rows retained')
  }
  if(process.env.ARSC_E2E_PHYSICAL!=='epson-l3210'){
   if(testWorkerId){const removed=await backend.from('print_workers').delete().eq('id',testWorkerId);if(removed.error)console.warn('Synthetic fake E2E worker cleanup incomplete')}
   if(testUserId){
    const roles=await backend.from('user_roles').delete().eq('user_id',testUserId)
    const user=roles.error?{error:roles.error}:await backend.auth.admin.deleteUser(testUserId)
    if(user.error)console.warn('Synthetic fake E2E identity cleanup incomplete')
   }
  }
  if(workerStateDir){
   const root=path.resolve(process.env.ARSC_E2E_STATE_ROOT??'E:/OpenBot/tmp/arsc-printing-e2e')
   const target=path.resolve(workerStateDir)
   if(target.startsWith(root+path.sep))rmSync(target,{recursive:true,force:true})
  }
 }
})
