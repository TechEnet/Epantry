/** EPANTRY M2: reusable, read-only identity and allergen preview engine.
 * M3 must supply authenticated, server-side listing declarations. Never trust a
 * client-provided catalogue, evidence, relationship or review status.
 * This service does not approve a listing, write records or certify free-from claims.
 */
import { readSecretFromBoundary } from '../../integrations/secrets/secretsBoundary.service.js'

const arr = x => Array.isArray(x) ? x : []
const id = x => x == null ? '' : String(x)
const validId = x => /^[a-f0-9]{24}$/i.test(id(x))
const asName = x => typeof x === 'string' ? x : ''
export const ingredientIntelligenceKey = x => asName(x).normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()
const key = ingredientIntelligenceKey
const tokenKey = x => key(x).split(' ').filter(Boolean).sort().join(' ')
const labels = x => [x.canonicalName, ...arr(x.aliases)]
const unique = x => [...new Set(x)]
const priority = { contains: 3, may_contain: 2, cross_contact: 1 }
const MAX_DEPTH = 10, MAX_NODES = 500, MAX_ROOTS = 100, MAX_CHOICES = 12
const status = 'unknown_review_required'
const editorialKind = 'editorial_identity_proposal'
const safeName = x => typeof x === 'string' && x.length <= 500 && Boolean(key(x))
const plainObject = x => x && typeof x === 'object' && !Array.isArray(x)
function addIndex(index, k, row) {
  if (!k) return
  if (!index.has(k)) index.set(k, new Map())
  index.get(k).set(id(row._id), row)
}
function rowsFor(index, k) { return [...(index.get(k)?.values() || [])] }
function toPublic(row) { return { canonicalIngredientId: id(row._id), canonicalName: row.canonicalName, slug: row.slug, parentId: id(row.parentId) || null } }
function effective(row, now) {
  const from = row.effectiveFrom == null ? null : new Date(row.effectiveFrom).getTime()
  const to = row.effectiveTo == null ? null : new Date(row.effectiveTo).getTime()
  return (from === null || Number.isFinite(from) && from <= now) && (to === null || Number.isFinite(to) && now < to)
}
function exactSourceNames(row) {
  return [row.originalName, ...arr(row.sourceExactSynonyms).map(x=>x?.name), ...arr(row.sourceLabels).map(x=>x?.name), ...(row.kind==='source_food_label'&&row.barcode?[row.barcode]:[])]
}
function sourceChoice(row) {
  const base={ sourceKey: row.sourceKey, sourceRecordId: id(row._id), externalReference: row.externalReference, originalName: row.originalName, sourceUri: row.sourceUri, reviewStatus: 'requires_review' }
  if(row.kind!=='source_food_label')return base
  // An external product is a reference, not a canonical identity or formulation of the Host's product.
  const texts=row.sourceIngredientsText||{}, entries=Object.entries(texts).filter(([,v])=>typeof v==='string'&&v.trim())
  const chosen=entries.find(([k])=>k==='en')||entries.find(([k])=>k==='hi')||entries.find(([k])=>k==='und')||entries[0]
  const excerpt=(v,n=1800)=>typeof v==='string'?v.slice(0,n):''
  return {...base,referenceType:'packaged_food_label',sourceName:row.sourceName,sourceLicense:row.sourceLicense,brand:excerpt(row.brand,180),barcode:row.barcode,marketTags:arr(row.marketTags).slice(0,20),ingredientsLanguage:chosen?.[0]||'',ingredientsExcerpt:excerpt(chosen?.[1]),ingredientsExcerptTruncated:Boolean(chosen?.[1]?.length>1800),reportedAllergens:arr(row.sourceAllergenTags).filter(v=>typeof v==='string').slice(0,30),reportedAllergenText:excerpt(row.sourceAllergensText,500),reportedTraces:arr(row.sourceTraceTags).filter(v=>typeof v==='string').slice(0,30),reportedTracesText:excerpt(row.sourceTracesText,500),labelVerification:'source_reported_not_verified'}
}
export function createIngredientIntelligence({ ingredients = [], allergens = [], relations = [], evidenceSources = [], editorial = [], sourceRecords = [], now = new Date() } = {}) {
  const at = new Date(now).getTime()
  if (!Number.isFinite(at)) throw new TypeError('Invalid evaluation date')
  const byId = new Map(), bySlug = new Map(), exact = new Map(), tokens = new Map(), byAllergen = new Map(), byEvidence = new Map(), byRelation = new Map(), byEditorial = new Map(), editorialBySlug = new Map(), bySourceName = new Map()
  for (const row of ingredients) {
    if (row.status !== 'active' || !validId(row._id) || !safeName(row.canonicalName)) continue
    byId.set(id(row._id),row); addIndex(bySlug, row.slug, row)
    for (const name of labels(row)) { addIndex(exact,key(name),row); addIndex(tokens,tokenKey(name),row) }
  }
  for (const row of allergens) if (row.status === 'active' && validId(row._id)) byAllergen.set(id(row._id), row)
  for (const row of evidenceSources) byEvidence.set(id(row._id),row)
  for (const row of relations) {
    if (!byRelation.has(id(row.canonicalIngredientId))) byRelation.set(id(row.canonicalIngredientId),[])
    byRelation.get(id(row.canonicalIngredientId)).push(row)
  }
  for (const row of editorial) {
    const k = id(row.canonicalIngredientId), master = byId.get(k)
    // Only the M1 resolved identity, never a name-only or conflicted proposal.
    if (row.kind !== editorialKind || !master || row.identityConflict || !['insert','reuse','add_aliases'].includes(row.identityDecision) || ['rejected','retired','superseded'].includes(row.reviewStatus)) continue
    if (!byEditorial.has(k)) byEditorial.set(k,[])
    byEditorial.get(k).push(row)
    addIndex(editorialBySlug,row.proposedIdentity?.slug,master)
  }
  for (const row of sourceRecords) if (['source_food_observation','source_ontology_term','source_food_label'].includes(row.kind) && !['rejected','retired','superseded'].includes(row.reviewStatus)) {
    for (const name of exactSourceNames(row)) addIndex(bySourceName,key(name),row)
  }
  function lineage(row) {
    const chain = [], seen = new Set(); let current = row
    while (current) {
      const k = id(current._id)
      if (seen.has(k) || chain.length >= MAX_DEPTH) return { chain, valid:false, reason:'parent_cycle_or_depth_limit', atlasIngredient:null }
      seen.add(k); chain.push(toPublic(current))
      if (!current.parentId) return { chain, valid:true, atlasIngredient:toPublic(current) }
      current = byId.get(id(current.parentId))
      if (!current) return { chain, valid:false, reason:'parent_missing_or_inactive', atlasIngredient:null }
    }
    return {chain,valid:false,atlasIngredient:null}
  }
  function match(input) {
    const originalName = asName(typeof input === 'string' ? input : input?.name)
    const savedId = typeof input === 'string' ? '' : id(input?.canonicalIngredientId)
    const result = { originalName, matchStatus:'unknown', canonicalIngredient:null, atlasIngredient:null, hierarchy:[], candidates:[], sourceCandidates:[] }
    if (!safeName(originalName)) return {...result, matchStatus:'invalid'}
    const k = key(originalName), exactRows = rowsFor(exact,k)
    // Token order / punctuation variants may suggest an identity but cannot bind it.
    // Parenthetical, substring and fuzzy guesses never bind a food-safety identity.
    const matches = exactRows.length ? exactRows : rowsFor(tokens,tokenKey(originalName))
    result.candidates = matches.slice(0,MAX_CHOICES).map(toPublic)
    if (savedId && (!validId(savedId) || !matches.some(row=>id(row._id)===savedId))) return {...result,matchStatus:'id_name_conflict'}
    const selected = savedId ? matches.find(row=>id(row._id)===savedId) : exactRows.length===1 ? exactRows[0] : null
    if (selected) {
      const family = lineage(selected)
      return {...result,matchStatus:savedId?'selected':key(selected.canonicalName)===k?'exact_name':'exact_alias',canonicalIngredient:toPublic(selected),atlasIngredient:family.atlasIngredient,hierarchy:family.chain,hierarchyIssue:family.valid?null:family.reason}
    }
    if (matches.length) return {...result, matchStatus:matches.length>1?'ambiguous':'confirmation_required'}
    result.sourceCandidates=rowsFor(bySourceName,k).slice(0,MAX_CHOICES).map(sourceChoice)
    return result
  }
  const allergenInfo = a => ({allergenId:id(a._id), key:a.key, canonicalName:a.canonicalName})
  function preview(items) {
    if (!Array.isArray(items) || !items.length || items.length>MAX_ROOTS) throw new TypeError(`Expected 1-${MAX_ROOTS} ingredients`)
    const findings = [], suggestions = [], issues = [], declarations = []; let count=0, truncated=false
    const issue = (code,path,extra={}) => issues.push({code,path:[...path],...extra})
    function visit(raw, path, ancestors, depth) {
      if (++count>MAX_NODES || depth>MAX_DEPTH) {truncated=true; issue('composition_limit',path);return null}
      const input = typeof raw === 'string' ? {name:raw} : raw
      if (!plainObject(input)) {issue('invalid_ingredient',path);return null}
      const resolved=match(input), node={...resolved,path:[...path],compositionStatus:status,possibleComponents:[],components:[]}
      const ingredientId=resolved.canonicalIngredient?.canonicalIngredientId
      const master=byId.get(ingredientId)
      if (!master) issue('identity_requires_review',path,{matchStatus:resolved.matchStatus})
      if (resolved.hierarchyIssue) issue(resolved.hierarchyIssue,path)
      // Explicit host declarations are separate from governed contains/may-contain.
      if (input.declaredAllergens != null && (!Array.isArray(input.declaredAllergens) || input.declaredAllergens.length>100)) issue('invalid_allergen_declarations',path)
      else for (const entry of arr(input.declaredAllergens)) {
        const a=byAllergen.get(id(entry?.allergenId)), type=entry?.outcome
        if (!a || !['contains','may_contain','unknown'].includes(type)) {issue('invalid_allergen_declaration',path);continue}
        declarations.push({...allergenInfo(a),outcome:type,evidenceState:'operator_declared',path:[...path],ingredientId:ingredientId||null})
      }
      if (ingredientId && ancestors.has(ingredientId)) {issue('composition_cycle',path);return node}
      const next = new Set(ancestors); if (ingredientId) next.add(ingredientId)
      if (master) {
        for (const r of byRelation.get(ingredientId)||[]) {
          if (r.status !== 'active' || !effective(r,at)) continue
          const a=byAllergen.get(id(r.allergenId)), evidence=byEvidence.get(id(r.evidenceSourceId))
          // No draft, dangling, wrong-entity, non-verified or self-approved evidence.
          const governed = a && Object.hasOwn(priority,r.relationType) && r.evidenceState==='verified_source' && evidence?.evidenceState==='verified_source' && evidence.entityType==='ingredient' && id(evidence.entityId)===ingredientId && validId(r.createdByUserId) && validId(r.approvedByUserId) && id(r.createdByUserId)!==id(r.approvedByUserId) && r.approvedAt && Number.isFinite(new Date(r.approvedAt).getTime()) && new Date(r.approvedAt).getTime()<=at
          if (!governed) {issue('allergen_relation_requires_review',path,{relationId:id(r._id)});continue}
          findings.push({...allergenInfo(a),outcome:r.relationType,evidenceState:'verified_source',ingredientId,path:[...path],relationId:id(r._id),mappingVersion:r.mappingVersion,evidenceSourceId:id(evidence._id),sourceUri:evidence.sourceUri||null})
        }
        const proposals=byEditorial.get(ingredientId)||[]
        const exampleSlugs=unique(proposals.flatMap(p=>arr(p.proposedIdentity?.possibleComponentSlugs)))
        node.exampleSources=[...new Map(proposals.filter(p=>arr(p.proposedIdentity?.possibleComponentSlugs).length&&typeof p.referenceSource?.uri==='string'&&/^https:\/\//i.test(p.referenceSource.uri)).map(p=>[p.referenceSource.uri,{uri:p.referenceSource.uri,name:asName(p.referenceSource.name).slice(0,160)}])).values()]
        for (const slug of exampleSlugs) {
          const possible=rowsFor(bySlug,slug)
          // Resolve through the M1 proposal identity if an existing ID was reused with another slug.
          const linked=rowsFor(editorialBySlug,slug)
          const candidates=unique([...possible,...linked].map(r=>id(r._id)))
          const possibleId=candidates.length===1?candidates[0]:null
          const exampleHints=possibleId?unique((byEditorial.get(possibleId)||[]).flatMap(p=>arr(p.allergenProposals)).filter(h=>h.status==='draft'&&h.relationType==='contains').map(h=>id(h.allergenId))).map(k=>byAllergen.get(k)).filter(Boolean).map(allergenInfo):[]
          node.possibleComponents.push({slug,canonicalIngredient:possibleId?toPublic(byId.get(possibleId)):null,status:'example_only_requires_actual_formulation',possibleAllergens:exampleHints})
        }
        for (const p of proposals) for (const hint of arr(p.allergenProposals)) {
          const a=byAllergen.get(id(hint.allergenId)); if (!a || hint.status!=='draft' || hint.relationType!=='contains') continue
          suggestions.push({...allergenInfo(a),suggestedOutcome:'contains',evidenceState:status,path:[...path],ingredientId,proposalId:id(p._id),sourceUri:hint.evidenceUri||null,jurisdiction:hint.jurisdiction||null,reason:'unreviewed_m1_proposal'})
        }
        // An ingredient family is an Atlas navigation aid, NOT proof of food equivalence.
        // Parent hints can inform review but are never inherited as verified contains.
        for (const parent of resolved.hierarchy.slice(1)) {
          for (const p of byEditorial.get(parent.canonicalIngredientId)||[]) for (const hint of arr(p.allergenProposals)) {
            const a=byAllergen.get(id(hint.allergenId)); if (!a || hint.status!=='draft' || hint.relationType!=='contains') continue
            suggestions.push({...allergenInfo(a),suggestedOutcome:'contains',evidenceState:status,path:[...path],ingredientId,parentIngredientId:parent.canonicalIngredientId,proposalId:id(p._id),sourceUri:hint.evidenceUri||null,jurisdiction:hint.jurisdiction||null,reason:'parent_hint_requires_variant_review'})
          }
        }
        // Example compositions are only prompts, never silently traversed as real food.
        if (exampleSlugs.length || master.attributes?.ingredientIntelligence?.compositionStatus==='requires_actual_formulation') node.compositionStatus='requires_actual_formulation'
      }
      // Actual nested declarations supplied by the listing owner, not by M1 examples.
      if (input.components != null) {
        if (!Array.isArray(input.components) || !input.components.length || input.components.length>MAX_ROOTS || input.compositionConfirmed!==true) issue('composition_not_confirmed',path)
        else {
          node.compositionStatus='operator_declared';
          for (let i=0;i<input.components.length;i++) {
            if (count>=MAX_NODES) {truncated=true;issue('composition_limit',path);break}
            const child=visit(input.components[i],[...path,i],next,depth+1);if(child)node.components.push(child)
          }
        }
      }
      if (node.compositionStatus==='requires_actual_formulation') issue('actual_formulation_required',path)
      // Even a positive mapping does not establish that every other allergen is absent.
      issue('allergen_completeness_not_established',path)
      return node
    }
    const ingredients=items.map((row,i)=>visit(row,[i],new Set(),0)).filter(Boolean)
    const grouped=new Map()
    for (const f of findings) {
      if(!grouped.has(f.allergenId))grouped.set(f.allergenId,{allergenId:f.allergenId,key:f.key,canonicalName:f.canonicalName,outcome:f.outcome,evidenceState:f.evidenceState,paths:[],sources:[]})
      const entry=grouped.get(f.allergenId); if(priority[f.outcome]>priority[entry.outcome])entry.outcome=f.outcome
      entry.paths.push(f.path);entry.sources.push(f)
    }
    return {schemaVersion:1,verifiedAllergenScope:'ingredient_level_evidence_only_not_listing_verification',ingredients,verifiedAllergens:[...grouped.values()],declaredAllergens:declarations,allergenSuggestions:suggestions,issues,truncated,evidenceState:status,evidenceComplete:false,requiresVerification:true,freeFromVerificationAllowed:false,publicationAllowed:false}
  }
  return { match, preview }
}

// External labels are optional, read-only references, never verified evidence.
// One explicitly requested Host ingredient per call. Bounded per-process cache and rate limits.
const onlineCache = new Map(), onlinePending = new Map()
const onlineLimits = { usda: { window:3600000, max:100, times:[], blockedUntil:0 }, off: {window:60000,max:8,times:[],blockedUntil:0} }
const onlineText = (v,n=4000) => typeof v==='string'?v.trim().slice(0,n):''
const onlineTags = v => arr(v).filter(x=>typeof x==='string').slice(0,30).map(x=>x.slice(0,160))
function isGTIN(v) {
  if(!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(v))return false
  let sum=0;for(let i=v.length-2,j=0;i>=0;i--,j++)sum+=Number(v[i])*(j%2===0?3:1)
  return (10-sum%10)%10===Number(v.at(-1))
}
function sourceLabel(provider,externalReference,originalName,barcode,extra={}) {
  const usda=provider==='usda', sourceKey=usda?'usda-branded':'openfoodfacts'
  return {_id:`${sourceKey}:${externalReference}`,kind:'source_food_label',sourceKey,sourceName:usda?'USDA FoodData Central':'Open Food Facts',sourceLicense:usda?'CC0-1.0':'ODbL-1.0 / DbCL',externalReference,originalName,barcode,reviewStatus:'pending',labelVerification:'source_reported_not_verified',sourceUri:usda?`https://fdc.nal.usda.gov/food-details/${externalReference}/nutrients`:`https://world.openfoodfacts.org/product/${externalReference}`,...extra}
}
export function normalizeOnlineFoodLabels(provider,query,body) {
  if(provider==='usda')return arr(body?.foods).slice(0,25).flatMap(row=>{
    const name=onlineText(row?.description,500), barcode=onlineText(row?.gtinUpc,32), ref=String(row?.fdcId??'')
    if(row?.dataType!=='Branded'||!/^\d{1,20}$/.test(ref)||!name||!(key(name)===key(query)||(isGTIN(query)&&barcode===query)))return []
    return [sourceLabel(provider,ref,name,barcode,{brand:onlineText(row.brandName||row.brandOwner,180),marketTags:row.marketCountry?[onlineText(row.marketCountry,100)]:[],sourceIngredientsText:{en:onlineText(row.ingredients)},sourceAllergenTags:[],sourceTraceTags:[]})]
  }).slice(0,5)
  const row=body?.product, barcode=onlineText(row?.code,32), name=onlineText(row?.product_name||row?.product_name_en||row?.product_name_hi,500)
  if(provider!=='off'||!isGTIN(query)||barcode!==query||!name)return []
  return [sourceLabel(provider,barcode,name,barcode,{brand:onlineText(row.brands,180),marketTags:onlineTags(row.countries_tags),sourceIngredientsText:{en:onlineText(row.ingredients_text_en),hi:onlineText(row.ingredients_text_hi),und:onlineText(row.ingredients_text)},sourceAllergenTags:onlineTags(row.allergens_tags),sourceTraceTags:onlineTags(row.traces_tags),sourceAllergensText:onlineText(row.allergens,500),sourceTracesText:onlineText(row.traces,500)})]
}
async function readBoundedJSON(response) {
  const max=2*1024*1024
  if(Number(response.headers.get('content-length')||0)>max)throw new Error('Reference response too large')
  if(!response.body)throw new Error('Reference body missing')
  const reader=response.body.getReader(),chunks=[];let size=0
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw new Error('Reference response too large')}chunks.push(Buffer.from(value))}}finally{reader.releaseLock()}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
async function cachedOnline(provider,query,request) {
  const cacheKey=`${provider}:${key(query)}`, now=Date.now(), old=onlineCache.get(cacheKey)
  if(old&&old.until>now)return old.rows
  if(onlinePending.has(cacheKey))return onlinePending.get(cacheKey)
  const limit=onlineLimits[provider];limit.times=limit.times.filter(t=>now-t<limit.window)
  if(onlinePending.size>=3||limit.times.length>=limit.max||now<limit.blockedUntil)return []
  limit.times.push(now)
  const work=(async()=>{
    let rows=[],failed=false
    try{
      const response=await request(AbortSignal.timeout(2500))
      if(response.status===429||response.status===503)limit.blockedUntil=Date.now()+(provider==='usda'?3600000:60000)
      if(!response.ok){await response.body?.cancel();throw new Error('Reference provider unavailable')}
      rows=normalizeOnlineFoodLabels(provider,query,await readBoundedJSON(response))
    }catch{failed=true}
    onlineCache.delete(cacheKey);onlineCache.set(cacheKey,{rows,until:Date.now()+(failed?30000:rows.length?6*3600000:5*60000)})
    while(onlineCache.size>256)onlineCache.delete(onlineCache.keys().next().value)
    return rows
  })()
  onlinePending.set(cacheKey,work)
  try{return await work}finally{onlinePending.delete(cacheKey)}
}
async function onlineFoodReferences(name) {
  const query=asName(name).trim()
  // Only a food name or an exact GTIN; do not send recipe text, user IDs or label declarations.
  if(query.length<3||query.length>120||/[\x00-\x1f\x7f@<>]/.test(query))return []
  const tasks=[]
  if(process.env.EPANTRY_ENABLE_USDA_ONLINE==='1'){
    let apiKey='';try{apiKey=readSecretFromBoundary('USDA_FDC_API_KEY')}catch{/* optional source */}
    if(apiKey){
      const url=new URL('https://api.nal.usda.gov/fdc/v1/foods/search');url.searchParams.set('api_key',apiKey)
      tasks.push(cachedOnline('usda',query,signal=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify({query,dataType:['Branded'],pageSize:15}),signal,redirect:'error'})))
    }
  }
  if(process.env.EPANTRY_ENABLE_OFF_ONLINE==='1'&&isGTIN(query)){
    const ua=onlineText(process.env.EPANTRY_OFF_USER_AGENT,200)
    if(ua&&!/[\r\n]/.test(ua)){
      const url=new URL(`https://world.openfoodfacts.org/api/v3/product/${query}`)
      url.searchParams.set('fields','code,product_name,product_name_en,product_name_hi,brands,countries_tags,ingredients_text,ingredients_text_en,ingredients_text_hi,allergens,allergens_tags,traces,traces_tags')
      tasks.push(cachedOnline('off',query,signal=>fetch(url,{headers:{'User-Agent':ua,'Accept':'application/json'},signal,redirect:'error'})))
    }
  }
  return (await Promise.all(tasks)).flat()
}

