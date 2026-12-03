import { useDetailSeo, seoPath, seoDescription } from '../../seo/pageSeo'
import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Globe2, ShoppingBag, UtensilsCrossed } from 'lucide-react'
import { apiClient } from '../../../api/apiClient'
import { countryFlag } from '../utils/country.utils'
import BookmarkButton from '../../bookmarks/components/BookmarkButton'

// A live API response from an older backend may still contain the obsolete
// NCHM PDF link. Never render that URL on the customer page.
const safeReference = (input) => {
  try {
    const url = new URL(String(input || ''))
    if (url.protocol !== 'https:') return ''
    if (/(^|\.)nchm\.nic\.in$/i.test(url.hostname) && /Indian_Food_Heritage\.pdf/i.test(url.pathname)) return ''
    return url.href
  } catch {
    return ''
  }
}

// Source-grounded editorial summary: Press Information Bureau, 5 Nov 2017,
// and the Ministry of Culture, 27 Mar 2017. Both are official HTML pages.
// This also protects the UI while a cached/older API is still being served.
const INDIA_FOOD = {
  summary: 'Indian cooking changes from region to region, shaped by local crops, climate and generations of family traditions. Lentils, grains, vegetables and spices take different forms across the country. Official accounts describe the many regional versions of biryani and khichri, along with sarson da saag in Punjab, dhokla in Gujarat and dosa in southern India. Trade and cultural exchange have also influenced dishes and cooking techniques over time.',
  dishes: [
    { name: 'Sarson da saag', region: 'Punjab' },
    { name: 'Dhokla', region: 'Gujarat' },
    { name: 'Dosa', region: 'Tamil Nadu and southern India' },
    { name: 'Biryani', region: 'Regional preparations across India' },
  ],
  sources: [
    { label: 'Indian food traditions | Press Information Bureau', url: 'https://www.pib.gov.in/PressReleasePage.aspx?PRID=1508300&lang=2&reg=48' },
    { label: 'Regional cuisines | Ministry of Culture', url: 'https://www.pib.gov.in/newsite/PrintRelease.aspx?lang=2&reg=48&relid=159991' },
  ],
}

const countryKey = (value) => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

