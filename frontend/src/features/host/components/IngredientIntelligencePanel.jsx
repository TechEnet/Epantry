import { useEffect, useState } from 'react'
import { previewHostIngredientIntelligence } from '../services/hostUnifiedListing.service'

const inputClass='min-h-10 w-full min-w-0 rounded-md border border-[#BBCBBE] bg-white px-3 py-2 text-[14px] text-[#202421]'
const secondary='min-h-9 rounded-md border border-[#A9BCAF] bg-white px-3 py-1.5 text-[14px] font-semibold text-[#173F35] disabled:opacity-50'
const list=x=>Array.isArray(x)?x:[]
const empty=()=>({name:'',canonicalIngredientId:''})
const names=x=>[...new Set(list(x).filter(Boolean))].join(', ')
const pretty=x=>String(x||'').replaceAll('_',' ')
const samePath=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
function safeLink(uri){try {const u=new URL(uri);return ['https:','http:'].includes(u.protocol)?u.href:null}catch{return null}}
function project(row,depth=0){
  if(depth>10)return null
  return {name:row?.name||'',canonicalIngredientId:row?.canonicalIngredientId||'',originalEnteredName:row?.originalEnteredName||'',...(list(row?.components).length?{compositionConfirmed:row.compositionConfirmed===true,components:row.components.map(child=>project(child,depth+1)).filter(Boolean)}:{})}
}
function displayLabel(row){return row?.canonicalIngredient?.canonicalName||row?.originalName||'Unnamed ingredient'}
function pathSignals(preview,path){return {verified:list(preview?.verifiedAllergens).filter(row=>list(row.paths).some(p=>samePath(p,path))),suggestions:list(preview?.allergenSuggestions).filter(row=>samePath(row.path,path))}}
function DeclarationEditor({row,node,preview,path,onChange,onRemove,rootRecipe=false,disabled=false,depth=0,onLookup,onlineBusy=false}){
  const children=list(row.components), possible=list(node?.possibleComponents), {verified,suggestions}=node?pathSignals(preview,node.path||path):{verified:[],suggestions:[]}
  const setChild=(index,patch)=>onChange({components:children.map((c,i)=>i===index?{...c,...patch}:c),compositionConfirmed:false})
  const pick=c=>onChange({canonicalIngredientId:c.canonicalIngredientId})
  return <div className={`min-w-0 py-3 ${depth?'border-l-2 border-[#D7DDCF] pl-3 sm:pl-4':'border-b border-[#CDD8CB]'}`}>
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {rootRecipe?<strong className="min-w-0 flex-1 break-words text-[16px] text-[#173F35]">{row.originalEnteredName||row.name||'Enter ingredient above'}</strong>:<input aria-label={depth?'Sub-ingredient name':'Ingredient on package'} className={`${inputClass} flex-1`} value={row.name||''} maxLength={200} disabled={disabled} placeholder={depth?'Sub-ingredient name':'Ingredient on package'} onChange={e=>onChange({name:e.target.value,canonicalIngredientId:'',originalEnteredName:'',components:[],compositionConfirmed:false})}/>}
      {onRemove&&<button type="button" disabled={disabled} className={secondary} onClick={onRemove}>Remove</button>}
    </div>
    {node?.canonicalIngredient?<p className="mt-1 break-words text-[14px] text-[#173F35]">Matched: <strong>{node.canonicalIngredient.canonicalName}</strong>{node.atlasIngredient?.canonicalIngredientId!==node.canonicalIngredient.canonicalIngredientId&&node.atlasIngredient?` · Family: ${node.atlasIngredient.canonicalName}`:''}</p>:node&&<p className="mt-1 text-[14px] font-medium text-[#875039]">{node.candidates?.length?'Choose the correct ingredient.':'Not matched — will need review.'}</p>}
    {node?.matchStatus==='unknown'&&row.name?.trim()&&onLookup&&<button type="button" disabled={disabled||onlineBusy||row.name.trim().length<3||row.name.trim().length>120} className={`${secondary} mt-1`} onClick={()=>onLookup(row.name.trim())}>{onlineBusy?'Checking references…':'Search online references'}</button>}
    {!node?.canonicalIngredient&&list(node?.candidates).map(c=><button type="button" disabled={disabled} key={c.canonicalIngredientId} className={`${secondary} mt-1 mr-1`} onClick={()=>pick(c)}>{c.canonicalName}</button>)}
    {!node?.canonicalIngredient&&list(node?.sourceCandidates).some(c=>c.referenceType!=='packaged_food_label')&&<p className="mt-1 text-[13px] text-[#675681]">Source matches for Admin review: {names(node.sourceCandidates.filter(c=>c.referenceType!=='packaged_food_label').map(c=>c.originalName))}</p>}
    {!node?.canonicalIngredient&&list(node?.sourceCandidates).filter(c=>c.referenceType==='packaged_food_label').map(c=><details key={c.sourceRecordId} className="mt-2 border-l-2 border-[#C56C42] bg-[#F3E5DA] px-3 py-2 text-[14px] text-[#173F35]">
      <summary className="cursor-pointer font-semibold break-words">{c.originalName} {c.brand?` · ${c.brand}`:''}</summary>
      <p className="mt-1 text-[#75472F]">External product reference only. Check the actual package.</p>
      {c.barcode&&<p>Barcode: {c.barcode}</p>}
      {list(c.marketTags).length>0&&<p>Market: {names(c.marketTags)}</p>}
      {c.ingredientsExcerpt&&<p className="mt-1 break-words"><strong>Source ingredients:</strong> {c.ingredientsExcerpt}{c.ingredientsExcerptTruncated?'… (see source for full text)':''}</p>}
      {(c.reportedAllergenText||list(c.reportedAllergens).length>0)&&<p className="mt-1 break-words"><strong>Source-reported allergens:</strong> {names([c.reportedAllergenText,...list(c.reportedAllergens)])}</p>}
      {(c.reportedTracesText||list(c.reportedTraces).length>0)&&<p className="mt-1 break-words"><strong>Source-reported traces:</strong> {names([c.reportedTracesText,...list(c.reportedTraces)])}</p>}
      {!c.reportedAllergenText&&!list(c.reportedAllergens).length&&<p className="mt-1 text-[#75472F]">Allergens not supplied by source.</p>}
      {safeLink(c.sourceUri)&&<a className="mt-1 inline-block font-medium underline" href={safeLink(c.sourceUri)} target="_blank" rel="noreferrer">{c.sourceName||'Source'}{c.sourceLicense?` · ${c.sourceLicense}`:''}</a>}
    </details>)}
    {verified.length>0&&<p className="mt-1 text-[14px] font-semibold text-[#173F35]">Ingredient evidence: {names(verified.map(a=>`${a.canonicalName||a.key} (${pretty(a.outcome)})`))}</p>}
    {suggestions.length>0&&<p className="mt-1 text-[14px] font-semibold text-[#875039]">Check possible allergens: {names(suggestions.map(a=>a.canonicalName||a.key))}</p>}
    {node&&possible.length>0&&<div className="mt-2 bg-[#F3E5DA] px-3 py-2 text-[14px] leading-6 text-[#75472F]">
      <strong>Typical ingredients — not the actual label</strong>
      <p className="break-words">{names(possible.map(c=>c.canonicalIngredient?.canonicalName||c.slug))}</p>
      {names(possible.flatMap(c=>list(c.possibleAllergens).map(a=>a.canonicalName||a.key)))&&<p>Check for: {names(possible.flatMap(c=>list(c.possibleAllergens).map(a=>a.canonicalName||a.key)))}</p>}
      {!children.length&&depth<9&&<button type="button" className={`${secondary} mt-2`} disabled={disabled} onClick={()=>onChange({components:possible.map(c=>({name:c.canonicalIngredient?.canonicalName||c.slug,canonicalIngredientId:c.canonicalIngredient?.canonicalIngredientId||''})),compositionConfirmed:false})}>Use as editable starting point</button>}
    </div>}
    {depth<9&&row.name?.trim()&&<div className="mt-2">
      {children.length>0&&<div className="ml-1">{children.map((child,i)=><DeclarationEditor key={i} row={child} node={child.name?.trim()?list(node?.components)[children.slice(0,i).filter(c=>c.name?.trim()).length]:null} preview={preview} path={[...path,i]} depth={depth+1} disabled={disabled} onLookup={onLookup} onlineBusy={onlineBusy} onChange={patch=>setChild(i,patch)} onRemove={()=>onChange({components:children.filter((_,j)=>j!==i),compositionConfirmed:false})}/>)}</div>}
      <button type="button" className={secondary} disabled={disabled||children.length>=100} onClick={()=>onChange({components:[...children,empty()],compositionConfirmed:false})}>+ Add actual sub-ingredient</button>
      {children.length>0&&<label className="mt-2 flex items-start gap-2 text-[14px] leading-5 text-[#173F35]"><input type="checkbox" className="mt-1" disabled={disabled||children.some(c=>!c.name?.trim())} checked={row.compositionConfirmed===true} onChange={e=>onChange({compositionConfirmed:e.target.checked})}/> I checked these against the actual ingredients or recipe, including any differences from the example.</label>}
    </div>}
  </div>
}
export function HostIngredientIntelligencePanel({form,onChange,disabled=false}){
  const grocery=form.type==='grocery', rows=grocery?list(form.groceryIngredientDeclarations):list(form.ingredients)
  const rootsKey=JSON.stringify(rows.map(row=>project(row)))
  const allergensKey=JSON.stringify(form.allergens||[])
  const labelKey=JSON.stringify(form.labelDeclaration||{})
  const requestKey=JSON.stringify([form.type,rootsKey,allergensKey,labelKey])
  const [state,setState]=useState({key:'',preview:null,error:'',loading:false})
  useEffect(()=>{
    let alive=true
    const timer=setTimeout(async()=>{
      setState({key:requestKey,preview:null,error:'',loading:true})
      try {
        const [type,rootJson,allergenJson,labelJson]=JSON.parse(requestKey), roots=JSON.parse(rootJson)
        const packet={type,[type==='grocery'?'groceryIngredientDeclarations':'ingredients']:roots,allergens:JSON.parse(allergenJson),labelDeclaration:JSON.parse(labelJson)}
        const result=await previewHostIngredientIntelligence(packet)
        if(alive)setState({key:requestKey,preview:result.preview,error:'',loading:false})
      }catch(e){if(alive)setState({key:requestKey,preview:null,error:e?.response?.data?.message||e.message||'Ingredient check unavailable.',loading:false})}
    },650)
    return()=>{alive=false;clearTimeout(timer)}
  },[requestKey])
  const preview=state.key===requestKey?state.preview:null
  const [online,setOnline]=useState({key:'',busy:false,message:''})
  const onlineBusy=online.key===requestKey&&online.busy
  const lookupOnline=async(name)=>{
    if(onlineBusy||disabled)return
    setOnline({key:requestKey,busy:true,message:''})
    try{
      const [type,rootJson,allergenJson,labelJson]=JSON.parse(requestKey),roots=JSON.parse(rootJson)
      const packet={type,[type==='grocery'?'groceryIngredientDeclarations':'ingredients']:roots,allergens:JSON.parse(allergenJson),labelDeclaration:JSON.parse(labelJson)}
      const result=await previewHostIngredientIntelligence(packet,name)
      const keyName=v=>String(v||'').trim().toLowerCase()
      const hasResult=nodes=>list(nodes).some(n=>(keyName(n.originalName)===keyName(name)&&list(n.sourceCandidates).some(c=>c.referenceType==='packaged_food_label'))||hasResult(n.components))
      const mergeNodes=(previous,next)=>list(next).map((n,i)=>{
        const old=list(previous)[i]
        if(!old||old.originalName!==n.originalName)return n
        const sourceCandidates=keyName(n.originalName)===keyName(name)?n.sourceCandidates:old.sourceCandidates
        return {...n,sourceCandidates,components:mergeNodes(old.components,n.components)}
      })
      setState(old=>old.key===requestKey&&old.preview?{...old,preview:{...result.preview,ingredients:mergeNodes(old.preview.ingredients,result.preview.ingredients)}}:old)
      setOnline(old=>old.key===requestKey?{key:requestKey,busy:false,message:hasResult(result.preview?.ingredients)?'Reference found. Check the actual package.':'No exact product reference available. Check the label or request Admin review.'}:old)
    }catch{setOnline(old=>old.key===requestKey?{key:requestKey,busy:false,message:'Online reference unavailable. Master data is still available.'}:old)}
  }
  const patchRow=(i,patch)=>onChange(grocery?'groceryIngredientDeclarations':'ingredients',rows.map((row,j)=>j===i?{...row,...patch}:row))
  const allergenOptions=[...new Map([...list(preview?.allergenSuggestions),...list(preview?.verifiedAllergens)].filter(a=>a.key).map(a=>[a.key,a])).values()]
  const declare=(key,relationship)=>{const current=list(form.allergens);if(!current.some(a=>a.key===key)&&current.length>=20)return;onChange('allergens',[...current.filter(a=>a.key!==key),{key,relationship}])}
  // Preview paths are compact because blank draft rows are omitted by the server.
  const nonempty=rows.filter(row=>row.name?.trim())
  return <section className="min-w-0 border-t-[3px] border-[#C56C42] bg-[#EDF1E8] p-4 sm:p-5" aria-label="Ingredient and allergy check">
    <h2 className="text-[21px] font-bold text-[#173F35]">Ingredient & allergy check</h2>
    <p className="mt-1 text-[14px] leading-6 text-[#53665C]">{grocery?'Enter the actual ingredients from the package individually. Keep the original label text above.':'Review matches and add the actual ingredients of sauces, mixes or prepared ingredients.'} Suggestions are not verified product claims.</p>
    {(state.key!==requestKey||state.loading)&&nonempty.length>0&&<p role="status" className="mt-2 text-[14px]">Checking EPANTRY master data…</p>}
    {state.key===requestKey&&state.error&&<p role="alert" className="mt-2 text-[14px] text-[#9A3E2C]">{state.error} Data is not verified.</p>}
    {online.key===requestKey&&online.message&&<p role="status" className="mt-2 text-[14px] text-[#53665C]">{online.message}</p>}
    {rows.map((row,i)=>{const index=rows.slice(0,i).filter(r=>r.name?.trim()).length;return <DeclarationEditor key={i} row={row} rootRecipe={!grocery} node={row.name?.trim()?preview?.ingredients?.[index]:null} preview={preview} path={[index]} disabled={disabled} onLookup={lookupOnline} onlineBusy={onlineBusy} onChange={patch=>patchRow(i,patch)} onRemove={grocery?()=>onChange('groceryIngredientDeclarations',rows.filter((_,j)=>j!==i)):null}/>})}
    {grocery&&<button type="button" disabled={disabled||rows.length>=100} className={`${secondary} mt-3`} onClick={()=>onChange('groceryIngredientDeclarations',[...rows,empty()])}>+ Add label ingredient</button>}
    <div className="mt-3 border-t border-[#CBD7C8] pt-3 text-[14px] leading-6">
      {preview?.verifiedAllergens?.length>0&&<p><strong>Ingredient evidence:</strong> {names(preview.verifiedAllergens.map(a=>`${a.canonicalName||a.key} (${pretty(a.outcome)})`))}</p>}
      {preview?.allergenSuggestions?.length>0&&<p className="text-[#875039]"><strong>Allergens to check:</strong> {names(preview.allergenSuggestions.map(a=>a.canonicalName||a.key))}</p>}
      {allergenOptions.length>0&&<div className="mt-2 divide-y divide-[#D7DDCF]">{allergenOptions.map(a=><div key={a.key} className="flex flex-wrap items-center gap-2 py-2"><span className="min-w-0 flex-1 break-words font-medium">{a.canonicalName||a.key}</span>{list(form.allergens).find(d=>d.key===a.key)?<span>Declared: {pretty(list(form.allergens).find(d=>d.key===a.key).relationship)}</span>:<><button type="button" disabled={disabled||list(form.allergens).length>=20} className={secondary} onClick={()=>declare(a.key,'contains')}>Confirm contains</button><button type="button" disabled={disabled||list(form.allergens).length>=20} className={secondary} onClick={()=>declare(a.key,'may_contain')}>Confirm may contain</button><button type="button" disabled={disabled||list(form.allergens).length>=20} className={secondary} onClick={()=>declare(a.key,'unknown')}>Unknown</button></>}</div>)}</div>}
      {preview?.unsupportedAbsence?.length>0&&<p className="font-semibold text-[#9A3E2C]">Change unsupported absence declarations to unknown in the allergen section before approval.</p>}
      <p className="text-[#53665C]">Choose a declaration only after checking the actual food. No result means unknown, not allergen-free.</p>
    </div>
  </section>
}
function ReviewNode({node,depth=0}){
  return <div className={`min-w-0 py-2 ${depth?'ml-2 border-l-2 border-[#D7DDCF] pl-3':'border-b border-[#D7DDCF]'}`}>
    <p className="break-words text-[15px] font-semibold text-[#173F35]">{node.originalEnteredName||node.originalName} {node.canonicalIngredient&&node.canonicalIngredient.canonicalName!==node.originalName?`→ ${displayLabel(node)}`:''}</p>
    <p className="break-words text-[14px] text-[#53665C]">{node.canonicalIngredient?'Master identity matched':'Unresolved — review required'}{node.atlasIngredient&&node.atlasIngredient.canonicalIngredientId!==node.canonicalIngredient?.canonicalIngredientId?` · Family: ${node.atlasIngredient.canonicalName}`:''} · {node.compositionStatus==='operator_declared'?'Host declared sub-ingredients':node.compositionStatus==='requires_actual_formulation'?'Actual formulation missing':'Composition not verified'}</p>
    {list(node.possibleComponents).length>0&&node.compositionStatus!=='operator_declared'&&<p className="text-[14px] text-[#875039]">Example only: {names(node.possibleComponents.map(c=>c.canonicalIngredient?.canonicalName||c.slug))}</p>}
    {list(node.components).map((child,i)=><ReviewNode key={i} node={child} depth={depth+1}/>)}
  </div>
}
function RawDeclaration({row}){return <div className="ml-3 border-l border-[#D7DDCF] pl-2"><p className="text-[#875039]">{row.compositionConfirmed?'Host checked this composition':'Not confirmed by Host'}</p>{list(row.components).map((c,i)=><div key={i}><p>{c.name}</p>{c.components?.length>0&&<RawDeclaration row={c}/>}</div>)}</div>}
export function AdminIngredientReviewPanel({preview,error,loading,acknowledged,onAcknowledge,onRefresh,awaitingDecision}){
  return <section className="my-4 min-w-0 border-t-[3px] border-[#C56C42] bg-[#EDF1E8] p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-[20px] font-bold text-[#173F35]">Ingredient & allergen review</h3><button type="button" className={secondary} disabled={loading} onClick={onRefresh}>Refresh check</button></div>
    {loading&&<p role="status" className="mt-2">Checking current ingredient evidence…</p>}
    {error&&<p role="alert" className="mt-2 text-[#9A3E2C]">{error}</p>}
    {preview&&<>
      {list(preview.ingredients).length?preview.ingredients.map((node,i)=><ReviewNode key={i} node={node}/>):<p className="mt-2 text-[#875039]">No structured ingredient declaration provided.</p>}
      {list(preview.declarations).some(row=>row.components?.length)&&<details className="mt-3 text-[14px] leading-6"><summary className="cursor-pointer font-semibold text-[#173F35]">View Host's saved formulation declarations</summary>{list(preview.declarations).filter(row=>row.components?.length).map((row,i)=><div key={i} className="mt-2"><strong>{row.name}</strong><RawDeclaration row={row}/></div>)}</details>}
      <div className="mt-3 grid gap-3 sm:grid-cols-2 text-[14px] leading-6">
        <div><strong>Verified ingredient-level findings</strong>{list(preview.verifiedAllergens).length?preview.verifiedAllergens.map(a=><p key={a.allergenId}>{a.canonicalName||a.key} · {pretty(a.outcome)} {list(a.sources).filter(s=>safeLink(s.sourceUri)).map((s,i)=><a className="ml-1 underline" key={i} href={safeLink(s.sourceUri)} target="_blank" rel="noreferrer">Source</a>)}</p>):<p>None verified in master data.</p>}</div>
        <div><strong>Suggestions — not verified</strong><p>{names(list(preview.allergenSuggestions).map(a=>a.canonicalName||a.key))||'No suggestions. This is not a safe-for-allergy result.'}</p></div>
        <div><strong>Host declaration</strong><p>{names(list(preview.hostAllergens).map(a=>`${a.key} (${pretty(a.relationship)})`))||'Not declared'}</p></div>
        <div><strong>Package statements</strong><p className="break-words whitespace-pre-wrap">{preview.ingredientLabel||'No ingredient label text'}</p><p className="break-words whitespace-pre-wrap">{preview.allergenLabel||'No allergen statement'}</p>{preview.labelClaims&&<p className="break-words">Claims: {preview.labelClaims}</p>}</div>
      </div>
      <p className="mt-3 border-l-4 border-[#C56C42] bg-[#F3E5DA] px-3 py-2 text-[14px] leading-6 text-[#75472F]">Allergen completeness is unknown. Ingredient-level evidence cannot certify the entire listing, cross-contact or allergen absence. Request changes when the actual formulation or declaration is inadequate.</p>
      {preview.reviewBlockers?.length>0&&<p role="alert" className="mt-2 font-semibold text-[#9A3E2C]">Resolve before approval: {preview.reviewBlockers.map(pretty).join(', ')}. Review the master identity or request a corrected formulation.</p>}
      {preview.unsupportedAbsence?.length>0&&<p role="alert" className="mt-2 font-semibold text-[#9A3E2C]">Correction required: unsupported absence declaration ({preview.unsupportedAbsence.join(', ')}).</p>}
      {awaitingDecision&&<label className="mt-3 flex items-start gap-2 text-[15px] font-medium text-[#173F35]"><input type="checkbox" className="mt-1" disabled={Boolean(preview.unsupportedAbsence?.length || preview.reviewBlockers?.length)} checked={acknowledged} onChange={e=>onAcknowledge(e.target.checked)}/> I reviewed the declarations and evidence. Unknowns remain unknown; listing approval does not certify allergen absence.</label>}
    </>}
  </section>
}
