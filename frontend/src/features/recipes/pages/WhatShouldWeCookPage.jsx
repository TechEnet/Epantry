import { ArrowLeft, ArrowRight, ChefHat, Search, Plus, X, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiClient } from '../../../api/apiClient'
import { getWhatShouldWeCook } from '../services/recipe.service'

const COOK_MATCH_CSS = `
  .cm-page { --cm-forest:#173F35; --cm-clay:#A54C2C; --cm-sage:#E2E9DA; --cm-paper:#F7F6F2; --cm-ink:#202421; background:var(--cm-paper); color:var(--cm-ink); }
  .cm-page * { box-sizing:border-box; }
  .cm-wrap { max-width:1280px; margin:auto; padding:16px clamp(16px,3vw,44px) 48px; }
  .cm-back { display:inline-flex; align-items:center; gap:7px; min-height:40px; color:var(--cm-forest); font-size:14px; font-weight:650; }
  .cm-heading { display:flex; align-items:center; gap:15px; padding:14px 0 22px; border-bottom:1px solid #D8D9D0; margin-bottom:24px; }
  .cm-heading-icon { flex:none; display:grid; place-items:center; width:52px; height:52px; background:#F7D9C4; color:var(--cm-clay); border-radius:50%; }
  .cm-heading h1 { margin:0; font-size:clamp(27px,3vw,36px); line-height:1.15; font-weight:750; letter-spacing:-.035em; overflow-wrap:anywhere; }
  .cm-heading p { margin:6px 0 0; font-size:15px; line-height:1.5; color:#48574B; }
  .cm-form { display:grid; grid-template-columns:minmax(0,1.12fr) minmax(0,1fr); align-items:stretch; border:1px solid #D8D9D0; border-radius:14px; overflow:hidden; background:#FFFDF9; }
  .cm-input-side,.cm-selected-side { min-width:0; padding:28px; }
  .cm-input-side { border-top:4px solid #C56C42; }
  .cm-selected-side { display:flex; flex-direction:column; background:var(--cm-sage); border-top:4px solid var(--cm-forest); border-left:1px solid #C8D1C2; }
  .cm-step { display:flex; align-items:center; gap:10px; min-width:0; }
  .cm-step-number { flex:none; display:grid; place-items:center; width:30px; height:30px; border-radius:50%; background:#F7D9C4; color:#81391F; font-size:14px; font-weight:750; }
  .cm-selected-side .cm-step-number { background:var(--cm-forest); color:white; }
  .cm-page h2 { margin:0; font-weight:730; letter-spacing:-.025em; font-size:23px; line-height:1.25; }
  .cm-label { display:block; margin:18px 0 7px; font-size:14px; font-weight:650; color:#435349; }
  .cm-search { display:flex; align-items:center; gap:10px; background:white; padding:0 13px; min-height:50px; border:1px solid #B7C1B3; border-radius:8px; color:var(--cm-forest); }
  .cm-search svg { flex:none; }
  .cm-search input { min-width:0; width:100%; flex:1; height:48px; border:0; background:transparent; outline:none; font:inherit; font-size:16px; color:var(--cm-ink); }
  .cm-search:focus-within { outline:2px solid var(--cm-forest); outline-offset:2px; }
  .cm-quick { display:flex; align-items:center; flex-wrap:wrap; gap:7px; margin-top:14px; }
  .cm-quick-label { color:#535E54; font-size:14px; margin-right:2px; }
  .cm-quick button { display:inline-flex; align-items:center; gap:5px; min-height:38px; padding:6px 11px; border:1px solid #DEC5B4; border-radius:6px; background:#FAEBDD; color:#713921; font:inherit; font-size:14px; font-weight:650; }
  .cm-quick button:hover:not(:disabled) { background:#F7D9C4; }
  .cm-quick button:disabled { opacity:.55; cursor:not-allowed; }
  .cm-options { display:grid; margin:10px 0 0; max-height:264px; overflow:auto; background:#FFF; border-radius:8px; border:1px solid #CDD5C8; }
  .cm-option { display:flex; align-items:center; justify-content:space-between; gap:12px; min-height:45px; padding:10px 13px; text-align:left; background:white; border:0; border-bottom:1px solid #E0E4DB; color:var(--cm-forest); font:inherit; font-size:15px; cursor:pointer; overflow-wrap:anywhere; }
  .cm-option:last-child { border-bottom:0; }
  .cm-option:hover:not(:disabled) { background:#E7EDE1; }
  .cm-option:disabled { color:#57665B; cursor:default; }
  .cm-option svg { flex:none; }
  .cm-muted { margin:10px 0 0; font-size:14px; color:#4A5A50; line-height:1.5; }
  .cm-selected-heading { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; }
  .cm-clear { display:inline-flex; align-items:center; gap:6px; color:#81391F; font:inherit; font-size:14px; font-weight:650; min-height:36px; }
  .cm-empty-selection { display:flex; align-items:center; gap:9px; margin:18px 0; padding:12px 0; color:#46564A; font-size:15px; border-top:1px solid #C5D0BF; border-bottom:1px solid #C5D0BF; }
  .cm-empty-selection svg { flex:none; color:var(--cm-forest); }
  .cm-chips { display:flex; flex-wrap:wrap; align-content:flex-start; gap:8px; margin:18px 0; }
  .cm-chip { display:inline-flex; align-items:center; gap:8px; max-width:100%; padding:3px 4px 3px 11px; background:#FFFDF9; border:1px solid #BFCDBA; border-radius:7px; font-size:14px; font-weight:650; color:var(--cm-forest); overflow-wrap:anywhere; }
  .cm-chip button { flex:none; display:grid; place-items:center; width:38px; height:38px; color:#81391F; border-radius:5px; }
  .cm-chip button:hover { background:#F7D9C4; }
  .cm-submit { width:100%; min-height:48px; display:flex; align-items:center; justify-content:center; gap:9px; margin-top:auto; padding:10px 15px; background:var(--cm-clay); color:#fff; font-size:16px; font-weight:700; border-radius:8px; }
  .cm-submit:not(:disabled):hover { background:#873C24; }
  .cm-submit:disabled { background:#D2D9CB; color:#526051; cursor:not-allowed; }
  .cm-error { margin:12px 0 0; padding:11px 13px; border-left:3px solid #A34431; background:#F9E5DC; color:#7C2B20; font-size:14px; line-height:1.5; }
  .cm-results { margin-top:32px; }
  .cm-results-heading { display:flex; align-items:center; justify-content:space-between; gap:10px; padding-bottom:12px; border-bottom:2px solid #C56C42; }
  .cm-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:18px; margin-top:16px; }
  .cm-result { display:flex; flex-direction:column; min-width:0; overflow:hidden; border:1px solid #CDD5C8; border-radius:10px; background:#FFFDF9; }
  .cm-photo { width:100%; aspect-ratio:16/10; object-fit:cover; display:block; background:#E9EDE2; }
  .cm-result-body { flex:1; display:flex; flex-direction:column; padding:16px; }
  .cm-result h3 { font-size:19px; line-height:1.35; font-weight:720; margin:0 0 12px; overflow-wrap:anywhere; }
  .cm-progress { height:6px; overflow:hidden; background:#E2E6DC; border-radius:5px; margin:0 0 9px; }
  .cm-progress span { display:block; height:100%; background:var(--cm-forest); }
  .cm-coverage { color:var(--cm-forest); font-size:14px; font-weight:700; }
  .cm-stats { display:flex; flex-wrap:wrap; gap:8px 14px; padding:9px 0; color:#4C594F; font-size:14px; }
  .cm-open { margin-top:auto; padding-top:10px; min-height:44px; border-top:1px solid #D7DDCF; display:flex; justify-content:space-between; align-items:center; gap:8px; color:var(--cm-forest); font-weight:700; font-size:15px; }
  .cm-empty { margin-top:16px; padding:16px; border-left:3px solid #C56C42; background:#F7D9C4; font-size:15px; line-height:1.5; }
  .cm-page button:focus-visible,.cm-page a:focus-visible { outline:2px solid var(--cm-forest); outline-offset:3px; }
  @media(max-width:800px) { .cm-form { grid-template-columns:minmax(0,1fr); } .cm-selected-side { border-left:0; border-top:1px solid #C8D1C2; } .cm-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } }
  @media(max-width:540px) { .cm-wrap { padding:4px 12px 26px; } .cm-back { min-height:40px; } .cm-heading { gap:10px; padding:8px 0 14px; margin-bottom:14px; } .cm-heading-icon { width:38px; height:38px; } .cm-heading-icon svg { width:22px; height:22px; } .cm-heading h1 { font-size:25px; } .cm-heading p { font-size:14px; margin-top:4px; } .cm-input-side,.cm-selected-side { padding:16px 13px; } .cm-page h2 { font-size:20px; } .cm-label { margin:11px 0 6px; } .cm-quick { gap:6px; margin-top:10px; } .cm-quick button { min-height:40px; } .cm-empty-selection,.cm-chips { margin:12px 0; } .cm-submit { min-height:46px; } .cm-grid { grid-template-columns:minmax(0,1fr); gap:12px; } .cm-results { margin-top:22px; } .cm-result-body { padding:14px; } }
`