// Scoped presentation only: keeps the country discovery API and shared cards untouched.
const COUNTRY_PAGE_CSS = `
  .country-explore { --cx-clay:#C56C42; --cx-forest:#173F35; --cx-sage:#D7DDCF; --cx-porcelain:#F7F6F2; --cx-ink:#202421; --cx-line:#CBD3C4; color:var(--cx-ink); }
  .country-explore .cx-shell { max-width:1440px; margin-inline:auto; padding:22px clamp(16px,3.2vw,48px) 48px; }
  .country-explore .cx-focus:focus-visible { outline:2px solid var(--cx-forest); outline-offset:4px; }
  .country-explore .cx-back { display:inline-flex; gap:8px; align-items:center; min-height:44px; margin-bottom:16px; color:var(--cx-forest); font-size:15px; font-weight:650; }
  .country-explore .cx-back:hover { text-decoration:underline; }
  .country-explore .cx-layout { display:grid; gap:32px; min-width:0; }
  .country-explore .cx-masthead { display:grid; grid-template-columns:minmax(0,1fr) minmax(260px,36%); background:var(--cx-clay); border-radius:16px; overflow:hidden; }
  .country-explore .cx-identity { padding:32px 36px; min-width:0; align-self:center; }
  .country-explore .cx-kicker { display:flex; align-items:center; gap:8px; font-size:13px; font-weight:700; line-height:1.45; letter-spacing:.045em; }
  .country-explore .cx-country-name { display:flex; gap:15px; align-items:center; margin:18px 0 10px; min-width:0; }
  .country-explore .cx-flag { display:grid; place-items:center; background:var(--cx-porcelain); width:66px; height:58px; border-radius:9px; flex:none; font-size:35px; line-height:1; }
  .country-explore .cx-country-name h1 { font-size:clamp(36px,4.8vw,68px) !important; line-height:1.06 !important; font-weight:750 !important; color:var(--cx-ink); overflow-wrap:anywhere; margin:0; }
  .country-explore .cx-intro { font-size:16px; line-height:1.5; color:var(--cx-ink); max-width:52ch; }
  .country-explore .cx-jump { background:var(--cx-forest); color:var(--cx-porcelain); display:grid; align-content:center; padding:20px 30px; }
  .country-explore .cx-jump-link { display:grid; grid-template-columns:40px minmax(0,1fr) auto 20px; align-items:center; gap:12px; min-height:70px; font-size:16px; font-weight:600; color:var(--cx-porcelain); }
  .country-explore .cx-jump-link + .cx-jump-link { border-top:1px solid #F7F6F240; }
  .country-explore .cx-jump-link:hover { color:#F6D9CA; }
  .country-explore .cx-jump-link:focus-visible { outline:2px solid var(--cx-porcelain); outline-offset:3px; }
  .country-explore .cx-jump-icon { width:40px; height:40px; display:grid; place-items:center; border:1px solid #F7F6F250; border-radius:8px; }
  .country-explore .cx-count { font-size:29px; line-height:1; font-weight:700; font-variant-numeric:tabular-nums; }
  .country-explore .cx-culture { display:grid; grid-template-columns:minmax(220px,29%) minmax(0,1fr); border-top:2px solid var(--cx-clay); background:var(--cx-porcelain); }
  .country-explore .cx-culture-head { padding:28px 28px 28px 0; }
  .country-explore .cx-culture-body { min-width:0; padding:28px 0 28px 32px; border-left:1px solid var(--cx-line); }
  .country-explore .cx-section-number { font-size:13px; font-weight:700; color:#984422; letter-spacing:.04em; }
  .country-explore .cx-heading { font-size:clamp(25px,2.4vw,34px) !important; line-height:1.15 !important; font-weight:720 !important; letter-spacing:-.035em; color:var(--cx-forest); margin:8px 0 0; overflow-wrap:anywhere; }
  .country-explore .cx-story { font-size:17px; line-height:1.75; max-width:86ch; overflow-wrap:anywhere; }
  .country-explore .cx-sources { display:flex; flex-wrap:wrap; align-items:center; gap:10px 18px; margin-top:20px; padding-top:16px; border-top:1px solid var(--cx-line); font-size:14px; }
  .country-explore .cx-sources a { color:var(--cx-forest); text-decoration:underline; text-decoration-color:var(--cx-clay); text-underline-offset:4px; display:inline-flex; align-items:center; gap:5px; overflow-wrap:anywhere; min-width:0; }
  .country-explore .cx-regional { grid-column:1/-1; background:var(--cx-sage); padding:22px 24px; }
  .country-explore .cx-regional h3 { font-size:20px !important; line-height:1.3 !important; color:var(--cx-forest); margin:0; }
  .country-explore .cx-dishes { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr)); gap:10px 22px; margin-top:14px; }
  .country-explore .cx-dish { display:flex; align-items:baseline; gap:10px; padding:12px 0; border-top:1px solid #173F3530; }
  .country-explore .cx-collection { scroll-margin-top:110px; min-width:0; background:var(--cx-sage); padding:28px 32px 32px; border-top:3px solid var(--cx-forest); }
  .country-explore .cx-collection--grocery { background:#F1E2D8; border-top-color:var(--cx-clay); }
  .country-explore .cx-collection-head { display:flex; justify-content:space-between; align-items:flex-end; flex-wrap:wrap; gap:10px 20px; border-bottom:1px solid #173F3530; padding-bottom:18px; margin-bottom:20px; }
  .country-explore .cx-collection-count { color:var(--cx-forest); font-size:14px; font-weight:650; white-space:nowrap; }
  .country-explore .cx-grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:18px; align-items:stretch; }
  .country-explore .cx-grid--single { grid-template-columns:minmax(0,1fr); }
  .country-explore .cx-tile { position:relative; min-width:0; background:var(--cx-porcelain); border:1px solid #173F3520; border-radius:11px; transition:border-color .2s,box-shadow .2s; }
  .country-explore .cx-tile:hover { border-color:var(--cx-clay); box-shadow:0 5px 16px #173F3512; }
  .country-explore .cx-tile-link { display:flex; flex-direction:column; height:100%; min-width:0; border-radius:10px; color:var(--cx-ink); }
  .country-explore .cx-tile-media { position:relative; overflow:hidden; aspect-ratio:4/3; background:#E8EBE2; border-radius:10px 10px 0 0; }
  .country-explore .cx-tile-media img { display:block; width:100%; height:100%; object-fit:cover; transition:transform .3s; }
  .country-explore .cx-tile--grocery .cx-tile-media img { object-fit:contain; padding:10px; }
  .country-explore .cx-tile-link:hover img { transform:scale(1.035); }
  .country-explore .cx-image-placeholder { display:grid; place-items:center; height:100%; color:var(--cx-forest); }
  .country-explore .cx-tile-info { display:flex; flex-direction:column; align-items:flex-start; flex:1; min-width:0; padding:15px 16px 16px; gap:7px; }
  .country-explore .cx-caption { font-size:13px; color:#984422; font-weight:650; line-height:1.4; overflow-wrap:anywhere; }
  .country-explore .cx-tile-title { font-size:18px !important; line-height:1.35 !important; font-weight:700 !important; overflow-wrap:anywhere; margin:0; color:var(--cx-ink); }
  .country-explore .cx-tile-action { display:flex; align-items:center; gap:8px; padding-top:12px; margin-top:auto; color:var(--cx-forest); font-size:14px; font-weight:700; }
  .country-explore .cx-tile-arrow { display:grid; place-items:center; width:32px; height:32px; background:var(--cx-clay); border-radius:50%; color:var(--cx-ink); flex:none; }
  .country-explore .cx-bookmark-anchor { position:absolute; top:10px; right:10px; z-index:2; }
  .country-explore .cx-grid--single .cx-tile-link { display:grid; grid-template-columns:minmax(0,34%) minmax(0,1fr); }
  .country-explore .cx-grid--single .cx-tile-media { aspect-ratio:16/10; border-radius:10px 0 0 10px; }
  .country-explore .cx-grid--single .cx-tile-info { justify-content:center; padding:24px 54px 24px 28px; gap:12px; }
  .country-explore .cx-grid--single .cx-tile-title { font-size:clamp(22px,2.5vw,32px) !important; line-height:1.2 !important; max-width:30ch; }
  .country-explore .cx-grid--single .cx-tile-action { margin-top:0; }
  .country-explore .cx-empty { display:flex; align-items:center; gap:12px; color:var(--cx-forest); font-size:15px; line-height:1.5; padding:4px 0; }
  .country-explore .cx-empty svg { flex:none; }
  @media(max-width:1000px) { .country-explore .cx-grid:not(.cx-grid--single) { grid-template-columns:repeat(3,minmax(0,1fr)); } }
  @media(max-width:700px) {
    .country-explore .cx-shell { padding:12px 12px 24px; }
    .country-explore .cx-layout { gap:22px; }
    .country-explore .cx-back { margin-bottom:8px; }
    .country-explore .cx-masthead { grid-template-columns:minmax(0,1fr); border-radius:12px; }
    .country-explore .cx-identity { padding:22px 18px; }
    .country-explore .cx-country-name { gap:12px; margin:14px 0 8px; }
    .country-explore .cx-flag { width:52px; height:46px; font-size:29px; }
    .country-explore .cx-country-name h1 { font-size:36px !important; }
    .country-explore .cx-intro { font-size:15px; }
    .country-explore .cx-jump { grid-template-columns:repeat(2,minmax(0,1fr)); padding:9px 12px; }
    .country-explore .cx-jump-link { grid-template-columns:minmax(0,1fr) auto 14px; gap:6px; padding:0 8px; min-height:56px; font-size:14px; }
    .country-explore .cx-jump-link + .cx-jump-link { border-top:0; border-left:1px solid #F7F6F240; padding-left:12px; }
    .country-explore .cx-jump-icon { display:none; }
    .country-explore .cx-count { font-size:24px; }
    .country-explore .cx-culture { grid-template-columns:minmax(0,1fr); }
    .country-explore .cx-culture-head { padding:18px 0 12px; }
    .country-explore .cx-culture-body { border-left:0; padding:0 0 4px; }
    .country-explore .cx-story { font-size:15px; line-height:1.65; }
    .country-explore .cx-heading { font-size:25px !important; }
    .country-explore .cx-sources { margin-top:14px; padding-top:12px; }
    .country-explore .cx-regional { padding:16px; margin-top:14px; }
    .country-explore .cx-collection { padding:18px 12px 20px; }
    .country-explore .cx-collection-head { margin-bottom:14px; padding-bottom:12px; }
    .country-explore .cx-grid:not(.cx-grid--single) { grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
    .country-explore .cx-tile-info { padding:11px 10px 12px; }
    .country-explore .cx-tile-title { font-size:16px !important; }
    .country-explore .cx-grid--single .cx-tile-link { display:flex; }
    .country-explore .cx-grid--single .cx-tile-media { aspect-ratio:16/9; border-radius:10px 10px 0 0; }
    .country-explore .cx-grid--single .cx-tile-info { padding:16px; gap:8px; }
    .country-explore .cx-grid--single .cx-tile-title { font-size:22px !important; }
    .country-explore .cx-bookmark-anchor { top:6px; right:6px; }
    .country-explore .cx-tile-action { font-size:13px; gap:5px; }
    .country-explore .cx-tile-arrow { width:28px; height:28px; }
  }
  @media(prefers-reduced-motion:reduce) { .country-explore .cx-tile,.country-explore .cx-tile-media img { transition:none; } .country-explore .cx-tile-link:hover img { transform:none; } }
`