/** Native Mongo adapter; caller supplies connected backend db. No writes or indexes.
 * External source fallback is bounded and exact (not canonical assignment).
 * Call with actual original names; M3 should debounce / rate-limit UI requests.
 */
export async function loadIngredientIntelligence(db, names = [], { onlineReferenceName = null } = {}) {
  if (!db || typeof db.collection!=='function') throw new TypeError('Connected MongoDB database required')
  const c=n=>db.collection(n)
  const [ingredients,allergens,relations,editorial]=await Promise.all([
    c('ingredients').find({status:'active'},{projection:{canonicalName:1,slug:1,aliases:1,parentId:1,status:1,attributes:1}}).toArray(),
    c('allergens').find({status:'active'},{projection:{key:1,canonicalName:1,status:1}}).toArray(),
    c('ingredientRelations').find({status:'active'}).toArray(),
    c('ingredientImportCandidates').find({kind:editorialKind}).toArray(),
  ])
  const evidenceIds=relations.map(r=>r.evidenceSourceId).filter(x=>validId(x))
  const evidenceSources=evidenceIds.length?await c('evidenceSources').find({_id:{$in:evidenceIds}}).toArray():[]
  const data={ingredients,allergens,relations,evidenceSources,editorial}
  const base=createIngredientIntelligence(data)
  const allUnresolved=unique(arr(names).filter(safeName).filter(n=>base.match(n).matchStatus==='unknown'))
  const requested=typeof onlineReferenceName==='string'?allUnresolved.find(n=>key(n)===key(onlineReferenceName)):null
  const unresolved=unique([...(requested?[requested]:[]),...allUnresolved]).slice(0,20)
  let sourceRecords=[]
  if(unresolved.length){
    const patterns=unresolved.map(n=>new RegExp('^'+n.trim().replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$','i'))
    sourceRecords=await c('ingredientImportCandidates').find({kind:{$in:['source_food_observation','source_ontology_term']},$or:[{originalName:{$in:patterns}},{'sourceExactSynonyms.name':{$in:patterns}},{'sourceLabels.name':{$in:patterns}}]},{projection:{kind:1,sourceKey:1,originalName:1,sourceExactSynonyms:1,sourceLabels:1,sourceUri:1,externalReference:1,reviewStatus:1}}).limit(200).toArray()
  }
  if(unresolved.length){
    // Indexed exact-name/GTIN query. Never load the million-row archive into memory.
    const projection={kind:1,sourceKey:1,sourceName:1,sourceLicense:1,originalName:1,sourceLabels:1,sourceUri:1,externalReference:1,reviewStatus:1,brand:1,barcode:1,marketTags:1,sourceIngredientsText:1,sourceAllergenTags:1,sourceAllergensText:1,sourceTraceTags:1,sourceTracesText:1}
    const lookup=async(database)=>{
      const col=database.collection('foodLabelReferences')
      // An absent collection returns no matches; a failed reference lookup must not block core ingredient matching.
      try{return (await Promise.all(unresolved.map(n=>col.find({nameKeys:key(n),kind:'source_food_label',reviewStatus:'pending'},{projection}).limit(5).toArray()))).flat()}catch{return []}
    }
    const labelRecords=await lookup(db)
    // OFF is opt-in, separately licensed, and never merged into EPANTRY's canonical database.
    if(process.env.EPANTRY_ENABLE_ODBL_REFERENCE_LOOKUP==='1'&&db.client?.db){labelRecords.push(...await lookup(db.client.db('epantry_openfoodfacts')))}
    // Online references only for the explicit Host request, never on approval or customer reads.
    const foundLocal=requested&&labelRecords.some(r=>exactSourceNames(r).some(n=>key(n)===key(requested)))
    const online=requested&&!foundLocal?await onlineFoodReferences(requested):[]
    sourceRecords=[...new Map([...labelRecords,...online,...sourceRecords].map(r=>[id(r._id),r])).values()]
  }
  return {engine:createIngredientIntelligence({...data,sourceRecords}),counts:{ingredients:ingredients.length,allergens:allergens.length,activeRelations:relations.length,editorial:editorial.length,externalCandidatesLoaded:sourceRecords.length}}
}
