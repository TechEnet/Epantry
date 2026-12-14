/** EPANTRY M4: sourced generic compositions. No inferred product formula or verified allergen relation. */
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {createIngredientIntelligence,ingredientIntelligenceKey as key} from '../src/modules/foodIntelligence/ingredientIntelligence.service.js'
const version='epantry-composition-reference-v1', seed='epantry-editorial-v2'
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const arr=x=>Array.isArray(x)?x:[]
const valid=x=>/^[a-f0-9]{24}$/i.test(String(x||''))
const labels=r=>[r.canonicalName,...arr(r.aliases)]
const stable=(rows)=>[...rows].sort((a,b)=>String(a._id).localeCompare(String(b._id)))
const allowed=s=>s.kind==='editorial_identity_proposal'&&!s.identityConflict&&['insert','reuse','add_aliases'].includes(s.identityDecision)&&!['rejected','retired','superseded'].includes(s.reviewStatus)
const jst={name:'Japan Science and Technology Agency',uri:'https://sj.jst.go.jp/themaking/tm324.html'}
const jss={name:'Japan Sake and Shochu Makers Association',uri:'https://japansake.or.jp/sake/en/basic/faq/'}
const milkSource={name:'21 CFR 131.120 - Sweetened condensed milk',uri:'https://www.law.cornell.edu/cfr/text/21/131.120'}
const entries=[
 {slug:'mirin',name:'Mirin',names:['Mirin (Japanese sweet cooking rice wine)','Mirin (Japanese sweet rice wine)'],components:['sticky-rice','rice-koji','shochu'],source:jst,note:'Traditional hon-mirin example; mirin-style seasonings can differ.'},
 {slug:'sake-cooking-wine',name:'Sake cooking wine',names:['Cooking sake','Cooking sake (Japanese rice wine)','Japanese cooking sake'],components:['rice','rice-koji','water'],source:jss,note:'Base sake reference only; cooking sake may have additional ingredients.'},
 {slug:'cooking-sake-legacy-reference',name:'Cooking sake (Japanese rice wine)',names:[],optional:true,components:['rice','rice-koji','water'],source:jss,note:'Base sake reference; actual cooking product may contain other ingredients.'},
 {slug:'rice-koji',name:'Rice koji',names:['Kome koji','Rice koji (fermentation starter)'],create:true,components:['rice','koji-mold'],source:jst,note:'Rice cultured with koji mold.'},
 {slug:'koji-mold',name:'Koji mold',names:['Koji fungus'],create:true,source:jss},
 {slug:'shochu',name:'Shochu',names:['Japanese shochu'],create:true,source:jst},
 {slug:'sweetened-condensed-milk',name:'Sweetened condensed milk',names:[],create:true,components:['milk-unspecified-animal','sugar'],source:milkSource,note:'Illustrative milk and sugar formulation; other sweeteners or flavorings may be present.'},
]
function plan(raw,stages){
 const master=stable(raw.map(r=>({...r,_id:String(r._id),parentId:r.parentId?String(r.parentId):null})))
 const byId=new Map(master.map(r=>[r._id,r])), added=[], aliases=[], refs=[], blocked=[]
 const allStages=stable(stages), proposed=new Map(), owners=new Map()
 const namesKey=n=>key(n).split(' ').filter(Boolean).sort().join(' ')
 for(const r of master)for(const n of labels(r)){const k=namesKey(n);if(!k)continue;if(!owners.has(k))owners.set(k,new Set());owners.get(k).add(r._id)}
 const addOwner=(n,id)=>{const k=namesKey(n);if(!owners.has(k))owners.set(k,new Set());owners.get(k).add(id)}
 const rejected=s=>['rejected','retired','superseded'].includes(s.reviewStatus)
 const staged=(slug)=>allStages.filter(s=>s._id===`${seed}:${slug}`&&s.proposedIdentity?.slug===slug&&allowed(s)).map(s=>byId.get(String(s.canonicalIngredientId))).filter(r=>r?.status==='active')
 function exact(name){return [...byId.values()].filter(r=>labels(r).some(n=>key(n)===key(name)))}
 for(const e of entries){
   const seedRows=staged(e.slug)
   const primary=[...new Map([...seedRows,...exact(e.name),...master.filter(r=>r.slug===e.slug)].map(r=>[r._id,r])).values()]
   const direct=primary.length?primary:[...new Map(e.names.flatMap(exact).map(r=>[r._id,r])).values()]
   if(e.optional&&!direct.length)continue
   // Different existing identities are never merged. A collision is for manual review.
   if(direct.length>1||direct.some(r=>r.status!=='active')||allStages.some(s=>s.proposedIdentity?.slug===e.slug&&rejected(s))){blocked.push({slug:e.slug,reason:'identity_conflict_or_rejected'});continue}
   let row=direct[0]
   if(!row&&e.create){
     if([e.name,...e.names].some(n=>owners.has(namesKey(n)))){blocked.push({slug:e.slug,reason:'name_collision'});continue}
     const _id=digest(`${version}:${e.slug}`).slice(0,24)
     if(byId.has(_id)){blocked.push({slug:e.slug,reason:'id_collision'});continue}
     row={_id,slug:e.slug,canonicalName:e.name,aliases:e.names,parentId:null,status:'active',attributes:{ingredientIntelligence:{schemaVersion:1,source:version,identityReviewStatus:'operator_declared',category:e.components?'compound':'pantry',compositionStatus:e.components?'requires_actual_formulation':'unknown_review_required'}}}
     added.push(row);byId.set(_id,row);for(const n of labels(row))addOwner(n,_id)
   }
   if(!row||!valid(row._id)||!labels(row).some(n=>[e.name,...e.names].some(v=>key(v)===key(n)))){blocked.push({slug:e.slug,reason:'target_not_confirmed'});continue}
   proposed.set(e.slug,row)
   const newAliases=[]
   for(const n of [e.name,...e.names]){if(labels(row).some(x=>key(x)===key(n)))continue;if([...(owners.get(namesKey(n))||[])].some(x=>x!==row._id)){blocked.push({slug:e.slug,name:n,reason:'alias_collision'});continue}newAliases.push(n);addOwner(n,row._id)}
   if(newAliases.length)aliases.push({id:row._id,aliases:newAliases,before:row.aliases||[]})
 }
 // Dependencies use exact resolved seed identities or newly added identities, not guesses.
 function component(slug){const found=proposed.get(slug);if(found)return found;const candidates=[...new Map([...staged(slug),...master.filter(r=>r.slug===slug&&r.status==='active')].map(r=>[r._id,r])).values()];return candidates.length===1?candidates[0]:null}
 for(const e of entries){
   const row=proposed.get(e.slug);if(!row)continue
   const refId=`${version}:${e.slug}`
   const old=allStages.find(s=>String(s._id)===refId)
   if(old){if(!allowed(old)||String(old.canonicalIngredientId)!==row._id)blocked.push({slug:e.slug,reason:'existing_reference_conflict'});continue}
   if(arr(e.components).some(slug=>!component(slug))){blocked.push({slug:e.slug,reason:'unresolved_component',components:arr(e.components).filter(slug=>!component(slug))});continue}
   if(allStages.some(s=>String(s.canonicalIngredientId)===row._id&&rejected(s))){blocked.push({slug:e.slug,reason:'rejected_existing_identity'});continue}
   if(e.optional&&refs.some(s=>String(s.canonicalIngredientId)===row._id&&arr(s.proposedIdentity?.possibleComponentSlugs).length))continue
   if(e.optional&&allStages.some(s=>allowed(s)&&String(s.canonicalIngredientId)===row._id&&arr(s.proposedIdentity?.possibleComponentSlugs).length))continue
   if(arr(e.components).length&&allStages.some(s=>allowed(s)&&String(s.canonicalIngredientId)===row._id&&arr(s.proposedIdentity?.possibleComponentSlugs).length)){blocked.push({slug:e.slug,reason:'existing_composition_requires_review'});continue}
   refs.push({_id:refId,sourceKey:version,sourceDatasetVersion:version,kind:'editorial_identity_proposal',sourceName:e.source.name,sourceUri:e.source.uri,referenceSource:e.source,referenceNote:e.note||'',reviewStatus:'pending',identityDecision:added.some(a=>a._id===row._id)?'insert':'reuse',identityConflict:null,originalName:row.canonicalName,canonicalIngredientId:row._id,proposedIdentity:{slug:e.slug,canonicalName:row.canonicalName,aliases:row.aliases||[],possibleComponentSlugs:e.components||[],allergenHints:[],compositionStatus:e.components?'requires_actual_formulation':'unknown_review_required'},allergenProposals:[],possibleComponentsAreExamplesOnly:true,compositionVerification:'requires_actual_formulation',allergenStatus:'unknown_review_required'})
 }
 // No partially linked reference; verify the actual engine can resolve every component.
 const effective=[...master,...added].map(r=>{const a=aliases.find(x=>x.id===r._id);return a?{...r,aliases:[...arr(r.aliases),...a.aliases]}:r})
 const engine=createIngredientIntelligence({ingredients:effective,editorial:[...allStages,...refs]})
 const checks=entries.filter(e=>e.components&&(!e.optional||proposed.has(e.slug))).map(e=>{const row=proposed.get(e.slug);const node=row?engine.preview([{name:row.canonicalName,canonicalIngredientId:row._id}]).ingredients[0]:null;return {slug:e.slug,linkedComponents:arr(node?.possibleComponents).filter(c=>c.canonicalIngredient).map(c=>c.canonicalIngredient.canonicalName),expected:e.components.length,complete:arr(node?.possibleComponents).filter(c=>c.canonicalIngredient).length===e.components.length}})
 const body={masterHash:digest(master),stageHash:digest(allStages),added,aliases,refs,blocked,checks}
 return {...body,planHash:digest(body)}
}
function selfTest(){
 const names=[['mirin','Mirin'],['sake-cooking-wine','Sake cooking wine'],['sticky-rice','Sticky rice'],['rice','Rice'],['water','Water'],['milk-unspecified-animal','Milk'],['sugar','Sugar']]
 const master=names.map(([slug,canonicalName],i)=>({_id:String(i+1).padStart(24,'0'),slug,canonicalName,aliases:[],status:'active'}))
 const stage=master.map(r=>({_id:`${seed}:${r.slug}`,kind:'editorial_identity_proposal',identityDecision:'reuse',reviewStatus:'pending',canonicalIngredientId:r._id,proposedIdentity:{slug:r.slug,possibleComponentSlugs:[]}}))
 const p=plan(master,stage);assert.equal(p.added.length,4);assert.equal(p.refs.length,6);assert(p.checks.every(x=>x.complete));assert(!p.blocked.length)
 const next=plan([...master,...p.added].map(r=>({...r,aliases:[...arr(r.aliases),...arr(p.aliases.find(a=>a.id===r._id)?.aliases)]})),[...stage,...p.refs]);assert.equal(next.added.length+next.refs.length+next.aliases.length,0)
 const bad=plan([...master,{_id:'f'.repeat(24),slug:'other-mirin',canonicalName:'Mirin (Japanese sweet cooking rice wine)',aliases:[],status:'inactive'}],stage);assert(bad.blocked.some(x=>x.slug==='mirin'));assert(!bad.aliases.some(x=>x.aliases.includes('Mirin (Japanese sweet cooking rice wine)')))
 const engine=createIngredientIntelligence({ingredients:[...master,...p.added],editorial:[...stage,...p.refs]});const preview=engine.preview(['Mirin']);assert.equal(preview.verifiedAllergens.length,0);assert.equal(preview.ingredients[0].components.length,0);assert.equal(preview.ingredients[0].possibleComponents.length,3);assert.equal(preview.ingredients[0].exampleSources[0].uri,jst.uri)
 console.log('PASS: sourced examples, canonical child links, idempotency, collision protection, no verified allergen or actual formulation invented.')
}
async function main(){
 const mode=process.argv[2];if(mode==='--self-test'){selfTest();return}assert(['--dry-run','--apply'].includes(mode),'Use --self-test, --dry-run or --apply')
 const {default:dotenv}=await import('dotenv');dotenv.config({quiet:true});const {default:mongoose}=await import('mongoose');const {readSecretFromBoundary}=await import('../src/integrations/secrets/secretsBoundary.service.js');const {CanonicalIngredient}=await import('../src/modules/catalog/catalog.models.js')
 const client=new mongoose.mongo.MongoClient(readSecretFromBoundary('MONGODB_URI',{required:true}),{serverSelectionTimeoutMS:15000});const oid=x=>new mongoose.Types.ObjectId(x)
 try{await client.connect();const db=client.db();assert.equal(db.databaseName,'epantry');assert.equal(CanonicalIngredient.collection.name,'ingredients');const master=db.collection('ingredients'),stage=db.collection('ingredientImportCandidates');const dir=join(homedir(),'Downloads','EPANTRY-M4-data'),file=join(dir,'composition-enrichment-plan.json');await mkdir(dir,{recursive:true,mode:0o700})
 const makePlan=async session=>plan(await master.find({},{session}).toArray(),await stage.find({kind:'editorial_identity_proposal'},{session}).toArray())
 const p=await makePlan();const report={mode,newIdentities:p.added.map(r=>r.canonicalName),aliasUpdates:p.aliases.map(({before,...x})=>x),referenceCount:p.refs.length,checks:p.checks,reviewRequired:p.blocked,planHash:p.planHash,databaseWrites:0}
 if(mode==='--dry-run'){await writeFile(file,JSON.stringify(p,null,2),{mode:0o600});console.log(JSON.stringify(report,null,2));return}
 assert.equal(JSON.parse(await readFile(file,'utf8')).planHash,p.planHash,'Stale dry-run; run again');assert(p.refs.filter(r=>arr(r.proposedIdentity?.possibleComponentSlugs).length).every(r=>p.checks.some(c=>c.slug===r.proposedIdentity.slug&&c.complete)), 'A proposed reference has unresolved components; inspect dry-run')
 const backup=join(dir,`composition-before-${Date.now()}.json`);await writeFile(backup,JSON.stringify({aliases:p.aliases,newIds:p.added.map(r=>r._id),newReferenceIds:p.refs.map(r=>r._id)},null,2),{flag:'wx',mode:0o600})
 const session=client.startSession();let writes=0
 try{await session.withTransaction(async()=>{assert.equal((await makePlan(session)).planHash,p.planHash,'Database changed; rerun dry-run');writes=0;const now=new Date();for(const r of p.added){const doc=new CanonicalIngredient({...r,_id:oid(r._id)});await doc.validate();await master.insertOne({...doc.toObject(),createdAt:now,updatedAt:now},{session});writes++}for(const a of p.aliases){const r=await master.updateOne({_id:oid(a.id),status:'active'},{$addToSet:{aliases:{$each:a.aliases}},$set:{updatedAt:now}},{session});assert.equal(r.matchedCount,1);writes+=r.modifiedCount}for(const r of p.refs){await stage.insertOne({...r,canonicalIngredientId:oid(r.canonicalIngredientId),createdAt:now},{session});writes++}},{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}})}finally{await session.endSession()}
 const after=await makePlan();assert(p.refs.filter(r=>arr(r.proposedIdentity?.possibleComponentSlugs).length).every(r=>after.checks.some(c=>c.slug===r.proposedIdentity.slug&&c.complete)));console.log(JSON.stringify({...report,mode:'applied',databaseWrites:writes,backup,remainingSafeChanges:after.added.length+after.refs.length+after.aliases.length,checks:after.checks,reviewRequired:after.blocked,activatedAllergenRelations:0},null,2))
 }finally{await client.close()}
}
try{await main()}catch(e){console.error('Composition enrichment failed:',e.message);process.exitCode=1}
