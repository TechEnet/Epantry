// M3: listing declarations, review snapshots and bounded master-data review helpers.
// Client input never supplies verification, evidence, status or an approved snapshot.
import { createHash } from 'node:crypto'
import { loadIngredientIntelligence, ingredientIntelligenceKey } from './ingredientIntelligence.service.js'
const arr = x => Array.isArray(x) ? x : []
const str = (x, max=200) => typeof x === 'string' ? x.trim().slice(0,max) : ''
const ordered = x => Array.isArray(x) ? x.map(ordered) : x && typeof x==='object' ? Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])) : x
const digest = x => createHash('sha256').update(JSON.stringify(ordered(JSON.parse(JSON.stringify(x))))).digest('hex')
export function normalizeIngredientDeclaration(raw, depth=0, budget={remaining:500}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || depth>10 || --budget.remaining<0) return null
  const name=str(raw.name)
  if (!name) return null
  const result={name,canonicalIngredientId:str(raw.canonicalIngredientId,80)}
  const original=str(raw.originalEnteredName)
  if(original) result.originalEnteredName=original
  if(Array.isArray(raw.components) && raw.components.length) {
    result.components=raw.components.slice(0,100).map(child=>normalizeIngredientDeclaration(child,depth+1,budget)).filter(Boolean)
    // Truncation or an empty child must never turn an incomplete composition into a confirmed one.
    result.compositionConfirmed=raw.compositionConfirmed===true && raw.components.length<=100 && result.components.length===raw.components.length && budget.remaining>=0 && depth<10
  }
  return result
}
export function declarationBoundsValid(packet={}) {
  const roots=packet.type==='grocery'?arr(packet.groceryIngredientDeclarations):arr(packet.ingredients)
  if(roots.length>100)return false
  const stack=roots.map(row=>({row,depth:0}));let count=0
  while(stack.length){const {row,depth}=stack.pop();if(++count>500||depth>10)return false
    if(row?.components!=null&&!Array.isArray(row.components))return false
    const children=arr(row?.components);if(children.length>100)return false
    for(const child of children)stack.push({row:child,depth:depth+1})
  }
  return true
}
export function listingIngredientDeclarations(packet={}) {
  const budget={remaining:500}
  const input=packet.type==='grocery'?arr(packet.groceryIngredientDeclarations):arr(packet.ingredients)
  return input.slice(0,100).map(row=>normalizeIngredientDeclaration(row,0,budget)).filter(Boolean)
}
export function declarationFields(raw) {
  const node=normalizeIngredientDeclaration(raw)
  if(!node) return {}
  const {originalEnteredName,components,compositionConfirmed}=node
  return {...(originalEnteredName?{originalEnteredName}:{}),...(components?.length?{components,compositionConfirmed}: {})}
}
function flat(items) { return items.flatMap(row=>[row,...flat(arr(row.components))]) }
export async function previewListingIngredients(db, packet, { onlineReferenceName = null } = {}) {
  const items=listingIngredientDeclarations(packet)
  const {engine}=await loadIngredientIntelligence(db,flat(items).map(row=>row.name),{onlineReferenceName})
  const preview=items.length?engine.preview(items):{schemaVersion:1,ingredients:[],verifiedAllergens:[],allergenSuggestions:[],declaredAllergens:[],issues:[{code:'ingredient_declaration_missing',path:[]}],evidenceState:'unknown_review_required',evidenceComplete:false,requiresVerification:true,freeFromVerificationAllowed:false,publicationAllowed:false}
  const hostAllergens=arr(packet.allergens).map(row=>({key:str(row?.key,70),relationship:str(row?.relationship,35)})).filter(row=>row.key)
  const unsupportedAbsence=hostAllergens.filter(row=>row.relationship==='does_not_contain').map(row=>row.key)
  const reviewBlockers=[...new Set(preview.issues.filter(issue=>['actual_formulation_required','composition_not_confirmed','composition_cycle','composition_limit','identity_requires_review','parent_missing_or_inactive','parent_cycle_or_depth_limit','invalid_ingredient'].includes(issue.code)).map(issue=>issue.code))]
  if(!declarationBoundsValid(packet)&&!reviewBlockers.includes('composition_limit'))reviewBlockers.push('composition_limit')
  // Label free text remains verbatim; a manually structured grocery declaration is not proof of label completeness.
  const attachNames=(nodes,rows)=>nodes.map((node,i)=>({...node,...(rows[i]?.originalEnteredName?{originalEnteredName:rows[i].originalEnteredName}:{}),components:attachNames(arr(node.components),arr(rows[i]?.components))}))
  return {...preview,ingredients:attachNames(preview.ingredients,items),declarations:items,hostAllergens,unsupportedAbsence,reviewBlockers,ingredientLabel:str(packet.labelDeclaration?.ingredients,3000),allergenLabel:str(packet.labelDeclaration?.allergens,3000),labelClaims:str(packet.labelDeclaration?.claims,3000)}
}
export function bindListingIngredientIdentities(packet,preview) {
  const rootKey=packet.type==='grocery'?'groceryIngredientDeclarations':'ingredients'
  function bind(rows,nodes){let offset=0;return arr(rows).map(row=>{
    if(!str(row?.name))return row
    const node=nodes[offset++]
    if(!node||node.originalName!==str(row.name))return row
    const next={...row}
    if(node.canonicalIngredient && ['exact_name','exact_alias','selected'].includes(node.matchStatus))next.canonicalIngredientId=node.canonicalIngredient.canonicalIngredientId
    if(row.compositionConfirmed===true&&arr(row.components).length&&arr(node.components).length)next.components=bind(row.components,node.components)
    return next
  })}
  if(Array.isArray(packet[rootKey]))packet[rootKey]=bind(packet[rootKey],arr(preview.ingredients))
  return packet
}
export function reviewFingerprint(record,preview) {
  return digest({id:String(record._id||record.id),revision:record.reviewRevision||0,packet:record.packet,preview})
}
export function reviewSnapshot(preview,reviewerId,now=new Date()) {
  // This is an acknowledgement of information and uncertainty, not verification of the listing.
  return {schemaVersion:1,reviewedByUserId:String(reviewerId),reviewedAt:now.toISOString(),evidenceState:'unknown_review_required',evidenceComplete:false,freeFromVerificationAllowed:false,ingredients:preview.ingredients,declaredIngredients:preview.declarations,verifiedIngredientAllergens:preview.verifiedAllergens,allergenSuggestions:preview.allergenSuggestions,hostAllergens:preview.hostAllergens,issues:preview.issues,ingredientLabel:preview.ingredientLabel,allergenLabel:preview.allergenLabel,labelClaims:preview.labelClaims}
}
export function unresolvedNames(preview) {
  const names=new Map()
  for(const row of flat(arr(preview.ingredients))) if(!row.canonicalIngredient && str(row.originalName) && ingredientIntelligenceKey(row.originalName)) names.set(ingredientIntelligenceKey(row.originalName),str(row.originalName))
  return [...names].map(([key,name])=>({key,name}))
}
export async function stageUnknownIngredients(db,packet) {
  const preview=await previewListingIngredients(db,packet)
  const names=unresolvedNames(preview)
  if(names.length) await db.collection('ingredientImportCandidates').bulkWrite(names.map(({key,name})=>({updateOne:{filter:{_id:`epantry-host-unknown:${digest(key)}`},update:{$setOnInsert:{kind:'host_unknown_ingredient',sourceKey:'epantry-host-declaration',originalName:name,reviewStatus:'pending',allergenStatus:'unknown_review_required',createdAt:new Date()},$set:{lastSeenAt:new Date()}},upsert:true}})),{ordered:false})
  return preview
}
export function exactIdentityRows(rows,name) {
  const key=ingredientIntelligenceKey(name)
  return key?rows.filter(row=>[row.canonicalName,...arr(row.aliases)].some(label=>ingredientIntelligenceKey(label)===key)):[]
}