function percentage(value) {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? Math.max(0, Math.min(100, Math.round(numeric * 100))) : 0
}

export default function WhatShouldWeCookPage() {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState([])
  const [lookup, setLookup] = useState({ query: '', status: 'idle', items: [] })
  const [lookupRetry, setLookupRetry] = useState(0)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const term = query.trim()

  useEffect(() => {
    if (term.length < 2) return undefined
    let current = true
    const timer = setTimeout(async () => {
      setLookup({ query: term, status: 'loading', items: [] })
      try {
        const response = await apiClient.get('/recipes/ingredient-options', { params: { search: term } })
        const items = response?.data?.data?.ingredients
        if (!Array.isArray(items)) throw new Error('Invalid ingredient list')
        if (current) setLookup({ query: term, status: 'ready', items })
      } catch {
        if (current) setLookup({ query: term, status: 'error', items: [] })
      }
    }, 300)
    return () => { current = false; clearTimeout(timer) }
  }, [term, lookupRetry])

  const options = term.length >= 2 && lookup.query === term ? lookup.items : []
  const lookupStatus = term.length < 2 ? 'idle' : lookup.query !== term ? 'loading' : lookup.status

  function selectIngredient(item) {
    if (loading || !item?.id || !item?.name) return
    setSelected(previous => previous.length >= 100 || previous.some(entry => entry.id === item.id) ? previous : [...previous, item])
    setQuery('')
    setLookup({ query: '', status: 'idle', items: [] })
    setError('')
    setData(null)
  }

  function removeIngredient(id) {
    if (loading) return
    setSelected(previous => previous.filter(item => item.id !== id))
    setData(null)
    setError('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (loading || !selected.length) return
    setLoading(true)
    setError('')
    setData(null)
    try {
      const result = await getWhatShouldWeCook(selected.map(item => item.id), 12)
      if (!Array.isArray(result?.recipes)) throw new Error('Invalid recipe results')
      setData(result)
    } catch {
      setError('Could not find recipes right now. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const recipes = data?.recipes || []

  return (
    <main className="cm-page">
      <style>{COOK_MATCH_CSS}</style>
      <div className="cm-wrap">
        <Link to="/recipes" className="cm-back"><ArrowLeft size={17} aria-hidden="true" /> Recipes</Link>
        <header className="cm-heading">
          <div className="cm-heading-icon"><ChefHat size={27} aria-hidden="true" /></div>
          <div><h1>What should we cook?</h1><p>Pick ingredients from your kitchen. Find recipes.</p></div>
        </header>
        <form className="cm-form" onSubmit={handleSubmit}>
          <section className="cm-input-side" aria-labelledby="cm-add-title">
            <div className="cm-step"><span className="cm-step-number" aria-hidden="true">1</span><h2 id="cm-add-title">Add ingredients</h2></div>
            <label className="cm-label" htmlFor="cm-search">What do you have?</label>
            <div className="cm-search">
              <Search size={19} aria-hidden="true" />
              <input id="cm-search" type="search" value={query} maxLength={100} autoComplete="off" disabled={loading || selected.length >= 100} placeholder="Search tomato, rice, chicken…" onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (options.length === 1) selectIngredient(options[0]) } }} />
            </div>
            {lookupStatus === 'idle' && <div className="cm-quick" aria-label="Example ingredient searches">
              <span className="cm-quick-label">Try:</span>
              {['Tomato', 'Onion', 'Rice', 'Potato'].map(name => <button key={name} type="button" disabled={loading || selected.length >= 100} onClick={() => setQuery(name)}><Search size={14} aria-hidden="true" />{name}</button>)}
            </div>}
            <div aria-live="polite">
              {lookupStatus === 'loading' && <p className="cm-muted">Searching ingredients…</p>}
              {lookupStatus === 'error' && <div className="cm-error">Ingredient search is unavailable. <button type="button" className="underline font-semibold" onClick={() => setLookupRetry(value => value + 1)}>Retry</button></div>}
              {lookupStatus === 'ready' && !options.length && <p className="cm-muted">No matching ingredient. Try another name.</p>}
            </div>
            {options.length > 0 && <div className="cm-options" aria-label="Matching ingredients">
              {options.map(item => <button type="button" className="cm-option" key={item.id} disabled={loading || selected.length >= 100 || selected.some(entry => entry.id === item.id)} onClick={() => selectIngredient(item)}><span>{item.name}</span>{selected.some(entry => entry.id === item.id) ? <span>Added</span> : <Plus size={18} aria-hidden="true" />}</button>)}
            </div>}
            {selected.length >= 100 && <p className="cm-muted">You can select up to 100 ingredients.</p>}
          </section>
          <section className="cm-selected-side" aria-labelledby="cm-selected-title">
            <div className="cm-selected-heading"><div className="cm-step"><span className="cm-step-number" aria-hidden="true">2</span><h2 id="cm-selected-title">Your ingredients{selected.length > 0 ? ` (${selected.length})` : ''}</h2></div>{selected.length > 0 && <button type="button" className="cm-clear" disabled={loading} onClick={() => { setSelected([]); setData(null); setError('') }}><RotateCcw size={15} aria-hidden="true" /> Clear all</button>}</div>
            {selected.length ? <div className="cm-chips">{selected.map(item => <span key={item.id} className="cm-chip">{item.name}<button type="button" aria-label={`Remove ${item.name}`} disabled={loading} onClick={() => removeIngredient(item.id)}><X size={17} aria-hidden="true" /></button></span>)}</div> : <div className="cm-empty-selection"><Plus size={18} aria-hidden="true" /><span>No ingredients added yet.</span></div>}
            <button className="cm-submit" type="submit" disabled={loading || selected.length === 0}>{loading ? 'Finding recipes…' : 'Find recipes'}<ArrowRight size={18} aria-hidden="true" /></button>
            {error && <div className="cm-error" role="alert">{error}</div>}
          </section>
        </form>
        {data && <section className="cm-results" aria-labelledby="cm-result-title">
          <div className="cm-results-heading"><h2 id="cm-result-title">Matching recipes</h2></div>
          {!recipes.length ? <p className="cm-empty">No matching recipes yet. Try adding other ingredients.</p> : <div className="cm-grid">
            {recipes.map(item => {
              const coverage = percentage(item?.matching?.coverageRatio)
              const name = item?.dish?.name || item?.recipe?.title || 'Recipe'
              const image = item?.dish?.heroImageUrl
              return <article className="cm-result" key={item?.recipe?.id || item?.dish?.id}>
                {image && <img className="cm-photo" src={image} alt={name} loading="lazy" decoding="async" />}
                <div className="cm-result-body">
                  <h3>{name}</h3>
                  <div className="cm-progress" role="progressbar" aria-label="Required ingredient matches" aria-valuemin={0} aria-valuemax={100} aria-valuenow={coverage}><span style={{ width: `${coverage}%` }} /></div>
                  <span className="cm-coverage">{coverage}% ingredient match</span>
                  <div className="cm-stats"><span>{item?.matching?.matchedIngredientCount ?? 0} matched</span><span>{item?.matching?.missingIngredientCount ?? 0} missing</span></div>
                  <Link className="cm-open" to={item?.path || `/recipes/${item?.dish?.slug}`}>Open recipe <ArrowRight size={18} aria-hidden="true" /></Link>
                </div>
              </article>
            })}
          </div>}
        </section>}
      </div>
    </main>
  )
}
