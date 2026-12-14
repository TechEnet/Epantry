/** M4: run --self-test, --dry-run, --apply, --baseline or --review-report from backend. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { approvedIngredientPacket, publicIngredientReview, readCustomerIngredientReview, planLegacyIngredientLinks, atlasRoot } from '../src/modules/foodIntelligence/ingredientCustomer.service.js'
import { createIngredientIntelligence } from '../src/modules/foodIntelligence/ingredientIntelligence.service.js'
import { publicHostListingFilter, publicHostFoodFacts, publicListing } from '../src/modules/hostOperations/hostUnifiedListing.public.js'
const dir=join(homedir(),'Downloads','EPANTRY-M4-data')
const planPath=join(dir,'migration-dry-run.json')
const arr=x=>Array.isArray(x)?x:[]
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const oid=n=>n.toString(16).padStart(24,'0')
const sample=(n,name,slug,aliases=[],parentId=null)=>({_id:oid(n),canonicalName:name,slug,aliases,parentId,status:'active'})
const ingredientsFixture=[sample(1,'Eggplant','eggplant',['Brinjal','Baingan','बैंगन']),sample(2,'Chicken','chicken'),sample(3,'Chicken thighs','chicken-thighs',[],oid(2)),sample(4,'Soy Sauce','soy-sauce'),sample(5,'Soybeans','soybeans'),sample(6,'Wheat','wheat')]
const fixturePacket={type:'kitchen_recipe',shareRecipe:true,ingredients:[{name:'Baingan',quantity:2,unit:'g'},{name:'Chicken thighs',quantity:1,unit:'g'},{name:'Soy Sauce',compositionConfirmed:true,components:[{name:'Soybeans'},{name:'Wheat'}]}],allergens:[{key:'soy',relationship:'contains'},{key:'wheat',relationship:'does_not_contain'}]}
async function selfTest(){
 let count=0;const check=async(name,fn)=>{await fn();console.log('PASS '+name);count++}
 const record={_id:oid(90),status:'submitted_for_review',packet:{...fixturePacket,ingredients:[{name:'PRIVATE DRAFT'}]},publishedPacket:fixturePacket,ingredientIntelligenceReview:{schemaVersion:1,reviewedByUserId:'PRIVATE',allergenSuggestions:[{key:'PRIVATE'}]}}
 const engine=createIngredientIntelligence({ingredients:ingredientsFixture})
 const preview=engine.preview(fixturePacket.ingredients)
 await check('Approved packet, never draft or restricted listing',()=>{assert.equal(approvedIngredientPacket(record),fixturePacket);assert.equal(approvedIngredientPacket({...record,moderationStatus:'restricted'}),null);assert.equal(approvedIngredientPacket({...record,publishedPacket:null}),null)})
 await check('Public projection preserves names and variant IDs',()=>{const r=publicIngredientReview(record,preview);assert.equal(r.ingredients[0].name,'Baingan');assert.equal(r.ingredients[0].canonicalIngredientId,oid(1));assert.equal(r.ingredients[1].canonicalIngredientId,oid(3));assert.equal(r.ingredients[1].atlasIngredientId,oid(2));assert(!JSON.stringify(r).includes('PRIVATE'))})
 await check('Confirmed actual nested ingredients only',()=>{const r=publicIngredientReview(record,preview);assert.equal(r.ingredients[2].components.length,2);const generic=engine.preview([{name:'Soy Sauce'}]);assert.equal(publicIngredientReview(record,generic).ingredients[0].components.length,0)})
 await check('No private composition even with aggregate allergen signals',()=>{const r=publicIngredientReview({...record,publishedPacket:{...fixturePacket,shareRecipe:false}},preview);assert.deepEqual(r.ingredients,[]);assert(!JSON.stringify(r).includes('Chicken'))})
 await check('Unsupported absence becomes unknown, never free-from',()=>{const r=publicIngredientReview(record,preview);assert.equal(r.declaredAllergens[1].outcome,'unknown');assert.equal(r.freeFromVerificationAllowed,false);assert.equal(publicHostFoodFacts(fixturePacket).allergens[1].relationType,'unknown');assert.equal(publicListing({...record,title:'Sample',type:'kitchen_recipe'}).allergens[1].relationship,'unknown')})
 await check('Unverified suggestions separate from verified findings',()=>{const r=publicIngredientReview(record,{...preview,verifiedAllergens:[],allergenSuggestions:[{key:'soy',canonicalName:'Soy',sourceUri:'PRIVATE',path:[0]}]});assert.deepEqual(r.ingredientFindings,[]);assert.deepEqual(r.possibleAllergens,[{key:'soy',name:'Soy'}]);assert(!JSON.stringify(r).includes('PRIVATE'))})
 await check('Database failure remains explicitly unknown',async()=>{const r=await readCustomerIngredientReview(null,record);assert.equal(r.available,false);assert.equal(r.freeFromVerificationAllowed,false);assert.deepEqual(r.ingredientFindings,[])})
 await check('Legacy migration adds IDs only; skips reviewed snapshot and draft',()=>{assert.equal(planLegacyIngredientLinks(record,ingredientsFixture).updates.length,0);const old={...record,ingredientIntelligenceReview:null};const result=planLegacyIngredientLinks(old,ingredientsFixture);assert.equal(result.updates.length,5);assert(result.updates.every(r=>r.path.startsWith('publishedPacket.')&&r.path.endsWith('.canonicalIngredientId')));assert.equal(fixturePacket.ingredients[0].canonicalIngredientId,undefined)})
 await check('Missing grocery composition is not invented',()=>{const old={status:'approved',packet:{type:'grocery',labelDeclaration:{ingredients:'Milk, wheat, salt'}}};assert.deepEqual(planLegacyIngredientLinks(old,ingredientsFixture).updates,[])})
 await check('Stale ID, ambiguous name and token order do not auto-migrate',()=>{const old={status:'approved',packet:{...fixturePacket,ingredients:[{name:'Chicken thighs',canonicalIngredientId:oid(1)},{name:'Thighs chicken'},{name:'Unknown'}]}};const result=planLegacyIngredientLinks(old,ingredientsFixture);assert.equal(result.updates.length,0);assert.equal(result.unresolved.length,3)})
 await check('Atlas rejects inactive, missing and circular parent',()=>{assert.equal(atlasRoot(ingredientsFixture[2],ingredientsFixture).canonicalName,'Chicken');assert.equal(atlasRoot({...ingredientsFixture[2],parentId:oid(99)},ingredientsFixture),null);assert.equal(atlasRoot({...ingredientsFixture[2],parentId:oid(3)},[{...ingredientsFixture[2],parentId:oid(3)}]),null)})
 await check('Customer route and UI hooks wired to approved read model',async()=>{const sources=await Promise.all([readFile('src/modules/hostOperations/hostUnifiedListing.routes.js','utf8'),readFile('src/modules/catalog/catalog.public.service.js','utf8'),readFile('src/modules/catalog/ingredient.knowledge.service.js','utf8'),readFile('../frontend/src/features/recipes/pages/RecipeDetailPage.jsx','utf8'),readFile('../frontend/src/features/grocery/pages/ProductDetailPage.jsx','utf8'),readFile('src/modules/hostOperations/hostRecipeIngredientIdentity.service.js','utf8')]);assert(sources[0].includes('readCustomerIngredientReview(mongoose.connection.db, record)'));assert(sources[1].includes('readCustomerIngredientReview(HostUnifiedListingPacket.db.db, record)'));assert(sources[2].includes('geographyReference: root'));assert(sources[3].includes('<IngredientComposition node={ingredient.ingredientReview}'));assert(sources[4].includes('<CustomerIngredientReview'));assert(sources[5].includes('createIngredientIntelligence'))})
 console.log(`M4 self-test passed: ${count} cases (fixtures and source wiring only; no database connection).`)
}
async function buildPlan(db,session){
 const opt=session?{session}:{}
 const ingredients=await db.collection('ingredients').find({status:'active'},{...opt,projection:{canonicalName:1,slug:1,aliases:1,parentId:1,status:1}}).sort({_id:1}).toArray()
 const records=await db.collection('hostUnifiedListingPackets').find(publicHostListingFilter(),opt).sort({_id:1}).toArray()
 const changes=[],unresolved=[];let legacyGroceryWithoutStructure=0,legacyWithoutAllergenDeclarations=0,legacyCompoundWithoutConfirmation=0,reviewed=0
 const editorials=await db.collection('ingredientImportCandidates').find({kind:'editorial_identity_proposal'},opt).toArray()
 const compoundIds=new Set(editorials.filter(row=>arr(row.proposedIdentity?.possibleComponentSlugs).length).map(row=>String(row.canonicalIngredientId||'')))
 const engine=createIngredientIntelligence({ingredients})
 for(const record of records){const packet=approvedIngredientPacket(record);if(!packet)continue;const id=String(record._id)
   if(record.ingredientIntelligenceReview){reviewed++;continue}
   if(packet.type==='grocery'&&!arr(packet.groceryIngredientDeclarations).length)legacyGroceryWithoutStructure++
   if(!arr(packet.allergens).length&&!String(packet.labelDeclaration?.allergens||'').trim())legacyWithoutAllergenDeclarations++
   const rows=packet.type==='grocery'?arr(packet.groceryIngredientDeclarations):arr(packet.ingredients)
   if(rows.some(row=>compoundIds.has(engine.match(row).canonicalIngredient?.canonicalIngredientId)&&!(row.compositionConfirmed===true&&arr(row.components).length)))legacyCompoundWithoutConfirmation++
   const plan=planLegacyIngredientLinks(record,ingredients)
   if(plan.updates.length)changes.push({id,recordHash:digest(record),updates:plan.updates})
   if(plan.unresolved.length)unresolved.push({id,lines:plan.unresolved})
 }
 const body={database:db.databaseName,masterCount:ingredients.length,masterHash:digest(ingredients),eligibleApprovedRecords:records.length,reviewed,recordsToUpdate:changes.length,linksToAdd:changes.reduce((n,r)=>n+r.updates.length,0),legacyGroceryWithoutStructure,legacyWithoutAllergenDeclarations,legacyCompoundWithoutConfirmation,changes,unresolved}
 return {plan:{...body,planHash:digest(body)},records}
}
async function baseline(db){
 const {plan}=await buildPlan(db)
 const recipe={_id:oid(90),status:'approved',type:'kitchen_recipe',packet:{type:'kitchen_recipe',shareRecipe:true,ingredients:[{name:'Baingan'},{name:'Chicken thighs, boneless and skinless'},{name:'Soy Sauce',compositionConfirmed:true,components:[{name:'Soybeans'},{name:'Wheat'},{name:'Water'},{name:'Salt'}]}]}}
 const review=await readCustomerIngredientReview(db,recipe)
 const checks={approvedReadAvailable:review.available,aliasIdentity:Boolean(review.ingredients[0]?.canonicalIngredientId),chickenVariantRoot:review.ingredients[1]?.atlasIngredientName?.toLowerCase()==='chicken',actualComposition:review.ingredients[2]?.components?.length===4,allergenSignals:[...review.possibleAllergens,...review.ingredientFindings].some(row=>row.key==='wheat'),noFreeFrom:review.freeFromVerificationAllowed===false,migrationIdempotent:plan.linksToAdd===0}
 const counts={ingredients:plan.masterCount,allergens:await db.collection('allergens').countDocuments(),activeAllergenRelations:await db.collection('ingredientRelations').countDocuments({status:'active'}),editorial:await db.collection('ingredientImportCandidates').countDocuments({kind:'editorial_identity_proposal'}),externalStaged:await db.collection('ingredientImportCandidates').countDocuments({kind:{$in:['source_food_observation','source_ontology_term']}}),approvedReviews:plan.reviewed,eligibleApprovedRecords:plan.eligibleApprovedRecords,unresolvedLegacyListings:plan.unresolved.length,legacyGroceryWithoutStructure:plan.legacyGroceryWithoutStructure,legacyWithoutAllergenDeclarations:plan.legacyWithoutAllergenDeclarations,legacyCompoundWithoutConfirmation:plan.legacyCompoundWithoutConfirmation,remainingLinks:plan.linksToAdd}
 const report={module:'M4',readOnly:true,databaseWrites:0,counts,checks,passed:Object.values(checks).every(Boolean),releaseNote:'Technical baseline only. Zero active relationships or unreviewed legacy listings are not evidence of allergen safety. Authenticated browser and approval tests are separate.'}
 console.log(JSON.stringify(report,null,2));if(!report.passed)process.exitCode=1
}
async function run(){let client;try{
 const mode=process.argv[2];if(mode==='--self-test'){await selfTest();return}
 if(!['--dry-run','--apply','--baseline','--review-report'].includes(mode))throw Error('Usage: --self-test | --dry-run | --apply | --baseline | --review-report')
 const {default:dotenv}=await import('dotenv');dotenv.config({quiet:true});const {readSecretFromBoundary}=await import('../src/integrations/secrets/secretsBoundary.service.js');const {default:mongoose}=await import('mongoose');client=new mongoose.mongo.MongoClient(readSecretFromBoundary('MONGODB_URI',{required:true}),{serverSelectionTimeoutMS:15000});await client.connect();const db=client.db()
 if(mode==='--baseline'){await baseline(db);return}
 await mkdir(dir,{recursive:true,mode:0o700})
 if(mode==='--review-report'){
   const {plan}=await buildPlan(db)
   const proposals=await db.collection('ingredientImportCandidates').find({kind:'editorial_identity_proposal'},{projection:{originalName:1,canonicalIngredientId:1,proposedIdentity:1,allergenProposals:1,reviewStatus:1}}).toArray()
   const relations=await db.collection('ingredientRelations').find({status:{$in:['active','draft']}},{projection:{canonicalIngredientId:1,allergenId:1,relationType:1,status:1}}).toArray()
   const mappings=new Map(relations.map(row=>[`${row.canonicalIngredientId}:${row.allergenId}:${row.relationType}`,row.status]))
   const review=proposals.flatMap(row=>arr(row.allergenProposals).map(h=>({ingredient:row.originalName,canonicalIngredientId:String(row.canonicalIngredientId||''),key:h.allergenKey||h.key,allergenId:String(h.allergenId||''),relationship:h.relationType,source:h.evidenceUri,jurisdiction:h.jurisdiction,reviewStatus:mappings.get(`${row.canonicalIngredientId}:${h.allergenId}:${h.relationType}`)||'requires_evidence_review'})))
   const compounds=proposals.filter(row=>arr(row.proposedIdentity?.possibleComponentSlugs).length).map(row=>({ingredient:row.originalName,exampleComponentSlugs:row.proposedIdentity.possibleComponentSlugs,reviewStatus:'requires_actual_formulation'}))
   const path=join(dir,'pending-review.json');await writeFile(path,JSON.stringify({database:db.databaseName,allergenProposals:review,compoundExamples:compounds,legacyReview:{unresolved:plan.unresolved,groceryWithoutStructure:plan.legacyGroceryWithoutStructure,withoutAllergenDeclarations:plan.legacyWithoutAllergenDeclarations,compoundWithoutConfirmation:plan.legacyCompoundWithoutConfirmation},note:'Review in existing Admin ingredient library. Never activate proposals solely because a generic regulation mentions the allergen.'},null,2),{mode:0o600});console.log(JSON.stringify({path,allergenProposals:review.length,compoundExamples:compounds.length,databaseWrites:0},null,2));return
 }
 const {plan,records}=await buildPlan(db)
 if(mode==='--dry-run'){await writeFile(planPath,JSON.stringify(plan,null,2),{mode:0o600});console.log(JSON.stringify({...plan,changes:undefined,unresolved:plan.unresolved,planFile:planPath,databaseWrites:0},null,2));return}
 const previous=JSON.parse(await readFile(planPath,'utf8'));if(previous.planHash!==plan.planHash)throw Error('Dry-run no longer matches database. Run --dry-run again.')
 if(!plan.changes.length){console.log(JSON.stringify({module:'M4',databaseWrites:0,remainingLinks:0,note:'No eligible migration changes.'},null,2));return}
 const backupPath=join(dir,`before-${Date.now()}-${plan.planHash.slice(0,10)}.json`)
 const EJSON=mongoose.mongo.BSON?.EJSON
 if(!EJSON)throw Error('MongoDB BSON EJSON unavailable; backup cannot be made.')
 const changedIds=new Set(plan.changes.map(row=>row.id));await writeFile(backupPath,EJSON.stringify(records.filter(row=>changedIds.has(String(row._id))),{relaxed:false}),{mode:0o600,flag:'wx'})
 const session=client.startSession();let updated=0
 try{await session.withTransaction(async()=>{updated=0;const current=await buildPlan(db,session);if(current.plan.planHash!==plan.planHash)throw Error('Database changed during migration; transaction aborted.');for(const change of current.plan.changes){const record=current.records.find(row=>String(row._id)===change.id);const set=Object.fromEntries(change.updates.map(row=>[row.path,row.id]));const result=await db.collection('hostUnifiedListingPackets').updateOne({_id:record._id,__v:record.__v??null},{$set:set,$inc:{__v:1}},{session});if(result.modifiedCount!==1)throw Error('Concurrent listing change; transaction aborted.');updated++}},{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}})}finally{await session.endSession()}
 const after=await buildPlan(db);console.log(JSON.stringify({module:'M4',databaseWrites:updated,linksAdded:plan.linksToAdd,backupPath,remainingLinks:after.plan.linksToAdd,unresolvedLegacyListings:after.plan.unresolved.length},null,2));if(after.plan.linksToAdd)process.exitCode=1
 }catch(e){console.error('M4 failed:',e.name,e.message);process.exitCode=1}finally{if(client)await client.close()}}
await run()