function PublicationTile({ item, type }) {
  const isRecipe = type === 'recipe'
  return (
    <article className={`cx-tile cx-tile--${type}`}>
      <Link to={item.path} className="cx-tile-link cx-focus">
        <div className="cx-tile-media">
          {item.imageUrl ? (
            <img src={item.imageUrl} alt={item.title || ''} loading="lazy" />
          ) : (
            <div className="cx-image-placeholder" aria-hidden="true">
              {isRecipe ? <UtensilsCrossed size={36} strokeWidth={1.35} /> : <ShoppingBag size={36} strokeWidth={1.35} />}
            </div>
          )}
        </div>
        <div className="cx-tile-info">
          {item.caption ? <p className="cx-caption">{item.caption}</p> : null}
          <h3 className="cx-tile-title">{item.title}</h3>
          <span className="cx-tile-action">{isRecipe ? 'View recipe' : 'View product'} <span className="cx-tile-arrow" aria-hidden="true"><ArrowUpRight size={17} /></span></span>
        </div>
      </Link>
      <div className="cx-bookmark-anchor"><BookmarkButton kind={type} slug={String(item.path || '').split('/').pop()} title={item.title} /></div>
    </article>
  )
}

function CollectionSection({ index, type, country, items }) {
  const isRecipe = type === 'recipe'
  const title = isRecipe ? `Recipes from ${country}` : `Grocery from ${country}`
  return (
    <section id={`country-${type}`} aria-labelledby={`country-${type}-title`} className={`cx-collection cx-collection--${type}`}>
      <div className="cx-collection-head">
        <div className="min-w-0">
          <p className="cx-section-number">{index} / {isRecipe ? 'Recipes' : 'Grocery'}</p>
          <h2 id={`country-${type}-title`} className="cx-heading">{title}</h2>
        </div>
        <p className="cx-collection-count">{items.length} {items.length === 1 ? 'item' : 'items'}</p>
      </div>
      {items.length ? (
        <div className={`cx-grid${items.length === 1 ? ' cx-grid--single' : ''}`}>
          {items.map((item, i) => <PublicationTile key={`${type}-${item.path}-${i}`} item={item} type={type} />)}
        </div>
      ) : (
        <div className="cx-empty">{isRecipe ? <UtensilsCrossed size={23} /> : <ShoppingBag size={23} />}<p>No {isRecipe ? 'published recipes' : 'published grocery products'} from {country} yet.</p></div>
      )}
    </section>
  )
}

