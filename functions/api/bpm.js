const API='https://api.enablebanking.com';
const CALLBACK='https://budget-bvw.pages.dev/bpm-test';
const enc=new TextEncoder();
// Temporary capability: only a SHA-256 digest is committed. Never log the link.
const TEMP_LINK_DIGEST='4b882f04ba7f221139c1c85af7d0863d10cb14106018fc695b627fa7f5357eb4';
const TEMP_LINK_EXPIRES=1797944214340;
export async function checkTemporaryToken(token,digest=TEMP_LINK_DIGEST,expires=TEMP_LINK_EXPIRES,now=Date.now()){
  if(now>=expires||typeof token!=='string'||! /^[A-Za-z0-9_-]{43}$/.test(token))return false;
  const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(token))),b=>b.toString(16).padStart(2,'0')).join('');
  return actual===digest;
}
const b64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const json64=obj=>b64url(enc.encode(JSON.stringify(obj)));
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const secureHeaders={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, private, max-age=0','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'};
const reply=(status,data)=>new Response(JSON.stringify(data),{status,headers:secureHeaders});
const fail=(message,status=400)=>Object.assign(new Error(message),{safe:true,status});

// Browser-generated RSA keys are PKCS#8. Support PKCS#1 as well by wrapping it.
function der(tag,content){const a=new Uint8Array(content);let len=a.length;let h;if(len<128) h=[tag,len];else{let b=[];while(len){b.unshift(len&255);len>>>=8}h=[tag,128|b.length,...b]}return Uint8Array.from([...h,...a])}
function pemBytes(value){
  const pem=String(value).replaceAll('\\r','').replaceAll('\\n','\n').trim();
  const pkcs1=pem.startsWith('-----BEGIN RSA PRIVATE KEY-----');
  if(!pkcs1&&!pem.startsWith('-----BEGIN PRIVATE KEY-----')) throw fail('Chiave PEM non valida. Inserisci il file originale di Enable Banking.',503);
  let raw;
  try {raw=Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s/g,'')),c=>c.charCodeAt(0));}
  catch {throw fail('Chiave PEM: contenuto Base64 non valido. Incolla il contenuto integrale del file PEM originale in BPM_TEST_PRIVATE_KEY.',503);}
  if(!pkcs1) return raw;
  return der(0x30,[2,1,0,0x30,0x0d,6,9,0x2a,0x86,0x48,0x86,0xf7,0x0d,1,1,1,5,0,...der(4,raw)]);
}
export async function makeJwt(pem,id,now=Math.floor(Date.now()/1000)){
  const bytes=pemBytes(pem);
  let key;
  try {key=await crypto.subtle.importKey('pkcs8',bytes,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);}
  catch {throw fail('Chiave PEM: Cloudflare non riesce a importare la chiave RSA privata. Verifica BPM_TEST_PRIVATE_KEY, senza inviarla in chat.',503);}
  const data=`${json64({typ:'JWT',alg:'RS256',kid:id})}.${json64({iss:'enablebanking.com',aud:'api.enablebanking.com',iat:now,exp:now+600})}`;
  try {return `${data}.${b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,enc.encode(data)))}`;}
  catch {throw fail('Firma JWT RSA non riuscita in Cloudflare.',503);}
}
async function mac(secret,message){const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return b64url(await crypto.subtle.sign('HMAC',key,enc.encode(message)))}
async function equivalent(a,b){const x=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(a)));const y=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(b)));return x.reduce((acc,v,i)=>acc|(v^y[i]),0)===0}
export async function makeState(secret,now=Date.now()){const raw=`${now.toString(36)}.${crypto.randomUUID()}`;return `${raw}.${await mac(secret,'bpm-test:'+raw)}`}
export async function parseCallback(value,secret){
  let u;try{u=new URL(value)}catch{throw fail('Copia l’indirizzo completo di ritorno da Safari.')}
  if(u.origin+u.pathname!==CALLBACK||u.username||u.password) throw fail('L’indirizzo di ritorno deve essere https://budget-bvw.pages.dev/bpm-test.');
  if(u.searchParams.has('error')) throw fail('Consenso annullato o rifiutato. Avvia un nuovo collegamento.');
  const code=u.searchParams.get('code');const state=u.searchParams.get('state');
  if(!code||!state)throw fail('URL senza codice o stato. Recupera l’indirizzo completo dopo l’autorizzazione.');
  const p=state.split('.');const age=Date.now()-parseInt(p[0],36);
  if(p.length!==3||! /^[0-9a-z]+$/.test(p[0])||!uuid.test(p[1])||!Number.isFinite(age)||age < -60000||age>3600000||!(await equivalent(p[2],await mac(secret,'bpm-test:'+p.slice(0,2).join('.'))))) throw fail('Consenso scaduto o non associato a questa prova.');
  return code;
}
export function makeClient(env,fetcher=(...args)=>fetch(...args)){
  return async(method,path,body)=>{
    const allowed=(method==='GET'&&(path==='/aspsps?country=IT'||/^\/accounts\/[0-9a-f-]{36}\/transactions\?/.test(path)))||(method==='POST'&&['/auth','/sessions'].includes(path));
    if(!allowed)throw fail('Operazione non consentita nel test.',403);
    const stage=path.startsWith('/accounts/')?'lettura movimenti':path.split('?')[0];
    const jwt=await makeJwt(env.BPM_TEST_PRIVATE_KEY,env.BPM_TEST_APP_ID);
    let r;
    try{r=await fetcher(API+path,{method,headers:{Authorization:`Bearer ${jwt}`,Accept:'application/json','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),redirect:'manual'});}
    catch(e){const kind=/redirect/i.test(e?.message||'')?'redirect':/dns|resolve/i.test(e?.message||'')?'DNS':/tls|ssl|certificate/i.test(e?.message||'')?'TLS':/timeout/i.test(e?.message||'')?'timeout':/illegal invocation/i.test(e?.message||'')?'invocazione fetch':/network|fetch failed/i.test(e?.message||'')?'rete':'errore runtime';throw fail('Connessione da Cloudflare a Enable Banking non riuscita ('+stage+'): '+kind+'.',502);}
    if(r.status>=300&&r.status<400)throw fail('Enable Banking ha restituito un redirect HTTP '+r.status+' ('+stage+'); non seguito per sicurezza.',502);
    if(!r.ok){
      let code='';try{const data=await r.json();const c=data?.code||data?.error;if(typeof c==='string'&&/^[A-Z][A-Z_0-9]{2,79}$/.test(c))code=' / '+c;}catch{}
      throw fail('Enable Banking: HTTP '+r.status+code+' ('+stage+').',502);
    }
    try{return await r.json();}catch{throw fail('Enable Banking ha restituito una risposta non JSON ('+stage+').',502);}
  }
}
function text(v){return v==null?'':String(v)}
export function normalize(tx,account){
  const direction=text(tx.credit_debit_indicator),raw=text(tx.transaction_amount?.amount);
  const amount=/^[+-]?\d+(?:\.\d+)?$/.test(raw)?(direction==='DBIT'?'-'+raw.replace(/^[+-]/,''):direction==='CRDT'?raw.replace(/^[+-]/,''):raw):'';
  return {account,booking_date:text(tx.booking_date),transaction_date:text(tx.transaction_date),value_date:text(tx.value_date),amount,currency:text(tx.transaction_amount?.currency),direction,status:text(tx.status),party:text(direction==='DBIT'?tx.creditor?.name:tx.debtor?.name),description:text(Array.isArray(tx.remittance_information)?tx.remittance_information.join(' | '):tx.remittance_information),bank_code:text(tx.bank_transaction_code?.code),bank_code_description:text(tx.bank_transaction_code?.description),mcc:text(tx.merchant_category_code),reference:text(tx.entry_reference)};
}
export async function collect(api,uid,budget,account){
  if(!uuid.test(uid))throw fail('Identificativo conto non valido.',502);
  const result=[];const seen=new Set();let next;
  do{if(--budget.pages<0)throw fail('Troppe pagine per questo test. Riprova con meno giorni.',502);const q=new URLSearchParams({strategy:'longest'});if(next)q.set('continuation_key',next);const page=await api('GET',`/accounts/${uid.toLowerCase()}/transactions?${q}`);if(!Array.isArray(page.transactions))throw fail('Risposta transazioni inattesa.',502);result.push(...page.transactions.map(t=>normalize(t,account)));next=page.continuation_key;if(next){if(typeof next!=='string'||seen.has(next))throw fail('Paginazione inattesa. Nessuna esportazione parziale.',502);seen.add(next)}}while(next);
  return result;
}
function bankName(x){return x?.name?.toLowerCase()==='banco bpm'&&x.country==='IT'}
export async function handle(request,env,fetcher=(...args)=>fetch(...args),checkToken=checkTemporaryToken){
  let phase='controllo accesso';
  try{
    if(request.method!=='POST')return reply(405,{error:'È consentito solo POST.'});
    if(request.headers.get('origin')!==new URL(request.url).origin)return reply(403,{error:'Origine non consentita.'});
    const auth=request.headers.get('authorization')||'';
    const cookie=(request.headers.get('cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('__Host-bpm-test='));
    const token=auth.startsWith('Bearer ')?auth.slice(7):cookie?.slice('__Host-bpm-test='.length);
    if(!(await checkToken(token)))return reply(401,{error:'Link di test non valido o scaduto. Riapri il link della chat.'});
    const missing=[];
    if(typeof env.BPM_TEST_PASSWORD!=='string'||!env.BPM_TEST_PASSWORD)missing.push('BPM_TEST_PASSWORD assente in Production');
    else if(env.BPM_TEST_PASSWORD.length<24)missing.push('BPM_TEST_PASSWORD deve avere almeno 24 caratteri');
    if(typeof env.BPM_TEST_PRIVATE_KEY!=='string'||!env.BPM_TEST_PRIVATE_KEY.trim())missing.push('BPM_TEST_PRIVATE_KEY assente in Production');
    const appId=typeof env.BPM_TEST_APP_ID==='string'?env.BPM_TEST_APP_ID.trim():'';
    if(!appId)missing.push('BPM_TEST_APP_ID assente in Production');
    else if(!uuid.test(appId))missing.push('BPM_TEST_APP_ID deve essere il solo UUID, senza estensione .pem');
    if(missing.length)return reply(503,{error:'Configurazione Production: '+missing.join(' | ')});
    env={BPM_TEST_APP_ID:appId,BPM_TEST_PASSWORD:env.BPM_TEST_PASSWORD,BPM_TEST_PRIVATE_KEY:env.BPM_TEST_PRIVATE_KEY};
    phase='lettura richiesta';
    const body=await request.text();if(body.length>16000)return reply(413,{error:'Richiesta troppo grande.'});
    let input;try{input=JSON.parse(body)}catch{throw fail('Richiesta non valida.')}
    const api=makeClient(env,fetcher);
    if(input.action==='authorize'){
      phase='ricerca Banco BPM';
      const banks=await api('GET','/aspsps?country=IT');const bank=Array.isArray(banks?.aspsps)?banks.aspsps.find(bankName):null;if(!bank)throw fail('Banco BPM non trovato nella lista attuale.',502);
      if(!Number.isFinite(bank.maximum_consent_validity)||bank.maximum_consent_validity<=120)throw fail('Durata del consenso non disponibile.',502);
      const sec=Math.min(86400,bank.maximum_consent_validity)-60;
      phase='creazione consenso';
      const a=await api('POST','/auth',{access:{valid_until:new Date(Date.now()+sec*1000).toISOString()},aspsp:{name:bank.name,country:'IT'},state:await makeState(env.BPM_TEST_PASSWORD),redirect_url:CALLBACK,psu_type:'personal'});
      phase='validazione link bancario';
      let u;try{u=new URL(a?.url)}catch{throw fail('Enable Banking non ha restituito un URL di autorizzazione valido.',502);}if(u.protocol!=='https:'||!(u.hostname==='enablebanking.com'||u.hostname.endsWith('.enablebanking.com'))||u.username||u.password)throw fail('Indirizzo di autorizzazione inatteso.',502);
      const response=reply(200,{url:u.href});
      response.headers.set('Set-Cookie','__Host-bpm-test='+token+'; Path=/; Max-Age='+Math.max(1,Math.floor((TEMP_LINK_EXPIRES-Date.now())/1000))+'; Secure; HttpOnly; SameSite=Lax');
      return response;
    }
    if(input.action==='export'){
      phase='validazione ritorno banca';
      const code=await parseCallback(input.callback,env.BPM_TEST_PASSWORD);
      phase='attivazione sessione';
      const session=await api('POST','/sessions',{code});
      if(!bankName(session.aspsp))throw fail('Sessione non Banco BPM.',502);
      if(!Array.isArray(session.accounts)||!session.accounts.length)throw fail('Nessun conto autorizzato restituito.');
      phase='lettura movimenti';
      const budget={pages:40};let rows=[];
      for(const [i,a] of session.accounts.entries())rows=rows.concat(await collect(api,typeof a==='string'?a:a.uid,budget,i+1));
      rows.sort((a,b)=>(b.booking_date||b.transaction_date).localeCompare(a.booking_date||a.transaction_date));
      const totalCount=rows.length;
      rows=rows.slice(0,500);
      const response=reply(200,{totalCount,accounts:session.accounts.length,rows});
      response.headers.set('Set-Cookie','__Host-bpm-test=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax');
      return response;
    }
    return reply(400,{error:'Azione non riconosciuta.'});
  }catch(e){return reply(e?.safe?e.status:502,{error:e?.safe?e.message:'Errore interno nella fase: '+phase+'.'})}
}
export const onRequest=({request,env})=>handle(request,env);
