import {createClient} from '@supabase/supabase-js'
export class JobError extends Error {
  constructor(public code:string,public status=409){super(code)}
}
const schemaName=process.env.ARSC_DB_SCHEMA??'public'
if(!/^[a-z][a-z0-9_]{0,62}$/.test(schemaName))throw new Error('Invalid ARSC_DB_SCHEMA')
export const storageBucket=process.env.ARSC_STORAGE_BUCKET??'documents'
if(!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(storageBucket))throw new Error('Invalid ARSC_STORAGE_BUCKET')
export function localUrl() {
  const value=process.env.ARSC_LOCAL_SUPABASE_URL
  try {
    const u=new URL(value??'')
    if(!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/'){
      if(process.env.ARSC_LOCAL_MODE==='true'){
        if(u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname))return u.origin
      }else{
        const ref=process.env.ARSC_SUPABASE_PROJECT_REF??''
        if(/^[a-z0-9]{20}$/.test(ref)&&u.origin===`https://${ref}.supabase.co`&&process.env.ARSC_DB_SCHEMA==='arsc_printing'&&process.env.ARSC_STORAGE_BUCKET==='arsc_printing_documents')return u.origin
      }
    }
  }catch{/* fail closed */}
  throw new JobError('LOCAL_BACKEND_UNAVAILABLE',503)
}
export function localDb(){
  if(typeof window!=='undefined')throw new JobError('FORBIDDEN',403)
  const url=localUrl();const key=process.env.ARSC_LOCAL_SUPABASE_SERVICE_ROLE_KEY
  if(!key)throw new JobError('LOCAL_BACKEND_UNAVAILABLE',503)
  return createClient(url,key,{db:{schema:schemaName},auth:{persistSession:false,autoRefreshToken:false}})
}