export default function CountryExplorePage() {
  const { countryName } = useParams()
  const name = String(countryName || '').trim()
  const flag = useMemo(() => countryFlag(name), [name])
  const [data, setData] = useState(null)
  const [seoLoadedKey, setSeoLoadedKey] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let current = true
    setLoading(true)
    setError('')
    setData(null)
    apiClient.get(`/public/country-discovery/${encodeURIComponent(name)}`)
      .then((response) => { if (current) setData(response?.data?.data || response?.data || null) })
      .catch((cause) => { if (current) setError(cause?.response?.data?.message || 'Country information is temporarily unavailable. Try again shortly.') })
      .finally(() => { if (current) { setLoading(false); setSeoLoadedKey(name) } })
    return () => { current = false }
  }, [name])

  const title = data?.country?.name || name
  const isIndia = countryKey(title) === 'india'
  const story = isIndia ? INDIA_FOOD : data?.history
  const foods = Array.isArray(story?.dishes)
    ? story.dishes.map((dish) => typeof dish === 'string' ? { name: dish } : dish).filter((dish) => dish?.name)
    : []
  const candidateReferences = Array.isArray(story?.sources) && story.sources.length
    ? story.sources
    : story?.url ? [{ label: story?.source || 'Culinary background', url: story.url }] : []
  const references = candidateReferences
    .map((entry) => ({ label: entry?.label || 'Read source', url: safeReference(entry?.url) }))
    .filter((entry) => entry.url)
  const recipes = Array.isArray(data?.recipes) ? data.recipes : []
  const grocery = Array.isArray(data?.grocery) ? data.grocery : []
  // The API can echo arbitrary country names. Require actual published content
  // or sourced food history rather than indexing every guessed country URL.
  const seoCountryHasContent = Boolean(data?.country?.name && (data?.history?.summary || recipes.length || grocery.length))
  useDetailSeo({
    title: `${title} – Food Culture & Recipes`,
    description: seoDescription(story?.summary, `Explore food traditions, recipes and grocery products from ${title} on EPANTRY.`),
    canonical: seoPath('/explore/countries', data?.country?.name),
    status: loading || seoLoadedKey !== name ? 'pending' : error || !seoCountryHasContent ? 'unavailable' : 'ready',
  })


  return (
    <main className="country-explore min-h-screen bg-[#F7F6F2]">
      <style>{COUNTRY_PAGE_CSS}</style>
      <div className="cx-shell">
        <Link to="/recipes" className="cx-back cx-focus"><ArrowLeft size={17} /> Back to recipes</Link>

        {loading ? (
          <div role="status" aria-live="polite" className="space-y-4 py-6">
            <div className="h-20 w-full animate-pulse rounded bg-[#D7DDCF]" />
            <div className="h-56 w-full animate-pulse rounded bg-[#D7DDCF]" />
          </div>
        ) : error ? (
          <p role="alert" className="border-l-4 border-[#C56C42] bg-[#F1E2D8] p-5 text-[15px]">{error}</p>
        ) : data ? (
          <div className="cx-layout">
            <header className="cx-masthead">
              <div className="cx-identity">
                <p className="cx-kicker"><Globe2 size={17} /> Food cultures</p>
                <div className="cx-country-name">
                  {flag ? <span role="img" aria-label={`${title} flag`} className="cx-flag">{flag}</span> : null}
                  <h1>{title}</h1>
                </div>
                <p className="cx-intro">Explore the food and cooking traditions of {title}.</p>
              </div>
              <nav aria-label="Jump to country collections" className="cx-jump">
                <a href="#country-recipe" className="cx-jump-link">
                  <span className="cx-jump-icon" aria-hidden="true"><UtensilsCrossed size={21} /></span><span>Recipes</span><span className="cx-count">{recipes.length}</span><ArrowRight size={17} aria-hidden="true" />
                </a>
                <a href="#country-grocery" className="cx-jump-link">
                  <span className="cx-jump-icon" aria-hidden="true"><ShoppingBag size={21} /></span><span>Grocery</span><span className="cx-count">{grocery.length}</span><ArrowRight size={17} aria-hidden="true" />
                </a>
              </nav>
            </header>

            <section aria-labelledby="country-food-title" className="cx-culture">
              <div className="cx-culture-head">
                <p className="cx-section-number">01 / Food culture</p>
                <h2 id="country-food-title" className="cx-heading">Flavours and traditions</h2>
              </div>
              <div className="cx-culture-body">
                <p className="cx-story">{story?.summary || `A sourced culinary overview for ${title} is not available yet. Explore the published EPANTRY collections below.`}</p>
                {references.length ? (
                  <div className="cx-sources">
                    <span className="flex items-center gap-2 font-semibold text-[#173F35]"><BookOpen size={17} /> Read the sources</span>
                    {references.map((source, index) => (
                      <a key={`${source.url}-${index}`} href={source.url} target="_blank" rel="noopener noreferrer" className="cx-focus">
                        {source.label} <ArrowUpRight size={14} className="shrink-0" />
                      </a>
                    ))}
                  </div>
                ) : null}
              </div>
              {foods.length ? (
                <div className="cx-regional">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3>Regional dishes</h3>
                    <p className="text-[13px] text-[#173F35]">Examples from the sources</p>
                  </div>
                  <div className="cx-dishes">
                    {foods.map((dish, index) => (
                      <div key={`${dish.name}-${index}`} className="cx-dish">
                        <span className="cx-section-number">{String(index + 1).padStart(2, '0')}</span>
                        <div className="min-w-0 break-words">
                          <p className="text-[16px] font-semibold leading-6 text-[#173F35]">{dish.name}</p>
                          {dish.region ? <p className="mt-0.5 text-[14px] leading-5 text-[#43564A]">{dish.region}</p> : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </section>

            <CollectionSection index="02" type="recipe" country={title} items={recipes} />
            <CollectionSection index="03" type="grocery" country={title} items={grocery} />
          </div>
        ) : null}
      </div>
    </main>
  )
}
