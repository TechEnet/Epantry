// Large source-label imports, separate from canonical ingredients and verified allergens.
// Node 20+, existing mongoose/dotenv, Python 3 stdlib. Never modifies listings.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const argv=process.argv.slice(2), flag=x=>argv.includes(x), arg=x=>argv[argv.indexOf(x)+1]
const modes=['--self-test','--prepare','--dry-run','--apply','--lookup','--status']
const mode=modes.find(flag), source=flag('--source')?arg('--source'):'usda'
const configs={usda:{key:'usda-branded',file:'usda-branded-2026-10-29.zip',url:'https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_branded_food_csv_2026-10-29.zip',database:'epantry',collection:'foodLabelReferences'},off:{key:'openfoodfacts',file:'openfoodfacts-products.jsonl.gz',url:'https://huggingface.co/datasets/openfoodfacts/openfoodfacts-jsonl-export/resolve/main/openfoodfacts-products.jsonl.gz',database:'epantry_openfoodfacts',collection:'foodLabelReferences'}}
const config=configs[source], dir=join(homedir(),'Downloads','EPANTRY-global-food-data'), parser=join(dirname(fileURLToPath(import.meta.url)),'prepare-global-food-references-m4.py')
const scope=flag('--india-only')?'india':'world', base=join(dir,`${source}-${scope}`), data=`${base}.jsonl`, manifestFile=`${base}.manifest.json`, planFile=`${base}.plan.json`, reportFile=`${base}.report.json`
const norm=x=>String(x||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu,' ').trim()
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
async function sha(path){const h=createHash('sha256');for await(const b of createReadStream(path))h.update(b);return h.digest('hex')}
function cmd(exe,args){const r=spawnSync(exe,args,{stdio:'inherit'});if(r.error)throw r.error;assert.equal(r.status,0,`${exe} failed`)}
async function save(path,value){const tmp=`${path}.part`;await writeFile(tmp,JSON.stringify(value,null,2),{mode:0o600});await rename(tmp,path)}
function validate(r,manifest){
  assert(r&&r.kind==='source_food_label'&&r.sourceKey===config.key&&r.sourceArchiveSha256===manifest.archiveSha256)
  assert(typeof r.externalReference==='string'&&/^\d{1,32}$/.test(r.externalReference)&&r._id===`${config.key}:${r.externalReference}`)
  assert(r.sourceUri===(source==='usda'?`https://fdc.nal.usda.gov/food-details/${r.externalReference}/nutrients`:`https://world.openfoodfacts.org/product/${r.externalReference}`))
  assert(r.sourceLicense===(source==='usda'?'CC0-1.0':'ODbL-1.0 / DbCL')&&r.reviewStatus==='pending'&&r.allergenStatus==='unknown_review_required'&&r.labelVerification==='source_reported_not_verified')
  assert(typeof r.originalName==='string'&&r.originalName.length<=2000&&norm(r.originalName)&&Array.isArray(r.nameKeys)&&r.nameKeys.includes(norm(r.originalName))&&r.nameKeys.length<=51)
  assert(r.nameKeys.every(k=>typeof k==='string'&&k.length<=2000&&k===norm(k)))
  assert(!('canonicalIngredientId' in r)&&!('allergenProposals' in r)&&!('compositionConfirmed' in r))
  assert(r.sourceIngredientsText&&typeof r.sourceIngredientsText==='object'&&!Array.isArray(r.sourceIngredientsText)&&Object.values(r.sourceIngredientsText).every(x=>typeof x==='string'))
  assert(Array.isArray(r.sourceAllergenTags)&&Array.isArray(r.sourceTraceTags)&&Buffer.byteLength(JSON.stringify(r))<=100000)
  return r
}
async function* rows(manifest){const input=createReadStream(data,{encoding:'utf8'});const rl=createInterface({input,crlfDelay:Infinity});try{for await(const line of rl){if(line.trim())yield validate(JSON.parse(line),manifest)}}finally{rl.close();input.destroy()}}
async function prepare(){
  const path=join(dir,config.file)
  if(!existsSync(path)){
    // Never treat an interrupted .part as a finished archive.
    const tmp=`${path}.part`
    cmd('curl',['--fail','--location','--retry','3','--connect-timeout','30','--output',tmp,config.url]);await rename(tmp,path)
  }
  cmd('python3',[parser,'--source',source,'--input',path,'--output',data,...(scope==='india'?['--india-only']:[])])
}
async function getManifest(){const m=JSON.parse(await readFile(manifestFile,'utf8'));assert(m.schemaVersion===1&&m.source===source&&m.indiaOnly===(scope==='india')&&m.sourceDownload===config.url&&Number.isSafeInteger(m.records)&&m.records>0&&/^[a-f0-9]{64}$/.test(m.archiveSha256));assert.equal(await sha(data),m.dataSha256,'Prepared source changed; run --prepare again');return m}
const MiB=1024*1024
function budget(){const n=Number(flag('--max-mib')?arg('--max-mib'):0);assert(Number.isSafeInteger(n)&&n>0,'Provide --max-mib with the verified total usable cluster budget (MiB)');return n}
async function usage(client){
  // Only authorized databases are observable; operator must verify actual Atlas tier/quota.
  const list=await client.db('admin').admin().listDatabases({nameOnly:true,authorizedDatabases:true});let bytes=0
  for(const {name} of list.databases){if(['admin','local','config'].includes(name))continue;const s=await client.db(name).command({dbStats:1,scale:1});bytes+=Math.max(Number(s.dataSize||0)+Number(s.indexSize||0),Number(s.storageSize||0)+Number(s.indexSize||0))}
  return bytes
}
async function main(){
  assert(modes.filter(flag).length===1&&config,'Use exactly one mode: --self-test/--prepare/--dry-run/--apply/--status/--lookup, --source usda|off')
  assert(scope==='world'||source==='off','--india-only is for OFF')
  if(mode==='--self-test'){cmd('python3',[parser,'--self-test']);assert.equal(norm('  Cooking Sake (Rice) '),'cooking sake rice');console.log('PASS: importer normalization. Database not contacted.');return}
  if(source==='off'&&['--prepare','--apply'].includes(mode))assert(flag('--accept-odbl'),'Read OFF terms, attribution and share-alike obligations; then explicitly pass --accept-odbl. OFF is stored in its own database.')
  await mkdir(dir,{recursive:true,mode:0o700})
  if(mode==='--prepare'){await prepare();return}
  const m=['--dry-run','--apply'].includes(mode)?await getManifest():null
  const {default:dotenv}=await import('dotenv');dotenv.config({quiet:true})
  const {default:mongoose}=await import('mongoose');const {readSecretFromBoundary}=await import('../src/integrations/secrets/secretsBoundary.service.js')
  const client=new mongoose.mongo.MongoClient(readSecretFromBoundary('MONGODB_URI',{required:true}),{serverSelectionTimeoutMS:20000,maxPoolSize:3})
  try{
    await client.connect();assert.equal(client.db().databaseName,'epantry','Unexpected application database')
    const db=client.db(config.database), col=db.collection(config.collection)
    if(mode==='--status'){console.log(JSON.stringify({database:db.databaseName,source,records:await col.estimatedDocumentCount(),withIngredientsText:await col.countDocuments({sourceIngredientsText:{$ne:{}}}),withReportedAllergens:await col.countDocuments({$or:[{sourceAllergensText:{$ne:''}},{'sourceAllergenTags.0':{$exists:true}}]}),withReportedTraces:await col.countDocuments({$or:[{sourceTracesText:{$ne:''}},{'sourceTraceTags.0':{$exists:true}}]}),clusterVisibleUsageMiB:Math.ceil(await usage(client)/MiB),databaseWrites:0},null,2));return}
    if(mode==='--lookup'){const q=norm(arg('--lookup'));assert(q&&q.length<=500,'Provide an exact product name or barcode');console.log(JSON.stringify(await col.find({nameKeys:q}).limit(12).toArray(),null,2));return}
    const cap=budget()*MiB, planIdentity={source,scope,database:db.databaseName,collection:col.collectionName,manifestHash:digest(m),maxMiB:cap/MiB}
    // Full scan verifies normalized file and estimates the uncompressed BSON size plus conservative index/headroom allowance.
    let n=0,bytes=0,missing=0,missingBytes=0,batch=[]
    const BSON=mongoose.mongo.BSON
    assert(typeof BSON?.calculateObjectSize==='function','MongoDB BSON size helper unavailable')
    const rowBytes=r=>BSON.calculateObjectSize(r)+512+2*r.nameKeys.reduce((a,k)=>a+Buffer.byteLength(k)+96,0)
    async function inspect(){if(!batch.length)return;const found=new Set((await col.find({_id:{$in:batch.map(r=>r._id)}},{projection:{_id:1}}).toArray()).map(r=>r._id));for(const r of batch)if(!found.has(r._id)){missing++;missingBytes+=rowBytes(r)}batch=[]}
    for await(const r of rows(m)){n++;bytes+=rowBytes(r);batch.push(r);if(batch.length>=500)await inspect()}
    await inspect();assert.equal(n,m.records,'Normalized record count mismatch')
    const used=await usage(client), reserve=Math.max(32*MiB,Math.ceil(cap*.12)), estimate=Math.ceil(missingBytes*1.25)
    const fits=used+estimate+reserve<=cap
    const report={...planIdentity,mode,sourceRecords:n,recordsToInsertEstimate:missing,recordsAlreadyPresentEstimate:n-missing,withIngredientsText:m.withIngredientsText,withSourceParsedIngredients:m.withSourceParsedIngredients,withReportedAllergens:m.withReportedAllergens,withReportedTraces:m.withReportedTraces,indiaMarketRecords:m.indiaMarketRecords,skippedInvalidOrOversized:m.skippedInvalidOrOversized,preparedDataMiB:Math.ceil(m.dataBytes/MiB),estimatedFullReferenceMiB:Math.ceil(bytes*1.25/MiB),visibleClusterUsageMiB:Math.ceil(used/MiB),estimatedAdditionalMiB:Math.ceil(estimate/MiB),reserveMiB:Math.ceil(reserve/MiB),fitsDeclaredBudget:fits,planHash:digest(planIdentity),databaseWrites:0,note:'Storage is an estimate of visible databases; confirm actual Atlas capacity. Repeated IDs are insert-only, not latest-label refresh. No verified allergen mapping or canonical identity created.'}
    if(mode==='--dry-run'){await save(planFile,report);console.log(JSON.stringify(report,null,2));return}
    const saved=JSON.parse(await readFile(planFile,'utf8'));assert.equal(saved.planHash,report.planHash,'Run a fresh --dry-run for this source and storage budget');assert(saved.fitsDeclaredBudget&&fits,'Insufficient declared storage budget; no import started')
    await col.createIndex({nameKeys:1},{name:'reference_exact_name_barcode'})
    let inserted=0,processed=0;batch=[]
    async function flush(){if(!batch.length)return;const usedNow=await usage(client);assert(usedNow+Math.ceil(batch.reduce((a,r)=>a+rowBytes(r),0)*1.25)+reserve<=cap,'Storage guard stopped import. Existing inserts are safe; increase capacity before rerunning dry-run and apply.')
      const result=await col.bulkWrite(batch.map(r=>({updateOne:{filter:{_id:r._id},update:{$setOnInsert:{...r,importedAt:new Date()}},upsert:true}})),{ordered:true});inserted+=result.upsertedCount;processed+=batch.length;batch=[]
      await save(reportFile,{...report,mode:'applying',processed,inserted,canonicalWrites:0,verifiedAllergenWrites:0});if(processed%5000===0)console.log(`Processed ${processed}/${n}; inserted ${inserted}`)
    }
    for await(const r of rows(m)){batch.push(r);if(batch.length>=500)await flush()}await flush()
    const final={...report,mode:'applied',processed,inserted,recordsAfter:await col.estimatedDocumentCount(),canonicalWrites:0,verifiedAllergenWrites:0};await save(reportFile,final);console.log(JSON.stringify(final,null,2))
  }finally{await client.close()}
}
main().catch(e=>{console.error('Global reference import stopped:',e.message);process.exitCode=1})
