/** EPANTRY M1. Save as backend/scripts/import-ingredient-intelligence-m1.mjs.
 * Run from backend. No new npm dependency. --prepare uses macOS curl/unzip.
 * Existing ingredient IDs, published snapshots, product versions and orders are never deleted.
 * Source observations and possible compositions are NOT authoritative allergens or nutrition.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const dir = join(homedir(), 'Downloads', 'EPANTRY-M1-data')
const seedPath = resolve('scripts', 'ingredient-master-seed-m1.json')
const preparedPath = join(dir, 'source-observations.json')
const planPath = join(dir, 'dry-run-plan.json')
const source = Object.freeze({ key: 'usda-fdc-sr-legacy-2018-04', name: 'USDA FoodData Central SR Legacy', release: '2018-04', url: 'https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip', citation: 'https://fdc.nal.usda.gov/download-datasets/' })
const foodonSource = Object.freeze({key:'foodon',name:'FoodOn Food Ontology',url:'https://purl.obolibrary.org/obo/foodon.owl',citation:'https://foodon.org/',license:'CC BY 4.0',licenseUri:'https://creativecommons.org/licenses/by/4.0/'})
const FDA = 'https://www.fda.gov/food/nutrition-food-labeling-and-critical-foods/food-allergies'
const EU = 'https://food.ec.europa.eu/food-safety/campaign-2026/allergies_en'
const EDITORIAL = 'epantry-editorial-v2'
function allergenReference(seed,k) { const a=seed.allergens.find(x=>x.key===k); assert(a); const eu=a.jurisdiction==='EU'; return {uri:eu?EU:FDA,jurisdiction:eu?'EU':'US',name:eu?'European Commission food allergen reference':'FDA Food Allergies (US major allergen reference)'} }
const hash = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex')
const key = x => String(x ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()
const tokenKey = x => key(x).split(' ').sort().join(' ')
const labels = row => [row.canonicalName, ...(Array.isArray(row.aliases) ? row.aliases : [])]
const sid = (kind, value) => hash(`epantry-m1:${kind}:${value}`).slice(0, 24)
const isId = x => /^[a-f0-9]{24}$/i.test(String(x || ''))
const save = (path, data) => { const tmp = `${path}.tmp`; writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 }); renameSync(tmp, path) }
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const unique = xs => [...new Set(xs)]
const chunk = (xs, n) => Array.from({length: Math.ceil(xs.length/n)}, (_, i) => xs.slice(i*n, (i+1)*n))
const isObject = v => v && typeof v === 'object' && !Array.isArray(v)

function csv(text) {
  let field = '', row = [], quoted = false, result = []
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) { if (c === '"' && text[i+1] === '"') { field += '"'; i++ } else if (c === '"') quoted = false; else field += c }
    else if (c === '"' && !field) quoted = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n') { row.push(field); result.push(row); row = []; field = '' }
    else if (c !== '\r') field += c
  }
  if (quoted) throw Error('Malformed CSV: unclosed quote')
  if (field || row.length) { row.push(field); result.push(row) }
  const header = (result.shift() || []).map(x => x.replace(/^\uFEFF/, ''))
  if (new Set(header).size !== header.length || !header.length) throw Error('Invalid CSV header')
  return result.filter(r => r.some(Boolean)).map(r => { if (r.length !== header.length) throw Error('CSV width mismatch'); return Object.fromEntries(header.map((h,i) => [h,r[i]])) })
}
function normalizeFdc(rows) {
  const ids = new Set()
  return rows.map(r => {
    const id = String(r.fdc_id || '').trim(), name = String(r.description || '').trim()
    if (!/^\d+$/.test(id) || !name || name.length > 2000 || ids.has(id) || r.data_type !== 'sr_legacy_food') throw Error('Unexpected or duplicate SR Legacy food row')
    ids.add(id)
    return { _id: `${source.key}:${id}`, sourceKey: source.key, sourceName: source.name, sourceRelease: source.release, externalReference: id, sourceUri: `https://fdc.nal.usda.gov/food-details/${id}/nutrients`, originalName: name, foodCategoryId: String(r.food_category_id || ''), publicationDate: String(r.publication_date || ''), reviewStatus: 'pending', allergenStatus: 'unknown_review_required', kind: 'source_food_observation' }
  })
}
// Only named FOODON classes, asserted direct parents and exact synonym annotations.
// No ontology inference, no auto-merging, no ingredient/allergen assertions.
const foodonPython = String.raw`
import sys,json,xml.etree.ElementTree as E,re
R='{http://www.w3.org/1999/02/22-rdf-syntax-ns#}'
O='{http://www.w3.org/2002/07/owl#}'
L='{http://www.w3.org/2000/01/rdf-schema#}'
S='{http://www.geneontology.org/formats/oboInOwl#}'
X='{http://www.w3.org/XML/1998/namespace}'
root=E.parse(sys.argv[1]).getroot()
if root.tag!=R+'RDF': raise ValueError('Expected RDF/XML ontology')
onto=root.find(O+'Ontology')
version=onto.find(O+'versionIRI') if onto is not None else None
release=version.get(R+'resource','') if version is not None else ''
if 'foodon' not in release.lower(): raise ValueError('Missing FoodOn version IRI')
rows=[]; seen=set()
for e in root.findall(O+'Class'):
    uri=e.get(R+'about','')
    if not re.fullmatch(r'https?://purl\.obolibrary\.org/obo/FOODON_\d+',uri): continue
    ident=uri.rsplit('/',1)[1]
    if ident in seen: continue
    if any((x.text or '').lower()=='true' for x in e.findall(O+'deprecated')): continue
    labels=[x for x in e.findall(L+'label') if x.text and x.text.strip()]
    if not labels: continue
    names=[x.text.strip() for x in labels if (x.get(X+'lang','') in ('','en','en-us','en-gb'))]
    if not names: names=[labels[0].text.strip()]
    name=names[0]
    if len(name)>2000: continue
    synonyms=[{'name':x.text.strip(),'language':x.get(X+'lang','')} for x in e.findall(S+'hasExactSynonym') if x.text and 0<len(x.text.strip())<=1000]
    multilingual=[{'name':x.text.strip(),'language':x.get(X+'lang','')} for x in labels if x.get(X+'lang','') and len(x.text.strip())<=1000]
    parents=[x.get(R+'resource').rsplit('/',1)[1] for x in e.findall(L+'subClassOf') if re.fullmatch(r'https?://purl\.obolibrary\.org/obo/FOODON_\d+',x.get(R+'resource',''))]
    seen.add(ident)
    rows.append({'id':ident,'name':name,'synonyms':synonyms,'labels':multilingual,'parents':sorted(set(parents))})
print(json.dumps({'release':release,'rows':rows},ensure_ascii=False))
`
function normalizeFoodon(raw, archiveHash) {
  assert(typeof raw.release==='string'&&raw.release.includes('foodon'))
  const seen=new Set(); return raw.rows.map(r=>{
    assert(/^FOODON_\d+$/.test(r.id)&&!seen.has(r.id)&&typeof r.name==='string'&&r.name.length>0&&r.name.length<=2000)
    assert(Array.isArray(r.synonyms)&&Array.isArray(r.labels)&&Array.isArray(r.parents)); seen.add(r.id)
    return {_id:`foodon:${archiveHash.slice(0,16)}:${r.id}`,sourceKey:'foodon',sourceName:foodonSource.name,sourceRelease:raw.release,sourceArchiveSha256:archiveHash,sourceLicense:foodonSource.license,sourceLicenseUri:foodonSource.licenseUri,sourceCitation:foodonSource.citation,externalReference:r.id,sourceUri:`http://purl.obolibrary.org/obo/${r.id}`,originalName:r.name,sourceExactSynonyms:r.synonyms,sourceLabels:r.labels,sourceParentReferences:r.parents,reviewStatus:'pending',allergenStatus:'unknown_review_required',kind:'source_ontology_term'}
  })
}
function readFoodon() {
  const path=join(dir,'foodon.owl'), checksum=hash(readFileSync(path));
  const raw=JSON.parse(execFileSync('python3',['-c',foodonPython,path],{encoding:'utf8',maxBuffer:100*1024*1024}));
  const rows=normalizeFoodon(raw,checksum); assert(rows.length>=1000&&rows.length<=100000,'Unexpected FoodOn term count');
  return {source:foodonSource,archiveSha256:checksum,release:raw.release,rows}
}

function prepare() {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const archive = join(dir, 'usda-sr-legacy-2018-04.zip')
  if (!existsSync(archive)) {
    execFileSync('curl', ['--fail','--location','--proto','=https','--retry','2','--connect-timeout','20','--max-time','300','--max-filesize','50000000','--output',`${archive}.part`,source.url], { stdio: 'inherit' })
    renameSync(`${archive}.part`, archive)
  }
  const names = execFileSync('unzip', ['-Z1',archive], { encoding:'utf8', maxBuffer: 2*1024*1024 }).trim().split(/\r?\n/)
  const matches = names.filter(n => /(^|\/)food\.csv$/.test(n))
  if (matches.length !== 1) throw Error('Expected exactly one food.csv in USDA archive; remove invalid archive and retry')
  const rows = normalizeFdc(csv(execFileSync('unzip',['-p',archive,matches[0]],{encoding:'utf8',maxBuffer:40*1024*1024})))
  if (rows.length < 7000 || rows.length > 10000) throw Error('Unexpected SR Legacy row count; review download')
  const foodonPath=join(dir,'foodon.owl')
  if(!existsSync(foodonPath)) {execFileSync('curl',['--fail','--location','--proto','=https','--retry','2','--connect-timeout','20','--max-time','300','--max-filesize','150000000','--output',`${foodonPath}.part`,foodonSource.url],{stdio:'inherit'}); renameSync(`${foodonPath}.part`,foodonPath)}
  const foodon=readFoodon()
  save(preparedPath, { schemaVersion:1, source, archiveSha256:hash(readFileSync(archive)), capturedAt:new Date().toISOString(), rows,foodon })
  console.log(JSON.stringify({ source:source.name, observations:rows.length, foodonTerms:foodon.rows.length,foodonRelease:foodon.release,archiveSha256:hash(readFileSync(archive)), output:preparedPath, databaseWrites:0 },null,2))
}
function validateSeed(seed) {
  assert.equal(seed.schemaVersion,1); assert.equal(seed.allergenSource.url,FDA); assert.equal(seed.datasetVersion,EDITORIAL)
  assert(Array.isArray(seed.ingredients) && seed.ingredients.length && Array.isArray(seed.allergens))
  const bySlug = new Map(), nameOwners = new Map(), allergens = new Set()
  for (const a of seed.allergens) {
    assert(/^[a-z0-9_]+$/.test(a.key) && !allergens.has(a.key) && a.canonicalName && Array.isArray(a.existingKeys)); assert((a.jurisdiction==='US' && a.sourceUri===FDA)||(a.jurisdiction==='EU' && a.sourceUri===EU),'Invalid allergen reference'); allergens.add(a.key)
  }
  for (const r of seed.ingredients) {
    assert(/^[a-z0-9-]+$/.test(r.slug) && r.slug.length <= 250 && !bySlug.has(r.slug))
    assert(typeof r.canonicalName === 'string' && r.canonicalName.length <= 220 && key(r.canonicalName))
    assert(Array.isArray(r.aliases) && r.aliases.every(a => typeof a === 'string' && a.length <= 220 && key(a)))
    assert(Array.isArray(r.allergenHints) && r.allergenHints.every(a => allergens.has(a)))
    assert(Array.isArray(r.possibleComponentSlugs)); assert(['requires_actual_formulation','unknown_review_required'].includes(r.compositionStatus))
    bySlug.set(r.slug,r)
    for (const n of labels(r)) { const k = tokenKey(n); if (nameOwners.has(k) && nameOwners.get(k) !== r.slug) throw Error(`Seed alias conflict: ${n}`); nameOwners.set(k,r.slug) }
  }
  const ordered=[], visiting=new Set(), done=new Set()
  function visit(r) { if (done.has(r.slug)) return; assert(!visiting.has(r.slug),'Parent cycle'); visiting.add(r.slug)
    if (r.parentSlug) { assert(bySlug.has(r.parentSlug),'Missing parent'); visit(bySlug.get(r.parentSlug)) }
    for (const c of r.possibleComponentSlugs) assert(bySlug.has(c) && c !== r.slug,'Missing/self component')
    visiting.delete(r.slug); done.add(r.slug); ordered.push(r)
  }
  seed.ingredients.forEach(visit); return ordered
}
function planIdentities(seed, existing) {
  const ordered=validateSeed(seed), slugs=new Map(), names=new Map(), ids=new Map(), resolved=new Map(), decisions=[]
  function index(r) { ids.set(String(r._id),r); if (!slugs.has(r.slug)) slugs.set(r.slug,new Set()); slugs.get(r.slug).add(String(r._id)); for (const n of labels(r)) { const k=tokenKey(n); if (!k) continue; if (!names.has(k)) names.set(k,new Set()); names.get(k).add(String(r._id)) } }
  existing.forEach(index)
  for (const r of ordered) {
    const matches=new Set([...labels(r).flatMap(n=>[...(names.get(tokenKey(n)) || [])]),...(slugs.get(r.slug)||[])])
    const parent=r.parentSlug ? resolved.get(r.parentSlug) : null
    let decision={slug:r.slug, action:'review', id:null, reason:null, parentId:parent||null}
    if (r.parentSlug && !parent) decision.reason='parent_unresolved'
    else if (matches.size>1) decision.reason='ambiguous_existing_identity'
    else if (matches.size===1) {
      const id=[...matches][0], old=ids.get(id)
      // Slug alone is insufficient, and a retired record must never be revived.
      if (old.status!=='active' || !labels(old).some(n=>labels(r).some(m=>key(n)===key(m)))) decision.reason='existing_slug_or_status_conflict'
      else {
        const aliases=unique(r.aliases.filter(a=>!labels(old).some(n=>key(n)===key(a))))
        decision={...decision,action:aliases.length?'add_aliases':'reuse',id,aliases,reason:null,existingParentId:old.parentId?String(old.parentId):null}
        resolved.set(r.slug,id); index({...old,aliases:[...(old.aliases||[]),...aliases]})
      }
    } else {
      const id=sid('ingredient',r.slug)
      if (ids.has(id)) decision.reason='id_conflict'
      else { decision={...decision,action:'insert',id,reason:null}; resolved.set(r.slug,id); index({_id:id,slug:r.slug,canonicalName:r.canonicalName,aliases:r.aliases,status:'active',parentId:parent||null}) }
    }
    decisions.push(decision)
  }
  return decisions
}
function planAllergens(seed, existing) {
  return seed.allergens.map(a=>{
    const matches=existing.filter(x=>a.existingKeys.includes(x.key) || key(x.canonicalName)===key(a.canonicalName))
    if (matches.length!==0) return {key:a.key,action:matches.length===1&&matches[0].status==='active'?'reuse':'review',id:matches.length===1&&matches[0].status==='active'?String(matches[0]._id):null}
    const id=sid('allergen',a.key); return {key:a.key,action:existing.some(x=>String(x._id)===id)?'review':'insert',id:existing.some(x=>String(x._id)===id)?null:id}
  })
}
function validatePrepared(p) {
  assert.equal(p.schemaVersion,1); assert.equal(p.source.key,source.key); assert(/^[a-f0-9]{64}$/.test(p.archiveSha256)); assert(Array.isArray(p.rows)&&p.rows.length>=7000&&p.rows.length<=10000)
  const ids=new Set(); for (const r of p.rows) { assert(/^\d+$/.test(r.externalReference)&&r._id===`${source.key}:${r.externalReference}`&&!ids.has(r._id)&&r.sourceKey===source.key&&r.sourceUri===`https://fdc.nal.usda.gov/food-details/${r.externalReference}/nutrients`&&typeof r.originalName==='string'&&r.originalName.length>0&&r.originalName.length<=2000&&r.reviewStatus==='pending'&&r.allergenStatus==='unknown_review_required'&&r.kind==='source_food_observation'); ids.add(r._id) }
  // Reconstruct the source observations from the cached original on every import.
  const archive=join(dir,'usda-sr-legacy-2018-04.zip'); assert.equal(hash(readFileSync(archive)),p.archiveSha256,'Archive changed')
  const names=execFileSync('unzip',['-Z1',archive],{encoding:'utf8',maxBuffer:2*1024*1024}).trim().split(/\r?\n/).filter(n=>/(^|\/)food\.csv$/.test(n)); assert.equal(names.length,1)
  assert.equal(hash(normalizeFdc(csv(execFileSync('unzip',['-p',archive,names[0]],{encoding:'utf8',maxBuffer:40*1024*1024})))),hash(p.rows),'Prepared rows changed')
  assert.equal(hash(readFoodon()),hash(p.foodon),'Prepared FoodOn source changed')
}
function selfTest() {
  const seed=read(seedPath); const order=validateSeed(seed); assert.equal(order.length,seed.ingredients.length)
  const sample={_id:'111111111111111111111111',canonicalName:'Eggplant (aubergine)',slug:'legacy-eggplant',aliases:[],status:'active'}
  const p=planIdentities(seed,[sample]); assert.equal(p.find(x=>x.slug==='eggplant').id,sample._id)
  assert.equal(p.find(x=>x.slug==='boneless-skinless-chicken-thighs').parentId,p.find(x=>x.slug==='chicken-thighs').id)
  const conflict=planIdentities(seed,[sample,{...sample,_id:'222222222222222222222222',canonicalName:'Brinjal',slug:'legacy-brinjal'}]); assert.equal(conflict.find(x=>x.slug==='eggplant').action,'review')
  assert.equal(planIdentities(seed,[{...sample,status:'retired'}]).find(x=>x.slug==='eggplant').action,'review')
  const first=planIdentities(seed,[]), stored=first.map(d=>{const r=seed.ingredients.find(x=>x.slug===d.slug); return {_id:d.id,slug:r.slug,canonicalName:r.canonicalName,aliases:r.aliases,parentId:d.parentId,status:'active'}})
  assert(planIdentities(seed,stored).every(d=>d.action==='reuse'))
  assert.deepEqual(csv('a,b\r\n"x,y","z""q"\r\n'),[{a:'x,y',b:'z"q'}])
  assert.equal(normalizeFdc([{fdc_id:'1',description:'Beans, raw',data_type:'sr_legacy_food'}])[0].allergenStatus,'unknown_review_required')
  assert.throws(()=>normalizeFdc([{fdc_id:'1',description:'x',data_type:'other'}]))
  assert.equal(planAllergens(seed,[{_id:sample._id,key:'soy',canonicalName:'Soy',status:'active'}]).find(x=>x.key==='soy').id,sample._id)
  assert.equal(seed.ingredients.find(x=>x.slug==='soy-sauce').allergenHints.length,0)
  assert.equal(seed.ingredients.find(x=>x.slug==='soy-sauce').compositionStatus,'requires_actual_formulation')
  const raw={release:'http://purl.obolibrary.org/obo/foodon/releases/test/foodon.owl',rows:[{id:'FOODON_00000001',name:'Food example',synonyms:[],labels:[],parents:[]}]}; assert.equal(normalizeFoodon(raw,'a'.repeat(64))[0].allergenStatus,'unknown_review_required')
  console.log(`M1 self-test passed: ${order.length} editorial identities; collision, parent, idempotency, CSV and unknown-allergen checks.`)
}
async function database(mode, adminId) {
  const seed=read(seedPath), prepared=read(preparedPath); validateSeed(seed); validatePrepared(prepared)
  const {default:dotenv}=await import('dotenv'); dotenv.config({quiet:true})
  const {readSecretFromBoundary}=await import('../src/integrations/secrets/secretsBoundary.service.js')
  const {default:mongoose}=await import('mongoose'); mongoose.set('autoIndex',false); mongoose.set('autoCreate',false)
  const {CanonicalIngredient,EvidenceSource}=await import('../src/modules/catalog/catalog.models.js')
  const {Allergen,IngredientRelation}=await import('../src/modules/foodIntelligence/foodIntelligence.models.js')
  const expected={ingredients:CanonicalIngredient.collection.name,allergens:Allergen.collection.name,evidence:EvidenceSource.collection.name,relations:IngredientRelation.collection.name}
  assert.deepEqual(expected,{ingredients:'ingredients',allergens:'allergens',evidence:'evidenceSources',relations:'ingredientRelations'},'Model collection contract changed')
  const uri=readSecretFromBoundary('MONGODB_URI',{required:true}), client=new mongoose.mongo.MongoClient(uri,{serverSelectionTimeoutMS:15000})
  const oid=x=>new mongoose.Types.ObjectId(x)
  try {
    await client.connect(); const db=client.db(), c=n=>db.collection(n), stage=c('ingredientImportCandidates')
    const listed=(await db.listCollections({}, {nameOnly:true}).toArray()).map(x=>x.name)
    for (const n of [...Object.values(expected),'ingredientImportCandidates']) if(listed.some(x=>x!==n&&x.toLowerCase()===n.toLowerCase())) throw Error(`Collection case conflict: ${n}`)
    if (listed.includes('canonicalingredients')) throw Error('Unexpected legacy canonicalingredients collection: reconcile before import')
    if (adminId) { assert(isId(adminId)); const admin=await c('users').findOne({_id:oid(adminId),accountStatus:'active',superAdminEnabled:true},{projection:{_id:1}}); assert(admin,'Actor is not an active Super Admin') }
    const projection={canonicalName:1,slug:1,aliases:1,parentId:1,status:1,attributes:1}
    const existing=await c(expected.ingredients).find({}, {projection}).toArray(), existingAllergens=await c(expected.allergens).find({}, {projection:{key:1,canonicalName:1,status:1}}).toArray()
    const decisions=planIdentities(seed,existing), allergenDecisions=planAllergens(seed,existingAllergens)
    const stats=xs=>Object.fromEntries(unique(xs.map(x=>x.action)).map(a=>[a,xs.filter(x=>x.action===a).length]))
    const fingerprint=hash({db:db.databaseName,uriHash:hash(uri),importerVersion:EDITORIAL,seed:hash(seed),prepared:hash(prepared),adminId:adminId||null,decisions,allergenDecisions})
    const report={database:db.databaseName,mode,masterBefore:existing.length,allergensBefore:existingAllergens.length,editorialRows:seed.ingredients.length,identityPlan:stats(decisions),allergenPlan:stats(allergenDecisions),sourceObservations:prepared.rows.length,foodonTerms:prepared.foodon.rows.length,foodonRelease:prepared.foodon.release,sourceAlreadyStaged:await stage.countDocuments({sourceKey:source.key}),directAllergenHints:seed.ingredients.filter(x=>x.allergenHints.length).length,allergenProposalCount:seed.ingredients.reduce((n,x)=>n+x.allergenHints.length,0),compoundExampleCount:seed.ingredients.filter(x=>x.possibleComponentSlugs.length).length,parentProposalCount:seed.ingredients.filter(x=>x.parentSlug).length,draftRelationActor:adminId?'confirmed_super_admin':'not_selected; hints staged only',databaseWrites:0,planHash:fingerprint}
    if(mode==='--dry-run') { save(planPath,{fingerprint,report,decisions,allergenDecisions}); console.log(JSON.stringify(report,null,2)); console.log(`Dry-run plan: ${planPath}`); return }
    assert.equal(read(planPath).fingerprint,fingerprint,'Dry-run no longer matches target database/data. Run --dry-run again.')
    const now=new Date(), seedBySlug=new Map(seed.ingredients.map(r=>[r.slug,r])), resolved=new Map(decisions.filter(d=>d.id).map(d=>[d.slug,d.id])), allergenIds=new Map(allergenDecisions.filter(d=>d.id).map(d=>[d.key,d.id]))
    // Backup only master rows affected by additive alias changes. No account or secret data.
    const backup=join(dir,`before-${Date.now()}-${fingerprint.slice(0,10)}.json`)
    save(backup,{database:db.databaseName,planHash:fingerprint,existingBefore:existing.filter(x=>decisions.some(d=>d.action==='add_aliases'&&d.id===String(x._id))),newIngredientIds:decisions.filter(d=>d.action==='insert').map(d=>d.id),newAllergenIds:allergenDecisions.filter(d=>d.action==='insert').map(d=>d.id)})
    const session=client.startSession(); let count={inserted:0,aliasesAdded:0,allergensInserted:0,draftsInserted:0,evidenceInserted:0}
    try { await session.withTransaction(async()=>{
      count={inserted:0,aliasesAdded:0,allergensInserted:0,draftsInserted:0,evidenceInserted:0}
      // Re-check inside transaction before touching master collections.
      const live=await c(expected.ingredients).find({}, {projection,session}).toArray(), liveAll=await c(expected.allergens).find({}, {projection:{key:1,canonicalName:1,status:1},session}).toArray()
      assert.equal(hash(planIdentities(seed,live)),hash(decisions),'Master changed'); assert.equal(hash(planAllergens(seed,liveAll)),hash(allergenDecisions),'Allergen master changed')
      for(const d of allergenDecisions.filter(d=>d.action==='insert')) {
        const a=seed.allergens.find(x=>x.key===d.key), doc=new Allergen({_id:oid(d.id),key:a.key,canonicalName:a.canonicalName,status:'active',jurisdictionMappings:[]}); await doc.validate()
        await c(expected.allergens).insertOne({...doc.toObject(),createdAt:now,updatedAt:now},{session}); count.allergensInserted++
      }
      const inserts=[], updates=[]
      for(const d of decisions) {
        const r=seedBySlug.get(d.slug)
        if(d.action==='insert') {
          const doc=new CanonicalIngredient({_id:oid(d.id),canonicalName:r.canonicalName,slug:r.slug,aliases:r.aliases,parentId:d.parentId?oid(d.parentId):null,status:'active',attributes:{ingredientIntelligence:{schemaVersion:1,source:EDITORIAL,identityReviewStatus:'operator_declared',category:r.category,atlasLookupName:r.parentSlug?seedBySlug.get(r.parentSlug).canonicalName:r.canonicalName,compositionStatus:r.compositionStatus}},createdByUserId:adminId?oid(adminId):null,updatedByUserId:adminId?oid(adminId):null}); await doc.validate(); inserts.push({...doc.toObject(),createdAt:now,updatedAt:now})
        } else if(d.action==='add_aliases') updates.push({updateOne:{filter:{_id:oid(d.id),status:'active'},update:{$addToSet:{aliases:{$each:d.aliases}},$set:{updatedAt:now,...(adminId?{updatedByUserId:oid(adminId)}:{})}}}})
      }
      if(inserts.length) { const x=await c(expected.ingredients).insertMany(inserts,{session}); count.inserted=x.insertedCount }
      if(updates.length) {const x=await c(expected.ingredients).bulkWrite(updates,{session}); assert.equal(x.matchedCount,updates.length); count.aliasesAdded=updates.reduce((n,x)=>n+x.updateOne.update.$addToSet.aliases.$each.length,0)}
      // Draft relations only, and only when the operator explicitly supplies an active Super Admin actor.
      if(adminId) for(const r of seed.ingredients) for(const a of r.allergenHints) {
        const ingredientId=resolved.get(r.slug), allergenId=allergenIds.get(a); if(!ingredientId||!allergenId) continue
        const pair={canonicalIngredientId:oid(ingredientId),allergenId:oid(allergenId),relationType:'contains'}
        if(await c(expected.relations).findOne(pair,{session,projection:{_id:1}})) continue
        const ref=allergenReference(seed,a); const evId=oid(sid('allergen-evidence',`${ingredientId}:${a}:${ref.jurisdiction}`))
        const ev=new EvidenceSource({_id:evId,entityType:'ingredient',entityId:oid(ingredientId),sourceType:'regulator',sourceName:ref.name,sourceUri:ref.uri,externalReference:a,evidenceState:'verified_source',capturedAt:now,createdByUserId:oid(adminId),metadata:{jurisdiction:ref.jurisdiction,scope:'reference only; ingredient relationship requires review'}}); await ev.validate()
        const result=await c(expected.evidence).updateOne({_id:evId},{$setOnInsert:{...ev.toObject(),createdAt:now,updatedAt:now}},{upsert:true,session}); count.evidenceInserted+=result.upsertedCount
        const relation=new IngredientRelation({...pair,_id:oid(sid('relation',`${ingredientId}:${allergenId}:contains`)),status:'draft',mappingVersion:1,evidenceState:'unknown_review_required',evidenceSourceId:evId,changeReason:'M1 regulatory-reference direct food candidate; requires review and jurisdiction-specific activation',createdByUserId:oid(adminId)}); await relation.validate(); await c(expected.relations).insertOne({...relation.toObject(),createdAt:now,updatedAt:now},{session}); count.draftsInserted++
      }
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}}) } finally {await session.endSession()}
    // Staging is resumable, never updates an existing review decision. Separate from the master transaction.
    const editorial=seed.ingredients.map(r=>{const d=decisions.find(x=>x.slug===r.slug);return {_id:`${EDITORIAL}:${r.slug}`,sourceKey:EDITORIAL,sourceName:'EPANTRY editorial starter',kind:'editorial_identity_proposal',reviewStatus:'pending',allergenStatus:'unknown_review_required',originalName:r.canonicalName,proposedIdentity:r,canonicalIngredientId:d.id?oid(d.id):null,proposedParentId:d.parentId?oid(d.parentId):null,allergenProposals:r.allergenHints.map(a=>({allergenKey:a,allergenId:allergenIds.get(a)?oid(allergenIds.get(a)):null,relationType:'contains',evidenceUri:allergenReference(seed,a).uri,jurisdiction:allergenReference(seed,a).jurisdiction,status:'draft'})),identityDecision:d.action,identityConflict:d.reason,possibleComponentsAreExamplesOnly:true,compositionVerification:'requires_actual_formulation',sourceDatasetVersion:EDITORIAL}})
    const regulatory=seed.allergens.map(a=>({_id:`${EDITORIAL}:allergen:${a.key}`,sourceKey:'epantry-regulatory-allergen-v2',sourceName:allergenReference(seed,a.key).name,sourceUri:a.sourceUri,jurisdiction:a.jurisdiction,kind:'regulatory_allergen_reference',originalName:a.canonicalName,allergenKey:a.key,allergenId:allergenIds.get(a.key)?oid(allergenIds.get(a.key)):null,reviewStatus:'pending',allergenStatus:'unknown_review_required',note:a.key==='sulphites'?'EU declaration threshold is concentration-dependent; no automatic contains or absence decision.':'Reference category only; no automatic product declaration.'}));
    let staged=0
    for(const group of chunk([...editorial,...regulatory,...prepared.rows,...prepared.foodon.rows],400)) {const result=await stage.bulkWrite(group.map(r=>({updateOne:{filter:{_id:r._id},update:{$setOnInsert:{...r,createdAt:now,sourceArchiveSha256:r.sourceKey===source.key?prepared.archiveSha256:(r.sourceArchiveSha256||null)}},upsert:true}})),{ordered:true});staged+=result.upsertedCount}
    const final={...report,mode:'applied',databaseWrites:'explicit apply; additive only',...count,newStagingRecords:staged,masterAfter:await c(expected.ingredients).countDocuments({}),allergensAfter:await c(expected.allergens).countDocuments({}),sourceRecordsAfter:await stage.countDocuments({sourceKey:source.key}),foodonRecordsAfter:await stage.countDocuments({sourceKey:'foodon',sourceArchiveSha256:prepared.foodon.archiveSha256}),editorialRecordsAfter:await stage.countDocuments({sourceKey:EDITORIAL}),regulatoryReferenceRecordsAfter:await stage.countDocuments({sourceKey:'epantry-regulatory-allergen-v2'}),activatedAllergenRelations:0,backup}
    save(join(dir,'last-import-report.json'),final); console.log(JSON.stringify(final,null,2))
  } finally {await client.close()}
}

try {
  const args=process.argv.slice(2), mode=args[0], actor=args.find(x=>x.startsWith('--admin-id='))?.slice(11)
  assert(args.slice(1).every(x=>x.startsWith('--admin-id='))&&args.length<=2,'Unexpected arguments')
  if(mode==='--self-test') selfTest()
  else if(mode==='--prepare') prepare()
  else if(['--dry-run','--apply'].includes(mode)) {mkdirSync(dir,{recursive:true,mode:0o700}); await database(mode,actor)}
  else throw Error('Use --self-test | --prepare | --dry-run [--admin-id=ID] | --apply [--admin-id=ID]')
} catch(error) {
  // Never log connection strings, raw DB errors, or account details.
  if(String(error.name).startsWith('Mongo')) console.error('M1 database operation failed:',error.name, error.code??'n/a','If apply was interrupted, rerun dry-run before retrying. Previously staged records are retained.')
  else console.error('M1 failed:',String(error.message||error).replace(/mongodb(?:\+srv)?:\/\/\S+/gi,'[redacted]'))
  process.exitCode=1
}
