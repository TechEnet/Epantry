/** Run from backend: --self-test (no database) | --baseline (read-only MongoDB). */
import assert from 'node:assert/strict'
import { createIngredientIntelligence, loadIngredientIntelligence, ingredientIntelligenceKey } from '../src/modules/foodIntelligence/ingredientIntelligence.service.js'
const oid = n => n.toString(16).padStart(24,'0')
function selfTest(){
  const ingredients=[
    [1,'Eggplant','eggplant',['Brinjal','Baingan','बैंगन','Aubergine']],
    [2,'Chicken','chicken',[]],[3,'Chicken thighs','chicken-thighs',['Chicken thigh'],2],
    [4,'Boneless skinless chicken thighs','boneless-skinless-chicken-thighs',['Chicken thighs, boneless and skinless'],3],
    [5,'Soy sauce','soy-sauce',[]],[6,'Soybeans','soybeans',['Soya beans']], [7,'Wheat','wheat',[]],
    [8,'Water','water',[]],[9,'Salt','salt',[]],[10,'Milk','milk',['Doodh']],
    [11,'Garam masala','garam-masala',[]],[12,'Sesame','sesame',[]],
    [13,'Almond','almond',['Nut']], [14,'Cashew','cashew',['Nut']],
    [15,'Broken lineage','broken',[],99],[16,'Loop A','loop-a',[],17],[17,'Loop B','loop-b',[],16],
  ].map(([n,canonicalName,slug,aliases,parent])=>({_id:oid(n),canonicalName,slug,aliases,parentId:parent?oid(parent):null,status:'active'}))
  const allergens=[['soy','Soy'],['wheat','Wheat'],['milk','Milk'],['sesame','Sesame']].map(([key,canonicalName],i)=>({_id:oid(i+101),key,canonicalName,status:'active'}))
  const evidenceSources=[6,7,10,12].map(n=>({_id:oid(n+200),entityId:oid(n),entityType:'ingredient',evidenceState:'verified_source',sourceUri:'https://example.invalid/test-only'}))
  const relation=(n,a,type,overrides={})=>({_id:oid(n+300),canonicalIngredientId:oid(n),allergenId:oid(a),relationType:type,status:'active',evidenceState:'verified_source',evidenceSourceId:oid(n+200),createdByUserId:oid(501),approvedByUserId:oid(502),approvedAt:'2020-01-01',mappingVersion:1,...overrides})
  const relations=[relation(6,101,'contains'),relation(7,102,'contains'),relation(10,103,'may_contain'),relation(12,104,'cross_contact'),relation(7,103,'contains',{status:'draft'}),relation(7,104,'contains',{evidenceSourceId:oid(999)}),relation(6,103,'contains',{approvedByUserId:oid(501)}),relation(6,102,'contains',{effectiveTo:'2020-01-01'}),relation(10,101,'contains',{evidenceSourceId:oid(206)})]
  const editorial=(n,possibleComponentSlugs=[],allergenProposals=[])=>({_id:'test:'+n,kind:'editorial_identity_proposal',canonicalIngredientId:oid(n),identityDecision:'insert',reviewStatus:'pending',proposedIdentity:{slug:ingredients.find(x=>x._id===oid(n)).slug,possibleComponentSlugs},allergenProposals})
  const hint=(n)=>({allergenId:oid(n),status:'draft',relationType:'contains',jurisdiction:'US'})
  const engine=createIngredientIntelligence({ingredients,allergens,relations,evidenceSources,editorial:[editorial(5,['soybeans','wheat','water','salt']),editorial(6,[],[hint(101)]),editorial(7,[],[hint(102)]),editorial(10,[],[hint(103)]),editorial(11,['sesame'])],sourceRecords:[{_id:'source:1',kind:'source_food_observation',sourceKey:'test',originalName:'Regional food',reviewStatus:'pending'}],now:'2026-01-01'})
  let tests=0
  const check=(name,fn)=>{fn();tests++;console.log('PASS '+name)}
  check('Multilingual exact aliases preserve original text',()=>{for(const n of ['Brinjal','Baingan','बैंगन','Aubergine']){const r=engine.match(n);assert.equal(r.originalName,n);assert.equal(r.canonicalIngredient.canonicalIngredientId,oid(1))};assert.notEqual(ingredientIntelligenceKey('का'),ingredientIntelligenceKey('क'))})
  check('Chicken cut remains separate; Atlas resolves root',()=>{const r=engine.match('Chicken thighs, boneless and skinless');assert.equal(r.canonicalIngredient.canonicalIngredientId,oid(4));assert.equal(r.atlasIngredient.canonicalIngredientId,oid(2));assert.equal(r.hierarchy.length,3)})
  check('Token reorder only suggests; explicit selection required',()=>{assert.equal(engine.match('thighs chicken').matchStatus,'confirmation_required');assert.equal(engine.match({name:'thighs chicken',canonicalIngredientId:oid(3)}).matchStatus,'selected')})
  check('Ambiguity and stale IDs fail closed',()=>{assert.equal(engine.match('Nut').matchStatus,'ambiguous');assert.equal(engine.match({name:'Nut',canonicalIngredientId:oid(14)}).matchStatus,'selected');assert.equal(engine.match({name:'Wheat',canonicalIngredientId:oid(10)}).matchStatus,'id_name_conflict')})
  check('No substring guesses or external auto-promotion',()=>{assert.equal(engine.match('milk-free chocolate').matchStatus,'unknown');assert.equal(engine.match('Regional food').sourceCandidates.length,1);assert.equal(engine.match('Regional food').canonicalIngredient,null)})
  check('Invalid parent and cycles do not supply Atlas root',()=>{assert.equal(engine.match('Broken lineage').atlasIngredient,null);assert.equal(engine.match('Loop A').atlasIngredient,null)})
  check('Generic sauce examples never create actual allergen findings',()=>{const r=engine.preview(['Soy sauce']);assert.equal(r.ingredients[0].possibleComponents.length,4);assert.equal(r.ingredients[0].components.length,0);assert.equal(r.verifiedAllergens.length,0);assert.equal(r.allergenSuggestions.length,0);assert.equal(r.ingredients[0].possibleComponents.find(c=>c.slug==='soybeans').possibleAllergens[0].key,'soy')})
  check('Confirmed actual nested sauce propagates verified positives, not absence',()=>{const r=engine.preview([{name:'Soy sauce',compositionConfirmed:true,components:['Soybeans','Wheat','Water','Salt']}]);assert.deepEqual(r.verifiedAllergens.map(x=>x.key).sort(),['soy','wheat']);assert.equal(r.ingredients[0].compositionStatus,'operator_declared');assert.equal(r.freeFromVerificationAllowed,false);assert.equal(r.publicationAllowed,false);assert.equal(r.evidenceComplete,false);assert(r.verifiedAllergens.every(x=>x.sources.every(s=>s.path.length===2)))})
  check('Unconfirmed components cannot become actual findings',()=>{const r=engine.preview([{name:'Soy sauce',components:['Soybeans']}]);assert.equal(r.verifiedAllergens.length,0);assert(r.issues.some(x=>x.code==='composition_not_confirmed'))})
  check('Draft, expired, mismatched, self-approved and missing evidence rejected',()=>{const r=engine.preview(['Soybeans','Wheat','Milk']);assert.deepEqual(r.verifiedAllergens.map(x=>x.key).sort(),['milk','soy','wheat']);assert.equal(r.verifiedAllergens.find(x=>x.key==='milk').outcome,'may_contain');assert(r.issues.some(x=>x.code==='allergen_relation_requires_review'));assert(r.allergenSuggestions.length>0)})
  check('M1 proposals work even with zero active mappings',()=>{const e=createIngredientIntelligence({ingredients,allergens,editorial:[editorial(6,[],[hint(101)]),editorial(7,[],[hint(102)]),editorial(5,['soybeans','wheat'])]});const r=e.preview([{name:'Soy sauce',compositionConfirmed:true,components:['Soybeans','Wheat']}]);assert.equal(r.verifiedAllergens.length,0);assert.deepEqual(r.allergenSuggestions.map(x=>x.key),['soy','wheat']);assert.equal(r.freeFromVerificationAllowed,false)})
  check('Contains, may contain, cross-contact, unknown stay distinct',()=>{const r=engine.preview(['Soybeans','Milk',{name:'Sesame',declaredAllergens:[{allergenId:oid(104),outcome:'unknown'}]}]);assert.deepEqual(r.verifiedAllergens.map(x=>x.outcome),['contains','may_contain','cross_contact']);assert.equal(r.declaredAllergens[0].outcome,'unknown')})
  check('Unknown ingredient is not allergen-free',()=>{const r=engine.preview(['Mystery food']);assert.equal(r.verifiedAllergens.length,0);assert.equal(r.evidenceState,'unknown_review_required');assert.equal(r.freeFromVerificationAllowed,false)})
  check('Circular composition and resource bounds',()=>{const r=engine.preview([{name:'Soy sauce',compositionConfirmed:true,components:[{name:'Soy sauce',compositionConfirmed:true,components:['Wheat']}]}]);assert(r.issues.some(x=>x.code==='composition_cycle'));assert.equal(r.verifiedAllergens.length,0);assert.throws(()=>engine.preview(Array(101).fill('Salt')));let nested='Salt';for(let i=0;i<15;i++)nested={name:'Unknown '+i,compositionConfirmed:true,components:[nested]};assert.equal(engine.preview([nested]).truncated,true)})
  check('Host cannot declare absence or inject verified evidence',()=>{const r=engine.preview([{name:'Salt',declaredAllergens:[{allergenId:oid(101),outcome:'free_from'}],verifiedAllergens:[{allergenId:oid(101),outcome:'contains'}],evidenceComplete:true}]);assert.equal(r.declaredAllergens.length,0);assert.equal(r.verifiedAllergens.length,0);assert.equal(r.freeFromVerificationAllowed,false)})
  console.log(`M2 self-test passed: ${tests} cases (in-memory; no MongoDB connection or writes).`)
}
async function baseline(db){
  const names=['Eggplant','Brinjal','Baingan','बैंगन','Chicken thighs, boneless and skinless','Soy sauce','Soybeans','Wheat','Garam masala','EPANTRY unknown ingredient 9a84d1']
  const {engine,counts}=await loadIngredientIntelligence(db,names)
  const matches=names.map(name=>{const r=engine.match(name);return {originalName:r.originalName,status:r.matchStatus,ingredient:r.canonicalIngredient?.canonicalName||null,ingredientId:r.canonicalIngredient?.canonicalIngredientId||null,atlas:r.atlasIngredient?.canonicalName||null,candidateCount:r.candidates.length,sourceCandidates:r.sourceCandidates.length}})
  const summary=r=>({ingredients:r.ingredients.map(x=>({name:x.originalName,status:x.matchStatus,compositionStatus:x.compositionStatus,possibleComponents:x.possibleComponents.map(c=>c.canonicalIngredient?.canonicalName||c.slug),declaredComponents:x.components.map(c=>c.originalName)})),verifiedAllergens:r.verifiedAllergens.map(a=>({key:a.key,outcome:a.outcome})),suggestions:[...new Set(r.allergenSuggestions.map(a=>a.key))],issues:[...new Set(r.issues.map(x=>x.code))],evidenceState:r.evidenceState,freeFromVerificationAllowed:r.freeFromVerificationAllowed,publicationAllowed:r.publicationAllowed})
  const generic=engine.preview(['Soy sauce','Garam masala']), declared=engine.preview([{name:'Soy sauce',compositionConfirmed:true,components:['Soybeans','Wheat','Water','Salt']}]), unknown=engine.preview([names.at(-1)])
  const aliasIds=matches.slice(0,4).map(r=>r.ingredientId)
  const checks={eggplantAliases:aliasIds.every(Boolean)&&new Set(aliasIds).size===1,chickenAtlas:Boolean(matches[4].atlas)&&engine.match(names[4]).atlasIngredient?.canonicalIngredientId===engine.match('Chicken').canonicalIngredient?.canonicalIngredientId&&matches[4].ingredientId!==engine.match('Chicken').canonicalIngredient?.canonicalIngredientId,compoundExamples:generic.ingredients.every(x=>x.possibleComponents.length>0&&x.components.length===0),nestedAllergenSignals:['soy','wheat'].every(k=>[...declared.allergenSuggestions,...declared.verifiedAllergens].some(a=>a.key===k||k==='soy'&&['soybeans','soya'].includes(a.key))),unknownFailsClosed:unknown.ingredients[0].matchStatus==='unknown'&&unknown.freeFromVerificationAllowed===false,allPreviewsRequireVerification:[generic,declared,unknown].every(x=>x.requiresVerification&&!x.publicationAllowed&&!x.freeFromVerificationAllowed)}
  const report={module:'M2',readOnly:true,databaseWrites:0,database:db.databaseName,counts,matches,examples:{genericCompound:summary(generic),actualDeclaredFormulation:summary(declared),unknown:summary(unknown)},checks,passed:Object.values(checks).every(Boolean),note:'Live samples are previews, not actual listing declarations. Staged M1 hints are not verified relationships. Host/Admin wiring is M3.'}
  console.log(JSON.stringify(report,null,2));if(!report.passed)process.exitCode=1
}
let client
try {
  const mode=process.argv[2]
  if(mode==='--self-test')selfTest()
  else if(mode==='--baseline'){
    const {default:dotenv}=await import('dotenv');dotenv.config({quiet:true})
    const {readSecretFromBoundary}=await import('../src/integrations/secrets/secretsBoundary.service.js')
    const {default:mongoose}=await import('mongoose')
    client=new mongoose.mongo.MongoClient(readSecretFromBoundary('MONGODB_URI',{required:true}),{serverSelectionTimeoutMS:15000})
    await client.connect();await baseline(client.db())
  }else{console.error('Usage: --self-test | --baseline');process.exitCode=2}
}catch(e){console.error('M2 check failed:',e.name,typeof e.code==='number'?e.code:'n/a');process.exitCode=1}
finally{if(client)await client.close()}
