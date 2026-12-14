import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Info, ArrowUpRight, X } from 'lucide-react'
import { getIngredientKnowledge } from '../../ingredients/services/ingredientKnowledge.service'
import { Link } from 'react-router-dom'
const arr = value => Array.isArray(value) ? value : []
const label = value => String(value || '').replace(/_/g, ' ').replace(/\b\w/g, x => x.toUpperCase())
export function IngredientComposition({node, showName=false, depth=0, preview=false, reference='', listingId='', name: previewName=''}) {
  if(preview) return <IngredientHoverPreview node={node} reference={reference} listingId={listingId} name={previewName} />
  if (!node || depth>10) return null
  if(!showName && !arr(node.components).length && node.compositionStatus!=='requires_actual_formulation')return null
  const children=arr(node.components)
  const name=node.name||node.canonicalName
  return <div className="min-w-0 text-sm leading-relaxed text-[#173F35]">
    {showName && (node.canonicalIngredientId ? <Link className="font-medium underline-offset-2 hover:underline" to={`/ingredients/${encodeURIComponent(node.canonicalIngredientId)}`}>{name}</Link> : <span>{name}</span>)}
    {children.length>0 && <div className="my-1 border-l-2 border-[#D7DDCF] pl-3"><p className="text-sm text-[#53635A]">Declared ingredients</p>{children.map((child,i)=><IngredientComposition key={i} node={child} showName depth={depth+1}/>)}</div>}
    {node.compositionStatus==='requires_actual_formulation' && <p className="text-sm text-[#78543C]">Actual composition not confirmed.</p>}
  </div>
}
const canonicalId = value => /^[a-f0-9]{24}$/i.test(String(value||'')) ? String(value) : ''
export function ingredientAtlasHref(reference, listingId='') {
  return `/ingredients/${encodeURIComponent(reference)}${canonicalId(listingId)?`?listing=${encodeURIComponent(listingId)}`:''}`
}
export const hasCompositionData = node => {
  if(!node)return false
  const {actual,examples,findings,possible}=compositionDisplayData(node)
  return Boolean(actual.length||examples.length||findings.length||possible.length)
}
const signalKey = row => String(row?.key || row?.name || '').trim().toLowerCase()
const uniqueSignals = (rows, keyFn=signalKey) => [...new Map(arr(rows).filter(row=>signalKey(row)).map(row=>[keyFn(row),row])).values()]
export function compositionDisplayData(node) {
  const actual=arr(node?.components), examples=actual.length?[]:arr(node?.exampleComponents)
  const findings=uniqueSignals(node?.ingredientFindings,row=>`${signalKey(row)}:${row.outcome}`)
  const verifiedContains=new Set(findings.filter(row=>row.outcome==='contains').map(signalKey))
  const possible=new Map()
  for(const [rows,source] of [[arr(node?.possibleAllergens),'ingredient'],[examples.length?arr(node?.exampleAllergens):[],'example']]) {
    for(const row of uniqueSignals(rows)) {
      const key=signalKey(row)
      if(verifiedContains.has(key))continue
      const prev=possible.get(key)
      possible.set(key,{...row,source:prev&&prev.source!==source?'both':source})
    }
  }
  return {actual,examples,findings,possible:[...possible.values()]}
}
function ComponentLink({node, listingId=''}) {
  const name=node.name||node.canonicalName
  const id=canonicalId(node.canonicalIngredientId)
  return id ? <Link to={ingredientAtlasHref(id,listingId)} className="group inline-flex min-w-0 items-center gap-2 rounded-sm text-[#173F35] font-semibold underline decoration-[#A7B4A4] underline-offset-4 hover:text-[#A64D2B] focus-visible:outline-2 focus-visible:outline-[#C56C42]"><span className="min-w-0 break-words">{name}</span><ArrowUpRight size={14} className="shrink-0 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden="true" /></Link> : <span className="break-words">{name}</span>
}
function ActualComponentRows({rows, listingId, depth=0}) {
  if(depth>10)return null
  return <ul className="m-0 list-none divide-y divide-[#D7DDCF] p-0">{arr(rows).map((row,i)=><li key={`${row.canonicalIngredientId||row.name}-${i}`} className="py-2.5"><ComponentLink node={row} listingId={listingId} />{arr(row.components).length>0&&<div className="mt-1.5 border-l-2 border-[#D7DDCF] pl-3"><ActualComponentRows rows={row.components} listingId={listingId} depth={depth+1} /></div>}</li>)}</ul>
}
export function IngredientCompositionContent({node,listingId='',layout='preview'}) {
  if(!hasCompositionData(node))return null
  const {actual,examples,findings,possible}=compositionDisplayData(node)
  const hasIngredients=actual.length>0||examples.length>0, hasAllergens=findings.length>0||possible.length>0
  if(!hasIngredients&&!hasAllergens)return null
  const atlas=layout==='atlas', both=hasIngredients&&hasAllergens
  const headingClass=atlas?'text-base font-semibold text-[#173F35] sm:text-lg':'text-[14px] font-semibold text-[#173F35]'
  const exampleOnly=examples.length>0
  return <div className={`min-w-0 text-[14px] leading-relaxed text-[#173F35] ${atlas?'sm:text-[15px]':''}`}>
    {actual.length>0&&node.scope==='listing'&&node.listingName&&<p className="mb-4 text-sm text-[#53635A]">Declared for {node.listingName}</p>}
    <div className={atlas&&both?'grid min-w-0 grid-cols-1 gap-5 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:gap-0':'space-y-4'}>
      {hasIngredients&&<div className={`min-w-0 ${atlas&&both?'md:pr-7':''}`}>
        <h3 className={headingClass}>{actual.length?'Declared ingredients':node.exampleReference?'Reference ingredients':'Possible ingredients'}</h3>
        {exampleOnly&&<p className="mt-1 text-sm text-[#78543C]">{node.exampleReference?`${node.exampleReference} example. `:'Example only. '}Actual formulation not confirmed.</p>}
        {actual.length>0?<div className="mt-2"><ActualComponentRows rows={actual} listingId={listingId}/></div>:<>
          <ul className={`mt-2 list-none p-0 ${atlas?'grid grid-cols-1 gap-x-5 sm:grid-cols-2':'divide-y divide-[#D7DDCF]'}`}>{examples.map((row,i)=><li key={`${row.canonicalIngredientId||row.name}-${i}`} className={`min-w-0 py-2.5 ${atlas?'border-b border-[#D7DDCF]':''}`}><ComponentLink node={row}/></li>)}</ul>
        </>}
      </div>}
      {hasAllergens&&<div className={`min-w-0 ${atlas&&both?'border-t border-[#D7DDCF] pt-5 md:border-l md:border-t-0 md:pl-7 md:pt-0':both?'border-t border-[#D7DDCF] pt-3':''}`}>
        <h3 className={headingClass}>Allergens</h3>
        <dl className="mt-2 divide-y divide-[#D7DDCF]">
          {findings.map(row=><div key={`verified:${signalKey(row)}:${row.outcome}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2.5"><dt className="font-medium">{row.name||label(row.key)}</dt><dd className="m-0 text-sm font-semibold text-[#8B482C]">{label(row.outcome)}</dd></div>)}
          {possible.map(row=><div key={`possible:${signalKey(row)}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2.5"><dt className="font-medium">{row.name||label(row.key)}</dt><dd className="m-0 text-sm text-[#78543C]">{row.source==='example'?'Possible in example':'Possible - not verified'}</dd></div>)}
        </dl>
        {findings.length>0&&<p className="mt-2 text-sm text-[#53635A]">Confirmed outcomes are ingredient-level evidence, not a complete product allergy assessment.</p>}
      </div>}
    </div>
    <div className="mt-4 border-t border-[#D7DDCF] pt-3 text-sm text-[#78543C]">
      <p>Allergen status: not fully verified.</p>
      {exampleOnly && arr(node.exampleSources).filter(source => /^https:\/\//i.test(String(source?.uri || ''))).length > 0 && <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[#53635A]">Reference: {arr(node.exampleSources).filter(source => /^https:\/\//i.test(String(source?.uri || ''))).map((source,i)=><a key={`${source.uri}-${i}`} href={source.uri} target="_blank" rel="noopener noreferrer" className="font-medium text-[#173F35] underline underline-offset-2">{source.name || 'Source'}</a>)}</p>}
    </div>
  </div>
}
// Only one persistent preview at a time. Released by its close button or unmount.
let activeIngredientPreview = null
function IngredientHoverPreview({node,reference,listingId,name}) {
  // An empty matched node is authoritative: no fabricated details button.
  // Missing or unresolved rows may discover data through the same public Atlas
  // reference, including Host listing context. Never bypass a known conflict.
  const hasLocal=hasCompositionData(node)
  const safeReference=String(reference||'').trim()
  const blocked=['id_name_conflict','ambiguous','confirmation_required','invalid'].includes(node?.matchStatus)
  const canLookup=!hasLocal&&!node?.canonicalIngredientId&&!blocked&&Boolean(safeReference&&safeReference.length<=100&&!/[\\?#\u0000-\u001f\u007f]/.test(safeReference))
  const [remote,setRemote]=useState(null), [loaded,setLoaded]=useState(false)
  const [open,setOpen]=useState(false), [position,setPosition]=useState(null)
  const lookupMarker=useRef(null), anchor=useRef(null), panel=useRef(null), closeButton=useRef(null), openTimer=useRef(null), alive=useRef(true), request=useRef(0), pending=useRef(false)
  const panelId=useId()
  const content=hasLocal?node:canLookup?remote:null
  const visible=hasCompositionData(content)
  const eligible=visible
  function dismiss(focus=false){
    clearTimeout(openTimer.current)
    if(activeIngredientPreview===panelId)activeIngredientPreview=null
    setOpen(false)
    if(focus)anchor.current?.focus({preventScroll:true})
  }
  function place(){
    const r=anchor.current?.getBoundingClientRect();if(!r)return
    const viewport=window.visualViewport, vw=viewport?.width||window.innerWidth, vh=viewport?.height||window.innerHeight
    const vx=viewport?.offsetLeft||0, vy=viewport?.offsetTop||0
    const w=Math.max(1,Math.min(360,vw-24)), maxHeight=Math.max(1,Math.min(440,vh-24))
    const down=vy+vh-r.bottom-12, up=r.top-vy-12
    // Keep the header/cross within the visible viewport even if the anchor scrolls away.
    const desiredTop=down>=maxHeight?r.bottom+6:up>=maxHeight?r.top-maxHeight-6:r.bottom+6
    const top=Math.max(vy+12,Math.min(desiredTop,vy+vh-maxHeight-12))
    setPosition({position:'fixed',left:Math.max(vx+12,Math.min(r.left,vx+vw-w-12)),top,width:w,maxHeight,zIndex:1100})
  }
  function reveal(){
    if(!visible||(activeIngredientPreview&&activeIngredientPreview!==panelId))return
    activeIngredientPreview=panelId;place();setOpen(true)
  }
  async function discover(){
    if(!canLookup||loaded||pending.current)return
    pending.current=true
    const seq=++request.current
    try{
      const result=await getIngredientKnowledge(safeReference,{listingId})
      if(!alive.current||seq!==request.current)return
      // Atlas returns composition only for an exact active catalog match. A
      // preparation-only geography reference or stale ID must not become food identity.
      const requestedId=canonicalId(safeReference)
      const matched=Boolean(result?.identity?.catalogMatched&&canonicalId(result.identity.id)&&(!requestedId||requestedId.toLowerCase()===String(result.identity.id).toLowerCase()))
      setRemote(matched?result.composition:null);setLoaded(true)
    }catch{if(alive.current&&seq===request.current)setLoaded(false)}
    finally{if(alive.current&&seq===request.current){pending.current=false}}
  }
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;request.current++;pending.current=false;clearTimeout(openTimer.current);if(activeIngredientPreview===panelId)activeIngredientPreview=null}},[])
  useEffect(()=>{
    if(!canLookup||loaded)return
    const identity=lookupMarker.current?.closest('.epantry-prep-identity')
    if(!identity)return
    // Only visible rows need a fallback request; existing matched rows never
    // request the full Atlas again. No placeholder Details button on empty rows.
    const enter=()=>discover()
    identity.addEventListener('pointerenter',enter)
    identity.addEventListener('focusin',enter)
    let observer
    if(typeof IntersectionObserver==='function'){
      observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();discover()}},{rootMargin:'100px'})
      observer.observe(identity)
    }else discover()
    return()=>{observer?.disconnect();identity.removeEventListener('pointerenter',enter);identity.removeEventListener('focusin',enter)}
  },[canLookup,safeReference,listingId,loaded])
  useEffect(()=>{
    const identity=anchor.current?.closest('.epantry-prep-identity');if(!identity||!eligible)return
    const enter=e=>{if(e.pointerType==='touch')return;clearTimeout(openTimer.current);openTimer.current=setTimeout(reveal,160)}
    // Leaving before the hover delay cancels opening, never closes an open preview.
    const leave=()=>clearTimeout(openTimer.current)
    identity.addEventListener('pointerenter',enter);identity.addEventListener('pointerleave',leave)
    if(remote&&loaded&&window.matchMedia('(hover: hover) and (pointer: fine)').matches&&identity.matches(':hover'))openTimer.current=setTimeout(reveal,160)
    return()=>{identity.removeEventListener('pointerenter',enter);identity.removeEventListener('pointerleave',leave);clearTimeout(openTimer.current)}
  },[eligible,node,reference,loaded,visible,panelId])
  useEffect(()=>{
    if(!open)return
    let frame=0
    const reposition=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(place)}
    window.addEventListener('resize',reposition);window.addEventListener('scroll',reposition,true)
    window.visualViewport?.addEventListener('resize',reposition);window.visualViewport?.addEventListener('scroll',reposition)
    return()=>{cancelAnimationFrame(frame);window.removeEventListener('resize',reposition);window.removeEventListener('scroll',reposition,true);window.visualViewport?.removeEventListener('resize',reposition);window.visualViewport?.removeEventListener('scroll',reposition)}
  },[open])
  useEffect(()=>{if(!eligible&&open){if(activeIngredientPreview===panelId)activeIngredientPreview=null;setOpen(false)}},[eligible,open,panelId])
  if(!eligible)return canLookup&&!loaded?<span ref={lookupMarker} className="hidden" aria-hidden="true"/>:null
  return <><button ref={anchor} type="button" className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#D2D9CB] bg-[#F7F6F2] px-2 py-1 text-[13px] font-medium leading-tight text-[#173F35] hover:border-[#C56C42] focus-visible:outline-2 focus-visible:outline-[#C56C42]" aria-label={`Ingredients and allergens for ${name||node?.name||'ingredient'}`} aria-expanded={open&&visible} aria-controls={open&&visible?panelId:undefined} onClick={()=>{reveal();if(activeIngredientPreview===panelId)requestAnimationFrame(()=>closeButton.current?.focus({preventScroll:true}))}}><Info size={15} aria-hidden="true"/>Details</button>
    {open&&visible&&position&&createPortal(<div ref={panel} id={panelId} role="region" aria-label={`Ingredients and allergens for ${name||content?.name||'ingredient'}`} style={position} className="overflow-y-auto overscroll-contain rounded-lg border border-[#D7DDCF] bg-[#F7F6F2] shadow-[0_12px_32px_rgba(32,36,33,0.18)]"><div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-[#D7DDCF] bg-[#E5E9DF] px-4 py-3"><div><p className="text-[15px] font-semibold text-[#173F35]">{name||content?.name}</p><p className="text-[13px] text-[#526A5F]">Ingredients &amp; allergens</p></div><button type="button" ref={closeButton} onClick={()=>dismiss(true)} className="grid h-10 w-10 shrink-0 place-items-center rounded-md border border-[#B7C5B6] bg-[#F7F6F2] text-[#173F35] hover:border-[#C56C42] hover:bg-[#D7DDCF] focus-visible:outline-2 focus-visible:outline-[#C56C42]" aria-label="Close ingredient preview"><X size={18}/></button></div><div className="p-4"><IngredientCompositionContent node={content} listingId={content?.scope==='master'?'':listingId}/></div></div>,document.body)}
  </>
}

export function CustomerIngredientReview({review, ingredients=false}) {
  if (!review) return null
  if (ingredients) return arr(review.ingredients).length ? <div className="mt-3 divide-y divide-[#D7DDCF] border-t border-[#D7DDCF]">{review.ingredients.map((node,i)=><div className="py-2" key={i}><IngredientComposition node={node} showName /></div>)}</div> : null
  const findings=arr(review.ingredientFindings), suggestions=arr(review.possibleAllergens).filter(row=>!findings.some(f=>f.key===row.key))
  return <div className="mt-3 space-y-2 border-t border-[#D7DDCF] pt-3 text-sm text-[#173F35]">
    {findings.length>0 && <><p className="font-semibold">Ingredient-level evidence</p><dl>{findings.map(row=><div key={row.key} className="flex justify-between gap-3 py-1"><dt>{row.name||label(row.key)}</dt><dd>{label(row.outcome)}</dd></div>)}</dl></>}
    {suggestions.length>0 && <p><strong>Possible allergens — not verified:</strong> {suggestions.map(row=>row.name||label(row.key)).join(', ')}.</p>}
    <p className="text-[#78543C]">Allergen status: not fully verified.</p>
  </div>
}
