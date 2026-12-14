/** EPANTRY M2: additive reconciliation of M1 editorial identities reused by the importer.
 * Save to backend/scripts/repair-ingredient-intelligence-m2.mjs.
 * No new records, no ID/name changes, no allergen activation. Run in quiet window.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createIngredientIntelligence, ingredientIntelligenceKey as key } from '../src/modules/foodIntelligence/ingredientIntelligence.service.js'
const token = n => key(n).split(' ').filter(Boolean).sort().join(' ')
const id = x => x == null ? null : String(x)
const validId = x => /^[a-f0-9]{24}$/i.test(x || '')
const labels = r => [r.canonicalName, ...(Array.isArray(r.aliases) ? r.aliases : [])]
const digest = x => createHash('sha256').update(JSON.stringify(x)).digest('hex')
const dir = join(homedir(),'Downloads','EPANTRY-M1-data')
const planPath = join(dir,'m2-identity-repair-plan.json')
const seedPath = resolve('scripts','ingredient-master-seed-m1.json')
const read = p => JSON.parse(readFileSync(p,'utf8'))
function save(p,v){writeFileSync(p+'.tmp',JSON.stringify(v,null,2)+'\n',{mode:0o600});renameSync(p+'.tmp',p)}
const sorted = (a, fn) => [...a].sort((x,y)=>fn(x).localeCompare(fn(y)))
const view = r => ({_id:id(r._id),canonicalName:r.canonicalName,slug:r.slug,aliases:r.aliases||[],parentId:id(r.parentId),status:r.status})
const version = 'epantry-editorial-v2'
function plan(seed,rawMaster,stage){
  assert(Array.isArray(seed.ingredients)&&seed.ingredients.length>0,'Missing editorial seed')
  const master=sorted(rawMaster.map(view),r=>r._id), byId=new Map(master.map(r=>[r._id,r]));
  const bySlug=new Map(seed.ingredients.map(r=>[r.slug,r])); assert.equal(bySlug.size,seed.ingredients.length,'Duplicate seed slug')
  const staged=new Map(), blocked=[], changes=new Map(), owners=new Map(), identityOwners=new Map()
  for(const r of master){assert(validId(r._id),'Invalid master ID'); for(const n of labels(r)){const k=token(n);if(!k)continue;if(!owners.has(k))owners.set(k,new Set());owners.get(k).add(r._id)}}
  for(const s of stage){
    if(s.sourceKey!==version||s.kind!=='editorial_identity_proposal')continue
    const slug=s.proposedIdentity?.slug, r=bySlug.get(slug)
    if(!r)continue
    assert(!staged.has(slug),'Duplicate staged slug: '+slug)
    // Only reconcile the exact M1 imported seed, not later edits or arbitrary source names.
    if(s._id!==`${version}:${slug}`||s.sourceDatasetVersion!==version||s.reviewStatus!=='pending'||s.identityConflict||!['insert','reuse','add_aliases'].includes(s.identityDecision)||s.originalName!==r.canonicalName||JSON.stringify(s.proposedIdentity)!==JSON.stringify(r)) {blocked.push({slug,reason:'stage_not_eligible'});continue}
    const k=id(s.canonicalIngredientId), old=byId.get(k)
    if(!old||old.status!=='active'||!labels(old).some(n=>labels(r).some(m=>key(n)===key(m)))) {blocked.push({slug,reason:'master_identity_not_confirmed'});continue}
    staged.set(slug,{r,s,old});if(!identityOwners.has(k))identityOwners.set(k,[]);identityOwners.get(k).push(slug)
  }
  for(const [slug,{r,s,old}] of sorted(staged.entries(),e=>e[0])){
    if(identityOwners.get(old._id).length!==1){blocked.push({slug,reason:'multiple_seed_identities_share_master'});continue}
    const aliases=[]; const present=new Set(labels(old).map(key));
    for(const name of labels(r)){
      if(present.has(key(name)))continue
      const matches=owners.get(token(name))||new Set();
      if([...matches].some(k=>k!==old._id)){blocked.push({slug,reason:'alias_collision',name});continue}
      assert(typeof name==='string'&&name.length<=220&&key(name),'Invalid alias');aliases.push(name);present.add(key(name));
      if(!owners.has(token(name)))owners.set(token(name),new Set());owners.get(token(name)).add(old._id)
    }
    let parentId=null
    if(r.parentSlug){
      const p=staged.get(r.parentSlug)
      const target=id(s.proposedParentId)
      if(!p||identityOwners.get(p.old._id).length!==1||target!==p.old._id||target===old._id||!validId(target))blocked.push({slug,reason:'parent_proposal_not_confirmed'})
      else if(old.parentId&&old.parentId!==target)blocked.push({slug,reason:'existing_parent_conflict',existing:old.parentId,proposed:target})
      else if(!old.parentId)parentId=target
    }else if(old.parentId)blocked.push({slug,reason:'existing_parent_on_seed_root',existing:old.parentId})
    if(aliases.length||parentId)changes.set(old._id,{id:old._id,slug,canonicalName:old.canonicalName,aliases,parentId,before:old})
  }
  // Check the entire active graph after proposed additions; never repair by guessing.
  const updated=master.map(r=>{const c=changes.get(r._id);return c?{...r,aliases:[...r.aliases,...c.aliases],parentId:c.parentId||r.parentId}:r})
  const active=new Map(updated.filter(r=>r.status==='active').map(r=>[r._id,r]))
  for(const r of active.values()){
    const seen=new Set(); let cursor=r
    while(cursor){assert(!seen.has(cursor._id),'Parent cycle: '+r.slug);seen.add(cursor._id);if(!cursor.parentId)break;cursor=active.get(cursor.parentId);assert(cursor,'Missing/inactive parent: '+r.slug)}
  }
  const engine=createIngredientIntelligence({ingredients:updated})
  const eggNames=['Eggplant','Aubergine','Brinjal','Baingan','बैंगन'];const egg=eggNames.map(n=>engine.match(n).canonicalIngredient?.canonicalIngredientId||null)
  const cut=engine.match('Chicken thighs, boneless and skinless'), chicken=engine.match('Chicken')
  const checks={eggplantAliases:egg.every(Boolean)&&new Set(egg).size===1,chickenAtlas:Boolean(chicken.canonicalIngredient&&cut.canonicalIngredient&&cut.canonicalIngredient.canonicalIngredientId!==chicken.canonicalIngredient.canonicalIngredientId&&cut.atlasIngredient?.canonicalIngredientId===chicken.canonicalIngredient.canonicalIngredientId)}
  return {masterCount:master.length,stageCount:stage.length,eligible:staged.size,changes:sorted(changes.values(),c=>c.id),blocked:sorted(blocked,b=>b.slug+':'+b.reason+':'+(b.name||'')),checks,masterFingerprint:digest(master),stageFingerprint:digest(sorted(stage,s=>String(s._id))),seedFingerprint:digest(seed)}
}
function selfTest(){
  const mk=(n,name,slug,aliases=[],parentId=null,status='active')=>({_id:n.toString(16).padStart(24,'0'),canonicalName:name,slug,aliases,parentId,status})
  const rows=[mk(1,'Eggplant (aubergine)','legacy-eggplant',['Brinjal','Baingan','बैंगन','Aubergine']),mk(2,'Chicken','chicken'),mk(3,'Chicken thighs','chicken-thighs',[],mk(2)._id),mk(4,'Chicken thighs, boneless and skinless','legacy-cut')]
  const seed={ingredients:[{slug:'eggplant',canonicalName:'Eggplant',aliases:['Aubergine','Brinjal','Baingan','बैंगन','Eggplant (aubergine)'],parentSlug:null},{slug:'chicken',canonicalName:'Chicken',aliases:[],parentSlug:null},{slug:'chicken-thighs',canonicalName:'Chicken thighs',aliases:[],parentSlug:'chicken'},{slug:'boneless-skinless-chicken-thighs',canonicalName:'Boneless skinless chicken thighs',aliases:['Chicken thighs, boneless and skinless'],parentSlug:'chicken-thighs'}]}
  const stage=seed.ingredients.map((r,i)=>({_id:`${version}:${r.slug}`,sourceKey:version,sourceDatasetVersion:version,kind:'editorial_identity_proposal',reviewStatus:'pending',identityDecision:'reuse',identityConflict:null,originalName:r.canonicalName,proposedIdentity:r,canonicalIngredientId:rows[i]._id,proposedParentId:i===3?rows[2]._id:i===2?rows[1]._id:null}))
  const a=plan(seed,rows,stage);assert.equal(a.changes.length,2);assert(Object.values(a.checks).every(Boolean));assert.equal(a.changes[0].aliases[0],'Eggplant');assert.equal(a.changes[1].parentId,rows[2]._id)
  const updated=rows.map(r=>{const c=a.changes.find(x=>x.id===r._id);return c?{...r,aliases:[...r.aliases,...c.aliases],parentId:c.parentId||r.parentId}:r});assert.equal(plan(seed,updated,stage).changes.length,0)
  const conflicting=plan(seed,[...rows,mk(5,'Eggplant','other-eggplant')],stage);assert(conflicting.blocked.some(x=>x.reason==='alias_collision'));assert(!conflicting.checks.eggplantAliases)
  const wrongParent=rows.map(r=>r._id===rows[3]._id?{...r,parentId:rows[0]._id}:r);assert(plan(seed,wrongParent,stage).blocked.some(x=>x.reason==='existing_parent_conflict'))
  const cycle=rows.map(r=>r._id===rows[1]._id?{...r,parentId:rows[3]._id}:r);assert.throws(()=>plan(seed,cycle,stage),/Parent cycle/)
  const badStage=stage.map((s,i)=>i===3?{...s,reviewStatus:'rejected'}:s);assert(!plan(seed,rows,badStage).checks.chickenAtlas)
  console.log('M2 repair self-test passed: legacy aliases, parent backfill, idempotency, alias conflict, existing parent conflict, cycle and rejected stage.')
}
async function run(mode){
  const seed=read(seedPath);assert.equal(seed.datasetVersion,version,'Expected M1 expanded seed');const {default:dotenv}=await import('dotenv');dotenv.config({quiet:true})
  const {readSecretFromBoundary}=await import('../src/integrations/secrets/secretsBoundary.service.js')
  const {default:mongoose}=await import('mongoose');mongoose.set('autoCreate',false);mongoose.set('autoIndex',false)
  const {CanonicalIngredient}=await import('../src/modules/catalog/catalog.models.js');assert.equal(CanonicalIngredient.collection.name,'ingredients')
  const client=new mongoose.mongo.MongoClient(readSecretFromBoundary('MONGODB_URI',{required:true}),{serverSelectionTimeoutMS:15000})
  try{
    await client.connect();const db=client.db();assert.equal(db.databaseName,'epantry','Unexpected database; refusing repair');const master=db.collection('ingredients'), stage=db.collection('ingredientImportCandidates')
    const makePlan=async session=>plan(seed,await master.find({}, {session,projection:{canonicalName:1,slug:1,aliases:1,parentId:1,status:1}}).toArray(),await stage.find({sourceKey:version,kind:'editorial_identity_proposal'},{session}).toArray())
    const p=await makePlan();assert(p.masterCount>0&&p.stageCount>0,'Missing M1 import data');const planHash=digest(p)
    const report={database:db.databaseName,mode,masterCount:p.masterCount,editorialStaged:p.stageCount,eligible:p.eligible,recordsToUpdate:p.changes.length,aliasesToAdd:p.changes.reduce((n,c)=>n+c.aliases.length,0),parentsToAdd:p.changes.filter(c=>c.parentId).length,changes:p.changes.map(({before,...c})=>c),reviewRequired:p.blocked,projectedChecks:p.checks,planHash,databaseWrites:0}
    mkdirSync(dir,{recursive:true});
    if(mode==='--dry-run'){save(planPath,{database:db.databaseName,planHash,report});console.log(JSON.stringify(report,null,2));return}
    assert.equal(read(planPath).planHash,planHash,'Dry run missing/stale: run --dry-run again');assert(Object.values(p.checks).every(Boolean),'Required live samples would still fail; no changes applied');
    // Existing conflicts are not overwritten; safe independent additions may proceed.
    const backup=join(dir,`m2-before-${Date.now()}.json`);save(backup,{database:db.databaseName,planHash,before:p.changes.map(c=>c.before)});
    const session=client.startSession();let modified=0
    try{await session.withTransaction(async()=>{
      assert.equal(digest(await makePlan(session)),planHash,'Data changed during repair; rerun dry run');modified=0
      for(const c of p.changes){const filter={_id:new mongoose.Types.ObjectId(c.id),status:'active',canonicalName:c.before.canonicalName,slug:c.before.slug,parentId:c.before.parentId?new mongoose.Types.ObjectId(c.before.parentId):null,...(c.before.aliases.length?{aliases:c.before.aliases}:{$or:[{aliases:[]},{aliases:{$exists:false}},{aliases:null}]})};const update={$set:{updatedAt:new Date()}};if(c.parentId)update.$set.parentId=new mongoose.Types.ObjectId(c.parentId);if(c.aliases.length)update.$addToSet={aliases:{$each:c.aliases}};const result=await master.updateOne(filter,update,{session});assert.equal(result.matchedCount,1,'Record changed: '+c.slug);modified+=result.modifiedCount}
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}})}finally{await session.endSession()}
    const after=await makePlan();const final={...report,mode:'applied',databaseWrites:modified,backup,remainingSafeChanges:after.changes.length,postRepairChecks:after.checks};save(join(dir,'m2-identity-repair-report.json'),final);console.log(JSON.stringify(final,null,2));if(after.changes.length||!Object.values(after.checks).every(Boolean))process.exitCode=1
  }finally{await client.close()}
}
try{const mode=process.argv[2];if(mode==='--self-test')selfTest();else if(['--dry-run','--apply'].includes(mode))await run(mode);else{console.error('Usage: --self-test | --dry-run | --apply');process.exitCode=2}}catch(e){console.error('M2 repair failed:',e.name,e.message);process.exitCode=1}
