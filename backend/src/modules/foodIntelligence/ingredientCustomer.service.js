// M4 public read model. The only source is the eligible approved packet, never a draft.
import { createIngredientIntelligence, loadIngredientIntelligence, ingredientIntelligenceKey } from './ingredientIntelligence.service.js'
import { previewListingIngredients } from './ingredientListing.service.js'
const arr = x => Array.isArray(x) ? x : []
const text = (x,max=200) => typeof x === 'string' ? x.trim().slice(0,max) : ''
const id = x => /^[a-f0-9]{24}$/i.test(String(x||'')) ? String(x) : null
const outcomes = new Set(['contains','may_contain','cross_contact','unknown'])
export function approvedIngredientPacket(record) {
  if (!record || record.deletedAt || record.moderationStatus==='restricted') return null
  if (record.publishedPacket) return record.publishedPacket
  return record.status==='approved' ? record.packet || null : null
}
// Public composition projections. Evidence is scoped by the engine's path, never
// copied from the recipe-wide declaration or a different ingredient.
const samePath = (path, prefix) => Array.isArray(path) && path.length >= prefix.length && prefix.every((v,i)=>path[i]===v)
const uniqueRows = (rows, getKey) => [...new Map(rows.map(row=>[getKey(row),row])).values()]
const publicSignal = row => ({key:text(row.key,70),name:text(row.canonicalName||row.name)})
// Explicit family reference is informational only. Other variants can use a
// governed ancestor's example, never its identity or verified allergen findings.
const genericReference = node => ['japanese soy sauce','shoyu'].includes(ingredientIntelligenceKey(node?.canonicalIngredient?.canonicalName)) ? 'Soy sauce' : null
const exampleReferences = node => [
  ...(!node?.hierarchyIssue ? arr(node?.hierarchy).slice(1).map(parent=>({name:parent.canonicalName,canonicalIngredientId:parent.canonicalIngredientId})) : []),
  ...(genericReference(node) ? [{name:genericReference(node)}] : []),
].filter(ref=>ref.name)
const needsExampleReference = node => Boolean(node?.canonicalIngredient && node.compositionStatus!=='operator_declared' && !arr(node.possibleComponents).length && exampleReferences(node).length)
function exampleRows(node) {
  return arr(node?.possibleComponents).map(row=>({
    name:text(row.canonicalIngredient?.canonicalName || String(row.slug||'').replace(/-/g,' ')),
    canonicalIngredientId:id(row.canonicalIngredient?.canonicalIngredientId),
    possibleAllergens:uniqueRows(arr(row.possibleAllergens).map(publicSignal).filter(a=>a.key),a=>a.key),
  })).filter(row=>row.name)
}
export function projectIngredientComposition(row, preview, referenceEngine=null, depth=0) {
  if (!row || depth>10) return null
  const path=Array.isArray(row.path)?row.path:null
  const matched=Boolean(id(row.canonicalIngredient?.canonicalIngredientId))
  const actual= row.compositionStatus==='operator_declared'
  const components=actual?arr(row.components).map(child=>projectIngredientComposition(child,preview,referenceEngine,depth+1)).filter(Boolean):[]
  let examples=matched&&!actual?exampleRows(row):[], exampleReference='', exampleSources=matched&&!actual?arr(row.exampleSources):[]
  // A curated family reference is ONLY a generic example, never an identity,
  // actual formulation, or inherited verified allergen relationship.
  if (matched&&!actual&&!examples.length&&referenceEngine) {
    for(const reference of exampleReferences(row)) {
      const generic=referenceEngine.preview([reference]).ingredients[0]
      if(generic?.canonicalIngredient && generic.canonicalIngredient.canonicalIngredientId!==row.canonicalIngredient.canonicalIngredientId) {
        const rows=exampleRows(generic)
        if(rows.length){examples=rows;exampleReference=generic.canonicalIngredient.canonicalName;exampleSources=arr(generic.exampleSources);break}
      }
    }
  }
  const findings=path?arr(preview?.verifiedAllergens).flatMap(group=>arr(group.sources).filter(source=>samePath(source.path,path)&&outcomes.has(source.outcome)&&source.outcome!=='unknown').map(source=>({...publicSignal(source),outcome:source.outcome}))):[]
  const suggestions=path?arr(preview?.allergenSuggestions).filter(signal=>samePath(signal.path,path)).map(publicSignal):[]
  return {name:text(row.originalEnteredName||row.originalName),declaredName:text(row.originalName),matchStatus:text(row.matchStatus,40),canonicalIngredientId:id(row.canonicalIngredient?.canonicalIngredientId),canonicalName:text(row.canonicalIngredient?.canonicalName),atlasIngredientId:id(row.atlasIngredient?.canonicalIngredientId),atlasIngredientName:text(row.atlasIngredient?.canonicalName),compositionStatus:text(row.compositionStatus),components,exampleComponents:examples,exampleReference,exampleSources:examples.length?exampleSources.filter(s=>typeof s?.uri==='string'&&/^https:\/\//i.test(s.uri)).map(s=>({uri:text(s.uri,500),name:text(s.name,160)})):[],ingredientFindings:uniqueRows(findings.filter(a=>a.key),a=>`${a.key}:${a.outcome}`),possibleAllergens:uniqueRows(suggestions.filter(a=>a.key),a=>a.key),exampleAllergens:uniqueRows(examples.flatMap(r=>r.possibleAllergens),a=>a.key)}
}
export function selectContextComposition(review,ingredientId) {
  const found=[]
  function visit(rows,depth=0){if(depth>10)return;for(const row of arr(rows)){if(row.canonicalIngredientId===ingredientId)found.push(row);visit(row.components,depth+1)}}
  visit(review?.ingredients)
  // A single listing may use different formulations of the same ingredient.
  // Do not pick one arbitrarily or merge them.
  return found.length===1?found[0]:null
}
export async function readMasterIngredientComposition(db,ingredient) {
  if(!ingredient||ingredient.status!=='active'||!id(ingredient._id))return null
  const {engine}=await loadIngredientIntelligence(db)
  const preview=engine.preview([{name:ingredient.canonicalName,canonicalIngredientId:String(ingredient._id)}])
  const node=preview.ingredients[0]
  return node?.canonicalIngredient?.canonicalIngredientId===String(ingredient._id)?projectIngredientComposition(node,preview,engine):null
}

export function publicIngredientReview(record, preview = null, referenceEngine = null) {
  const packet=approvedIngredientPacket(record)
  if (!packet) return null
  const expose = packet.type==='grocery' || packet.shareRecipe===true

  const declarations=arr(packet.allergens).flatMap(row=>{
    const key=text(row?.key,70), outcome=text(row?.relationship,35)
    return key&&outcomes.has(outcome)?[{key,outcome}]:key&&outcome==='does_not_contain'?[{key,outcome:'unknown'}]:[]
  })
  const findings=arr(preview?.verifiedAllergens).filter(r=>outcomes.has(r.outcome)&&r.outcome!=='unknown').map(r=>({key:text(r.key,70),name:text(r.canonicalName),outcome:r.outcome}))
  // Unreviewed signals are informational only, never a contains declaration.
  const suggestions=[...new Map(arr(preview?.allergenSuggestions).filter(r=>r.key).map(r=>[r.key,{key:text(r.key,70),name:text(r.canonicalName)}])).values()]
  return {schemaVersion:1,reviewStatus:record.publishedPacket&&record.ingredientIntelligenceReview?.schemaVersion===1?'reviewed_listing':'legacy_listing',evidenceState:'unknown_review_required',freeFromVerificationAllowed:false,ingredients:expose?arr(preview?.ingredients).map(r=>projectIngredientComposition(r,preview,referenceEngine)).filter(Boolean):[],declaredAllergens:declarations,ingredientFindings:findings,possibleAllergens:suggestions,hasUnresolvedInformation:true,available:Boolean(preview)}
}
export async function readCustomerIngredientReview(db,record) {
  const packet=approvedIngredientPacket(record)
  if(!packet)return null
  try{
    const preview=await previewListingIngredients(db,packet)
    const requiresReference=rows=>arr(rows).some(row=>needsExampleReference(row)||requiresReference(row.components))
    let referenceEngine=null
    if ((packet.type==='grocery'||packet.shareRecipe===true)&&requiresReference(preview.ingredients)) {
      try { referenceEngine=(await loadIngredientIntelligence(db)).engine } catch { /* optional example lookup */ }
    }
    return publicIngredientReview(record,preview,referenceEngine)
  }
  catch{return publicIngredientReview(record)}
}
// Migration only fills missing IDs on existing explicit declarations; no guessing,
// no quantity/text/composition changes, no verified mappings or new identities.
export function planLegacyIngredientLinks(record,ingredients) {
  const packet=approvedIngredientPacket(record)
  if(!packet||record.ingredientIntelligenceReview|| (packet.type!=='grocery'&&packet.shareRecipe!==true))return {updates:[],unresolved:[]}
  const engine=createIngredientIntelligence({ingredients})
  const field=record.publishedPacket?'publishedPacket':'packet'
  const key=packet.type==='grocery'?'groceryIngredientDeclarations':'ingredients'
  const updates=[],unresolved=[];let count=0
  function visit(rows,path,depth=0){if(depth>10)return;for(const [i,row] of arr(rows).entries()){
    if(++count>500)return
    if(!row||!text(row.name))continue
    const prefix=`${path}.${i}`,match=engine.match(row)
    if(!row.canonicalIngredientId&&['exact_name','exact_alias'].includes(match.matchStatus)&&match.canonicalIngredient){updates.push({path:`${prefix}.canonicalIngredientId`,id:match.canonicalIngredient.canonicalIngredientId,name:row.name})}
    else if(!match.canonicalIngredient)unresolved.push({path:prefix,name:row.name,reason:match.matchStatus})
    if(row.compositionConfirmed===true)visit(row.components,`${prefix}.components`,depth+1)
  }}
  visit(packet[key],`${field}.${key}`)
  return {updates,unresolved}
}
export function atlasRoot(ingredient,rows){
  const map=new Map(rows.map(r=>[String(r._id),r]));const seen=new Set();let current=ingredient
  for(let i=0;i<24;i++){if(!current||current.status!=='active'||seen.has(String(current._id)))return null;seen.add(String(current._id));if(!current.parentId)return current;current=map.get(String(current.parentId))}
  return null
}
