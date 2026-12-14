/** Additive Atlas/Host identity repair. No automatic allergen or formulation changes. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ingredientIntelligenceKey as key, createIngredientIntelligence } from '../src/modules/foodIntelligence/ingredientIntelligence.service.js'
const version='epantry-editorial-v2'
// Only equivalent names. Different cuts, preparations and alternatives are
// NOT inferred from token similarity. Those remain knowledge-only references.
const entries=[
 ['mirin','Mirin',['Mirin (Japanese sweet cooking rice wine)','Mirin (Japanese sweet rice wine)']],
 ['carrot','Carrot',['Fresh carrot','Fresh carrots']],
 ['ginger','Ginger',['Fresh ginger']],
 ['curry-leaves','Curry leaves',['Fresh curry leaves']],
 ['coriander-leaves','Coriander leaves',['Fresh coriander leaves','Fresh cilantro']],
 ['lime','Lime',['Fresh limes','Fresh lime']],
 ['boneless-chicken-thighs','Boneless chicken thighs',['Chicken thighs, boneless']],
 ['semolina-wheat','Semolina (wheat)',['Wheat semolina','Semolina (rava / sooji)']],
]
const token=n=>key(n).split(' ').filter(Boolean).sort().join(' ')
const names=r=>[r.canonicalName,...(Array.isArray(r.aliases)?r.aliases:[])]
const id=r=>String(r?._id||'')
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const dir=join(homedir(),'Downloads','EPANTRY-M4-data'), path=join(dir,'atlas-alias-plan.json')
function plan(raw,stages){
 const master=raw.map(r=>({_id:id(r),slug:r.slug,canonicalName:r.canonicalName,aliases:r.aliases||[],status:r.status})).sort((a,b)=>a._id.localeCompare(b._id))
 const changes=[],blocked=[],owners=new Map(),byId=new Map(master.map(r=>[r._id,r]))
 for(const row of master)for(const n of names(row)){const k=token(n);if(!k)continue;if(!owners.has(k))owners.set(k,new Set());owners.get(k).add(row._id)}
 for(const [slug,expected,aliases] of entries){
   const hits=stages.filter(s=>s._id===`${version}:${slug}`&&s.kind==='editorial_identity_proposal'&&s.sourceKey===version&&s.sourceDatasetVersion===version&&s.proposedIdentity?.slug===slug&&key(s.originalName)===key(expected)&&!s.identityConflict&&['insert','reuse','add_aliases'].includes(s.identityDecision)&&!['rejected','retired','superseded'].includes(s.reviewStatus))
   const row=hits.length===1?byId.get(String(hits[0].canonicalIngredientId)):null
   if(!row||row.status!=='active'||!names(row).some(n=>key(n)===key(expected))){blocked.push({slug,reason:'target_not_confirmed'});continue}
   const added=[]
   for(const n of aliases){const k=token(n);if(names(row).some(x=>key(x)===key(n)))continue;if([...(owners.get(k)||[])].some(x=>x!==row._id)){blocked.push({slug,name:n,reason:'alias_collision'});continue}added.push(n);if(!owners.has(k))owners.set(k,new Set());owners.get(k).add(row._id)}
   if(added.length)changes.push({id:row._id,slug,aliases:added,before:row})
 }
 const updated=master.map(row=>{const c=changes.find(x=>x.id===row._id);return c?{...row,aliases:[...row.aliases,...c.aliases]}:row})
 const engine=createIngredientIntelligence({ingredients:updated})
 const mirin=engine.match('Mirin'), legacy=engine.match('Mirin (Japanese sweet cooking rice wine)')
 const mirinMatches=Boolean(mirin.canonicalIngredient&&legacy.canonicalIngredient&&mirin.canonicalIngredient.canonicalIngredientId===legacy.canonicalIngredient.canonicalIngredientId)
 const body={masterHash:digest(master),stageHash:digest([...stages].sort((a,b)=>String(a._id).localeCompare(String(b._id)))),changes,blocked,mirinMatches}
 return {...body,planHash:digest(body)}
}
function selfTest(){
 const row={_id:'000000000000000000000001',slug:'mirin',canonicalName:'Mirin',aliases:[],status:'active'}
 const stage={_id:`${version}:mirin`,kind:'editorial_identity_proposal',sourceKey:version,sourceDatasetVersion:version,proposedIdentity:{slug:'mirin'},originalName:'Mirin',identityDecision:'insert',reviewStatus:'pending',canonicalIngredientId:row._id}
 const a=plan([row],[stage]);assert.equal(a.changes.length,1);assert(a.mirinMatches)
 assert.equal(plan([{...row,aliases:a.changes[0].aliases}],[stage]).changes.length,0)
 const collision={...row,_id:'000000000000000000000002',slug:'other',canonicalName:'Mirin (Japanese sweet cooking rice wine)',status:'inactive'}
 const c=plan([row,collision],[stage]);assert(c.blocked.some(x=>x.reason==='alias_collision'));assert(!c.mirinMatches)
 assert(!plan([row],[{...stage,reviewStatus:'rejected'}]).mirinMatches)
 console.log('PASS: exact alias repair, idempotency, inactive-name collision, rejected proposal protection.')
}
async function main(){
 const mode=process.argv[2];if(mode==='--self-test'){selfTest();return}assert(['--dry-run','--apply'].includes(mode),'Use --self-test, --dry-run or --apply')
 const {default:dotenv}=await import('dotenv');dotenv.config({quiet:true})
 const {readSecretFromBoundary}=await import('../src/integrations/secrets/secretsBoundary.service.js');const {default:mongoose}=await import('mongoose')
 const client=new mongoose.mongo.MongoClient(readSecretFromBoundary('MONGODB_URI',{required:true}),{serverSelectionTimeoutMS:15000})
 try{await client.connect();const db=client.db();assert.equal(db.databaseName,'epantry','Unexpected database');const master=db.collection('ingredients'),stage=db.collection('ingredientImportCandidates')
 const makePlan=async session=>plan(await master.find({},{session,projection:{canonicalName:1,slug:1,status:1,aliases:1}}).toArray(),await stage.find({_id:{$in:entries.map(([slug])=>`${version}:${slug}`)}},{session}).toArray())
 const p=await makePlan();await mkdir(dir,{recursive:true,mode:0o700})
 const report={mode,recordsToUpdate:p.changes.length,aliasesToAdd:p.changes.reduce((n,c)=>n+c.aliases.length,0),changes:p.changes.map(({before,...c})=>c),reviewRequired:p.blocked,mirinMatches:p.mirinMatches,planHash:p.planHash,databaseWrites:0}
 if(mode==='--dry-run'){await writeFile(path,JSON.stringify(p,null,2),{mode:0o600});console.log(JSON.stringify(report,null,2));return}
 assert.equal(JSON.parse(await readFile(path,'utf8')).planHash,p.planHash,'Stale plan: rerun --dry-run');assert(p.mirinMatches,'Mirin target unresolved: inspect reviewRequired first')
 const backup=join(dir,`atlas-before-${Date.now()}.json`);await writeFile(backup,JSON.stringify(p.changes.map(c=>c.before),null,2),{mode:0o600,flag:'wx'})
 const session=client.startSession();let writes=0
 try{await session.withTransaction(async()=>{assert.equal((await makePlan(session)).planHash,p.planHash,'Database changed; aborted');writes=0;for(const c of p.changes){const r=await master.updateOne({_id:new mongoose.Types.ObjectId(c.id),status:'active',canonicalName:c.before.canonicalName},{$addToSet:{aliases:{$each:c.aliases}},$set:{updatedAt:new Date()}},{session});assert.equal(r.matchedCount,1);writes+=r.modifiedCount}},{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}})}finally{await session.endSession()}
 const after=await makePlan();console.log(JSON.stringify({...report,mode:'applied',databaseWrites:writes,backup,remainingSafeChanges:after.changes.length,mirinMatches:after.mirinMatches},null,2));assert.equal(after.changes.length,0);assert(after.mirinMatches)
 }finally{await client.close()}
}
try{await main()}catch(e){console.error('Atlas repair failed:',e.message);process.exitCode=1}
