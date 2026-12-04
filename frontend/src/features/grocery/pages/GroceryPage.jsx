import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { publicImageProps } from '../../../lib/publicMediaDelivery'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowDown,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Grid3X3,
  Leaf,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'

import EmptyState from '../../../components/common/EmptyState'
import { openAvailabilityNotifyModal } from '../../notifications/components/AvailabilityNotifyModal'
import { recordCustomerSearchDemand } from '../../search/services/search.service'
import { recordWebsiteAction } from '../../websiteAnalytics/websiteAnalytics.client'
import { apiClient } from '../../../api/apiClient'
import { getProductFoodIntelligence } from '../../foodIntelligence/services/foodIntelligence.service'

const INITIAL_BATCH = 100
const DESKTOP_REVEAL = 12
const MOBILE_REVEAL = 4
const TYPE_OPTIONS = [
  ['vegetables','Vegetables & greens'], ['fruits','Fruits'], ['herbs','Fresh herbs'], ['mushrooms','Mushrooms'],
  ['meat_poultry','Meat & poultry'], ['seafood','Fish & seafood'], ['eggs','Eggs'], ['dairy','Milk, dairy & cheese'],
  ['plant_based','Plant-based alternatives'], ['grains_rice','Rice & grains'], ['pulses_legumes','Pulses, beans & lentils'],
  ['flour_baking','Flour & baking essentials'], ['nuts_seeds','Nuts, seeds & dried fruits'], ['sugar_sweeteners','Sugar & sweeteners'],
  ['spices_condiments','Spices, sauces & condiments'], ['oils_ghee','Cooking oil & ghee'], ['pasta_noodles','Pasta & noodles'],
  ['canned_jarred','Canned & jarred food'], ['packaged_snacks','Packaged snacks'], ['packaged_food','Other packaged food'],
  ['ready_to_eat','Ready-to-eat & instant meals'], ['frozen_food','Frozen food'], ['bakery_bread','Bread & bakery'],
  ['confectionery','Chocolate & confectionery'], ['beverages','Beverages'], ['tea_coffee','Tea & coffee'], ['other_grocery','Other groceries'],
]
const CATEGORY_ALIASES = {'rice-grains':'grains_rice','spices-condiments':'spices_condiments','oils-fats':'oils_ghee','sweeteners-syrups':'sugar_sweeteners','tea-coffee':'tea_coffee','pantry-staples':'other_grocery','meat-poultry':'meat_poultry','meat-and-poultry':'meat_poultry','fish-seafood':'seafood','fish-and-seafood':'seafood','vegetables-greens':'vegetables'}
const text = (value) => String(value ?? '').trim()
const normalized = (value) => text(value).normalize('NFKC').toLowerCase().replace(/\s+/g,' ')
function realBrand(name, slug = '') {
  const value = text(name)
  return /^(?:epantry[- ]host(?:\b|[-_])|host[- ]kitchen(?:\b|[-_])|host grocery$)/i.test(value) || /^epantry-host-/i.test(slug) ? '' : value
}
function dietOf(value) {
  const key = normalized(value).replace(/[\s-]+/g,'_')
  if (['vegetarian','vegan','veg'].includes(key)) return 'veg'
  if (['non_vegetarian','nonveg','non_veg','eggitarian','eggetarian'].includes(key)) return 'nonveg'
  return ''
}
function approvedDiet(intelligence) {
  if (!intelligence || intelligence.available === false) return ''
  const diets = new Set((Array.isArray(intelligence.dietary) ? intelligence.dietary : [])
    .filter(row => row?.eligible === true || row?.status === 'eligible')
    .map(row => dietOf(row.key || row.ruleKey)).filter(Boolean))
  return diets.size === 1 ? [...diets][0] : ''
}
function priceValue(value) {
  if (value == null || text(value) === '' || typeof value === 'boolean') return null
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : null
}
const currencyFormatter = new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2,minimumFractionDigits:0})
function money(value) { return currencyFormatter.format(value) }
function quantityLabel(value, unit) {
  return value != null && text(value) !== '' && Number(value) > 0 && text(unit) ? `${value} ${unit}` : ''
}
function catalogCategory(product) {
  const slug = text(product.category?.slug)
  const direct = CATEGORY_ALIASES[slug] || slug.replace(/-/g,'_')
  if (TYPE_OPTIONS.some(([key]) => key === direct)) return direct
  const description = normalized(`${product.category?.name || ''} ${product.displayName || ''}`)
  if (/\b(chicken|poultry|mutton|beef|pork|turkey|meat)\b/.test(description)) return 'meat_poultry'
  if (/\b(seafood|fish|salmon|prawn|shrimp|tuna)\b/.test(description)) return 'seafood'
  if (/\beggs?\b/.test(description)) return 'eggs'
  return CATEGORY_ALIASES[product.browseCategorySlug] || product.browseCategorySlug || 'other_grocery'
}
function mergeGroceries(listings, products) {
  const byVersion = new Map(products.map(row => [String(row.productVersionId || row.id), row]))
  const byFamily = new Map(products.filter(row => row.family?.slug).map(row => [row.family.slug,row]))
  const covered = new Set()
  const result = []
  const seen = new Set()
  for (const row of listings) {
    if (!row.id || seen.has(row.id)) continue
    seen.add(row.id)
    const linked = byVersion.get(String(row.catalogProductVersionId || '')) || byFamily.get(`epantry-listing-${row.id}`)
    if (linked) covered.add(String(linked.productVersionId || linked.id))
    const category = row.grocerySubcategory === 'other_grocery' && text(row.grocerySubcategoryOther)
      ? `custom:${normalized(row.grocerySubcategoryOther)}` : row.grocerySubcategory || (linked ? catalogCategory(linked) : 'other_grocery')
    result.push({ key:`host:${row.id}`, title:text(row.title) || 'Grocery product', image:text(row.image) || linked?.image?.url || '',
      path:linked?.slug ? `/grocery/product/${encodeURIComponent(linked.slug)}` : `/explore/host-listings?category=grocery&item=${encodeURIComponent(row.id)}`,
      brand:realBrand(row.brandName) || (linked ? realBrand(linked.brand?.name,linked.brand?.slug) : ''),
      brandSlug:linked && realBrand(linked.brand?.name,linked.brand?.slug) && (!realBrand(row.brandName) || normalized(row.brandName) === normalized(linked.brand?.name)) ? linked.brand.slug : '',
      searchText:[row.productFamily,linked?.family?.name,linked?.variant?.name,linked?.pack?.name].filter(Boolean).join(' '),
      category, categoryLabel:category.startsWith('custom:') ? text(row.grocerySubcategoryOther) : '',
      quantity:quantityLabel(row.packQuantity,row.packUnit) || quantityLabel(linked?.netQuantity?.value,linked?.netQuantity?.unit),
      price:priceValue(row.declaredPrice), listPrice:priceValue(row.declaredListPrice), diet:dietOf(row.dietary), versionId:linked?.productVersionId || null })
  }
  for (const row of products) {
    const id = String(row.productVersionId || row.id || '')
    if (!id || !row.slug || covered.has(id) || seen.has(`catalog:${id}`) || row.category?.slug === 'epantry-ready-made-food') continue
    // Managed synthetic identities without an approved public listing must not leak into this collection.
    if (/^epantry-listing-/.test(row.family?.slug || '') || /^epantry-host-/.test(row.brand?.slug || '')) continue
    seen.add(`catalog:${id}`)
    result.push({key:`catalog:${id}`,title:text(row.displayName) || 'Grocery product',image:row.image?.url || '',path:`/grocery/product/${encodeURIComponent(row.slug)}`,
      brand:realBrand(row.brand?.name,row.brand?.slug),brandSlug:row.brand?.slug || '',searchText:[row.family?.name,row.variant?.name,row.pack?.name].filter(Boolean).join(' '),category:catalogCategory(row),quantity:quantityLabel(row.netQuantity?.value,row.netQuantity?.unit),
      price:null,listPrice:null,diet:'',versionId:id})
  }
  return result.sort((a,b) => a.title.localeCompare(b.title,'en',{numeric:true,sensitivity:'base'}) || a.key.localeCompare(b.key))
}
function DietaryMark({diet}) {
  if (!diet) return null
  const colour = diet === 'veg' ? '#16803D' : '#8B3F27'
  return <span className="egc-diet-mark" title={diet === 'veg' ? 'Vegetarian' : 'Non-vegetarian'}><svg viewBox="0 0 24 24" width="21" height="21" role="img" aria-label={diet === 'veg' ? 'Vegetarian' : 'Non-vegetarian'}><rect x="2" y="2" width="20" height="20" fill="white" stroke={colour} strokeWidth="1.8"/>{diet === 'veg' ? <circle cx="12" cy="12" r="6" fill={colour}/> : <path d="M12 5 L19 18 H5 Z" fill={colour}/>}</svg></span>
}
const GroceryTile = memo(function GroceryTile({product,diet}) {
  const discount = product.price !== null && product.listPrice !== null && product.listPrice > product.price
  return <Link to={product.path} aria-label={`View ${product.title}`} className="ep-grocery-tile egc-tile focus-ring group">
    <div className="egc-photo">
      <DietaryMark diet={diet}/>
      {product.image ? <img src={product.image} {...publicImageProps(product.image,{widths:[320,480,720],sizes:'(max-width: 767px) 48vw, (max-width: 900px) 32vw, (max-width: 1359px) 24vw, 16vw'})} alt={product.title} loading="lazy" className="egc-image"/> : <div className="egc-image-empty"><Grid3X3 size={36} aria-label="Image unavailable"/></div>}
    </div>
    <div className="egc-tile-info">
      <h3 className="ep-grocery-name">{product.title}</h3>
      <p className="egc-quantity">{product.quantity || 'Quantity not specified'}</p>
      <div className="egc-price">
        {discount && <del className="egc-list-price">{money(product.listPrice)}</del>}
        <span className="egc-selling">{product.price === null ? 'Check price' : money(product.price)}</span>
      </div>
    </div>
  </Link>
})

// Native select retains keyboard access and mobile system picker behaviour.
function AdaptiveSelect({ label, value, options, onChange, disabled = false, emptyLabel = label }) {
  return <div className="egc-select-wrap">
    <select aria-label={label} disabled={disabled} value={value} onChange={event=>onChange(event.target.value)} className="egc-select">
      <option value="">{emptyLabel}</option>
      {options.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
    <ChevronDown size={16} aria-hidden="true" className="egc-select-chevron"/>
  </div>
}

const EMPTY_GROCERY_ROWS = Object.freeze([])
async function loadGroceryCollection({ signal }) {
  const fetchPage = async page => {
    const response = await apiClient.get('/public/grocery-collection', {params:{page,limit:INITIAL_BATCH},signal})
    const data = response?.data?.data ?? response?.data
    if (!Array.isArray(data?.listings) || !Array.isArray(data?.products) || !Number.isSafeInteger(data?.pages) || data.pages < 0) throw new Error('Unable to load groceries.')
    return data
  }
  const first = await fetchPage(1)
  const listings = [...first.listings], products = [...first.products]
  // Preserve deterministic page order and avoid a serial network waterfall.
  for (let page = 2; page <= first.pages; page += 3) {
    const batch = await Promise.all(Array.from({length: Math.min(3, first.pages-page+1)}, (_, i) => fetchPage(page+i)))
    for (const data of batch) { listings.push(...data.listings); products.push(...data.products) }
  }
  return mergeGroceries(listings, products)
}

export default function GroceryPage() {
  const [searchParams] = useSearchParams()
  const initialQuery = searchParams.get('q') || ''
  const [search,setSearch] = useState(initialQuery)
  const initialCategory = searchParams.get('category') || ''
  const [categorySlug,setCategorySlug] = useState(CATEGORY_ALIASES[initialCategory] || initialCategory)
  const [brandSlug,setBrandSlug] = useState(searchParams.get('brand') || '')
  const [dietFilter,setDietFilter] = useState('')
  const [dietResults,setDietResults] = useState({})
  const [dietLoading,setDietLoading] = useState(false)
  const collection = useQuery({
    queryKey: ['public', 'grocery-collection', INITIAL_BATCH],
    queryFn: loadGroceryCollection,
    // Short-lived public browse cache only. Checkout still verifies live prices/stock.
    staleTime: 30000,
    gcTime: 5 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const rows = collection.data || EMPTY_GROCERY_ROWS
  const loading = collection.isPending && !collection.isError
  const error = collection.isError ? (collection.error?.response?.data?.message || 'Unable to load groceries. Please try again.') : ''
  // Resolve missing canonical dietary evidence via the existing public service, in small batches.
  useEffect(() => {
    if (loading || error) return undefined
    let active = true
    setDietResults({})
    const ids = [...new Set(rows.filter(row => !row.diet && row.versionId && row.key.startsWith('catalog:')).map(row => row.versionId))]
    async function resolve() {
      setDietLoading(ids.length > 0)
      for (let i=0; i<ids.length && active; i+=6) {
        const results = await Promise.all(ids.slice(i,i+6).map(async id => {
          try { return [id,approvedDiet(await getProductFoodIntelligence(id))] } catch { return [id,''] }
        }))
        if (active) setDietResults(previous => ({...previous,...Object.fromEntries(results)}))
      }
      if (active) setDietLoading(false)
    }
    resolve()
    return () => { active = false }
  },[rows,loading,error])
  const dietFor = row => row.diet || (row.key.startsWith('catalog:') ? dietResults[row.versionId] : '') || ''
  const categories = useMemo(() => {
    const options = new Map(TYPE_OPTIONS)
    rows.forEach(row => { if (row.categoryLabel) options.set(row.category,row.categoryLabel) })
    return [...options].map(([slug,name])=>({slug,name}))
  },[rows])
  const brands = useMemo(() => {
    const unique = new Map()
    rows.forEach(row => { if (row.brand && !unique.has(normalized(row.brand))) unique.set(normalized(row.brand),row.brand) })
    return [...unique].map(([slug,name])=>({slug,name})).sort((a,b)=>a.name.localeCompare(b.name))
  },[rows])
  // Existing external brand links use slugs; resolve them to the actual display brand.
  const effectiveBrand = brands.find(row => row.slug === brandSlug || row.slug.replace(/[^a-z0-9]+/g,'-') === brandSlug)?.slug || normalized(rows.find(row => row.brand && row.brandSlug === brandSlug && brandSlug)?.brand) || brandSlug
  const products = useMemo(() => rows.filter(row => {
    const selectedCategory = !categorySlug || row.category === categorySlug || (categorySlug === 'other_grocery' && row.category.startsWith('custom:'))
    const query = normalized(search)
    return selectedCategory && (!effectiveBrand || normalized(row.brand) === effectiveBrand) &&
      (!query || normalized(`${row.title} ${row.brand} ${row.quantity} ${row.searchText}`).includes(query)) &&
      (!dietFilter || (row.diet || (row.key.startsWith('catalog:') ? dietResults[row.versionId] : '')) === dietFilter)
  }),[rows,search,categorySlug,effectiveBrand,dietFilter,dietResults])

  const collectionRef = useRef(null)
  const unavailableSearchRef = useRef('')
  const [heroSearch, setHeroSearch] = useState(initialQuery)
  const [collectionQuery, setCollectionQuery] = useState(initialQuery)
  const [searchFocused, setSearchFocused] = useState(false)
  const [visibleCount, setVisibleCount] = useState(DESKTOP_REVEAL)
  const [smallViewport, setSmallViewport] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches
  ))
  const [hint, setHint] = useState('')

  const revealSize = smallViewport ? MOBILE_REVEAL : DESKTOP_REVEAL

  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)')
    const update = () => setSmallViewport(query.matches)
    update()
    query.addEventListener?.('change', update)
    return () => query.removeEventListener?.('change', update)
  }, [])

  // One card batch at a time; changing filters starts from the first batch.
  const filterSignature = `${categorySlug}\u0001${brandSlug}\u0001${dietFilter}`
  useEffect(() => { setVisibleCount(revealSize) }, [filterSignature, revealSize])

  // The collection input searches the server's real category/brand-filtered
  // catalog; it never creates made-up products or client-only fake results.
  useEffect(() => {
    if (collectionQuery.trim() === search) return undefined
    const timer = window.setTimeout(() => {
      setSearch(collectionQuery.trim())
      setVisibleCount(revealSize)
    }, 360)
    return () => window.clearTimeout(timer)
  }, [collectionQuery, search, revealSize, setSearch])

  const brandOptions = brands.map(row => ({value:row.slug,label:row.name}))
  const chosenCategory = categories.find(item => item.slug === categorySlug)
  const chosenBrand = brands.find(item => item.slug === effectiveBrand)
  const searchScope = chosenCategory?.name || (chosenBrand?.name ? `${chosenBrand.name} products` : 'groceries')

  const suggestions = useMemo(() => {
    if (chosenCategory?.name) return [
      `Explore ${chosenCategory.name.toLowerCase()}...`,
      `Find fresh ${chosenCategory.name.toLowerCase()}...`,
      `Search ${chosenCategory.name.toLowerCase()} by name...`,
    ]
    if (chosenBrand?.name) return [
      `Find ${chosenBrand.name} favourites...`,
      `Search ${chosenBrand.name} products...`,
      `Discover more from ${chosenBrand.name}...`,
    ]
    return ['Fresh fruit and vegetables...', 'Everyday pantry essentials...', 'Search groceries and brands...']
  }, [chosenCategory?.name, chosenBrand?.name])

  useEffect(() => {
    if (collectionQuery || searchFocused) { setHint(''); return undefined }
    let index = 0
    let position = 0
    let deleting = false
    let timer
    const tick = () => {
      const word = suggestions[index]
      position = deleting ? Math.max(0, position - 1) : Math.min(word.length, position + 1)
      setHint(word.slice(0, position))
      let delay = deleting ? 40 : 65
      if (!deleting && position === word.length) { deleting = true; delay = 1600 }
      if (deleting && position === 0) { deleting = false; index = (index + 1) % suggestions.length; delay = 240 }
      timer = window.setTimeout(tick, delay)
    }
    timer = window.setTimeout(tick, 250)
    return () => window.clearTimeout(timer)
  }, [suggestions, collectionQuery, searchFocused])

  useEffect(() => {
    const query = search.trim().toLowerCase()
    if (loading || collection.isFetching || error || query.length < 2 || products.length || categorySlug || brandSlug || dietFilter) {
      if (products.length || !query) unavailableSearchRef.current = ''
      return
    }
    if (unavailableSearchRef.current === query) return
    unavailableSearchRef.current = query
    openAvailabilityNotifyModal({ query, displayName: search.trim(), source: 'search' })
  }, [loading, collection.isFetching, error, search, products.length, categorySlug, brandSlug, dietFilter])

  function scrollToCollection() {
    collectionRef.current?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start',
    })
  }

  function handleHeroSearch(event) {
    event.preventDefault()
    const value = heroSearch.trim()
    if (value.length >= 2) {
      void recordCustomerSearchDemand({ query: value, surface: 'grocery' })
      recordWebsiteAction('search_submit')
    }
    setCollectionQuery(value)
    setSearch(value)
    setVisibleCount(revealSize)
    scrollToCollection()
  }

  function handleCollectionSearch(event) {
    event.preventDefault()
    const value = collectionQuery.trim()
    if (value.length >= 2) {
      void recordCustomerSearchDemand({ query: value, surface: 'grocery' })
      recordWebsiteAction('search_submit')
    }
    setSearch(value)
  }

  function chooseCategory(value) {
    if (value !== categorySlug) recordWebsiteAction('filter_apply', { filterKey: 'category' })
    setCategorySlug(value)
    setVisibleCount(revealSize)
  }

  function chooseBrand(value) {
    if (value !== brandSlug) recordWebsiteAction('filter_apply', { filterKey: 'brand' })
    setBrandSlug(value)
    setVisibleCount(revealSize)
  }

  function clearEverything() {
    setSearch(''); setCategorySlug(''); setBrandSlug(''); setDietFilter('')
    setHeroSearch('')
    setCollectionQuery('')
    setVisibleCount(revealSize)
  }

  const total = products.length
  const visibleProducts = products.slice(0,visibleCount)
  const canViewMore = visibleCount < total
  function handleViewMore() { if (!loading) setVisibleCount(count => count + revealSize) }

  return (
    <main className="min-h-screen bg-[#F7F6F2] text-[#202421]">
      {/* Match the approved Recipes 100svh hero and typography while keeping
          the existing genuine Grocery hero photograph and Grocery copy. */}
      <section
        className="relative flex h-[100svh] min-h-0 items-center overflow-hidden bg-[#F7F6F2] bg-center bg-cover bg-no-repeat"
        style={{ backgroundImage: "url('/hero/grocery.png')" }}
        aria-labelledby="grocery-page-title"
      >
        <div className="page-shell relative z-10 w-full">
          <div className="w-full max-w-[620px] border-l-[5px] border-[#173F35] bg-[#F7F6F2] px-5 py-6 text-[#202421] shadow-[0_14px_36px_rgba(32,36,33,0.15)] sm:px-8 sm:py-8 lg:px-10 lg:py-10">
            <p className="flex items-center gap-2 text-[14px] font-bold uppercase tracking-[0.14em] text-[#173F35]">
              <Leaf size={16} aria-hidden="true" /> EPANTRY Grocery
            </p>
            <h1 id="grocery-page-title" className="mt-3 text-[36px] font-semibold leading-[1.12] tracking-[-0.04em] text-[#202421] sm:text-[44px] lg:text-[56px]">
              Groceries made easier to discover.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-[#202421]">Fresh groceries, easier to find.</p>
            <form role="search" aria-label="Search groceries" onSubmit={handleHeroSearch} className="mt-6 flex min-h-[52px] w-full items-center gap-2 rounded-[14px] border border-[#DCE0CF] bg-[#F7F6F2] p-1.5 focus-within:border-[#173F35]">
              <Search size={19} className="ml-2 shrink-0 text-[#173F35]" aria-hidden="true" />
              <label htmlFor="grocery-hero-search" className="sr-only">Search groceries or brands</label>
              <input id="grocery-hero-search" type="search" value={heroSearch} onChange={(event) => setHeroSearch(event.target.value)} placeholder="Search groceries or brands" className="min-w-0 flex-1 bg-transparent px-1 text-base text-[#202421] outline-none placeholder:text-[#202421]/60" />
              <button type="submit" className="focus-ring inline-flex min-h-11 shrink-0 items-center gap-2 rounded-[11px] bg-[#173F35] px-4 text-[15px] font-semibold text-[#F7F6F2] transition hover:bg-[#202421]">
                <span className="hidden sm:inline">Search groceries</span><ArrowUpRight size={18} aria-hidden="true" />
              </button>
            </form>
          </div>
        </div>
        <button type="button" onClick={scrollToCollection} aria-label="Scroll down to explore groceries"
          className="focus-ring absolute bottom-5 right-5 z-20 inline-flex min-h-11 items-center gap-2 rounded-full border border-transparent bg-[#F7F6F2] px-3.5 py-2.5 text-[14px] font-semibold text-[#173F35] shadow-[0_6px_22px_rgba(32,36,33,0.16)] transition-colors hover:border-[#173F35] focus-visible:border-[#173F35] sm:bottom-8 sm:right-8">
          <span className="hidden sm:inline">Scroll to explore</span><ArrowDown size={17} aria-hidden="true" />
        </button>
      </section>

      <section ref={collectionRef} className="ep-grocery-collection scroll-mt-[70px]" aria-labelledby="grocery-collection-heading">
        <style>{`
          .ep-grocery-collection{--egc-clay:#C56C42;--egc-forest:#173F35;--egc-porcelain:#F7F6F2;--egc-sage:#D7DDCF;--egc-ink:#202421;--egc-line:#D7DDCF;--egc-muted:#526257;background:var(--egc-porcelain);padding:30px 0 38px}
          .ep-grocery-collection .egc-heading{display:flex;align-items:center;justify-content:space-between;gap:24px;margin-bottom:15px}
          .ep-grocery-collection .egc-eyebrow{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:700;color:#92472B;margin:0 0 5px}
          .ep-grocery-collection .egc-eyebrow:before{content:'';width:22px;height:3px;background:var(--egc-clay)}
          .ep-grocery-collection #grocery-collection-heading{margin:0!important;font-size:clamp(26px,2.5vw,36px)!important;line-height:1.15!important;font-weight:700!important;letter-spacing:-.035em;color:var(--egc-ink)}
          .ep-grocery-collection .egc-search{width:min(100%,450px);min-width:0;margin:0}
          .ep-grocery-collection .egc-search-field{display:flex;align-items:center;gap:9px;padding:0 12px;min-height:46px;background:#fff;border:1px solid #C8D0C1;border-radius:8px;color:var(--egc-forest)}
          .ep-grocery-collection .egc-search-field:focus-within{border-color:var(--egc-forest)}
          .ep-grocery-collection .egc-search-field input{flex:1;min-width:0;width:100%;min-height:44px;border:0!important;box-shadow:none!important;background:transparent!important;padding:8px 0;font-size:15px;outline:none!important;color:var(--egc-ink)}
          .ep-grocery-collection .egc-search-field svg{flex-shrink:0}
          .ep-grocery-collection .egc-search-field button{border:0;background:transparent;padding:5px;display:grid;place-items:center;color:var(--egc-forest);cursor:pointer}
          .ep-grocery-collection .egc-filterbar{display:grid;grid-template-columns:auto minmax(180px,1.2fr) minmax(145px,.85fr) minmax(225px,1fr) auto;align-items:center;gap:12px;padding:10px 14px;background:var(--egc-sage);border-top:3px solid var(--egc-clay);border-bottom:1px solid #C7D0BE}
          .ep-grocery-collection .egc-filter-title{display:flex;align-items:center;gap:8px;color:var(--egc-forest);font-size:15px!important;line-height:1.3!important;font-weight:750!important;margin:0!important;white-space:nowrap}
          .ep-grocery-collection .egc-filter-title svg{flex-shrink:0}
          .ep-grocery-collection .egc-filter-group{min-width:0;display:flex;align-items:center;gap:8px}
          .ep-grocery-collection .egc-filter-label{font-size:13px;font-weight:650;color:var(--egc-forest);white-space:nowrap}
          .ep-grocery-collection .egc-select-wrap{position:relative;min-width:0;flex:1}
          .ep-grocery-collection .egc-select{box-sizing:border-box;display:block;appearance:none;width:100%;min-width:0;min-height:42px;border:1px solid #BDC8B7;border-radius:6px;background:var(--egc-porcelain);color:var(--egc-ink);padding:8px 29px 8px 10px;font-size:14px;line-height:1.4;text-overflow:ellipsis;cursor:pointer}
          .ep-grocery-collection .egc-select:disabled{opacity:.65;cursor:wait}
          .ep-grocery-collection .egc-select-chevron{position:absolute;right:9px;top:50%;transform:translateY(-50%);pointer-events:none;color:var(--egc-forest)}
          .ep-grocery-collection .egc-diets{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2px;background:var(--egc-porcelain);border:1px solid #BDC8B7;padding:3px;border-radius:7px;min-width:0;width:100%}
          .ep-grocery-collection .egc-diets button{display:flex;align-items:center;justify-content:center;min-height:34px;padding:4px 7px;border:0;border-radius:4px;background:transparent;color:var(--egc-forest);font-size:13px;font-weight:650;white-space:nowrap;cursor:pointer}
          .ep-grocery-collection .egc-diets button[aria-pressed=true]{background:var(--egc-forest);color:#fff}
          .ep-grocery-collection .egc-reset{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-height:42px;padding:4px 6px;background:transparent;border:0;color:var(--egc-forest);font-size:13px;font-weight:700;cursor:pointer}
          .ep-grocery-collection .egc-results{min-width:0;margin-top:16px}
          .ep-grocery-collection .egc-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));grid-auto-rows:1fr;gap:16px;align-items:stretch}
          .ep-grocery-collection .egc-tile{box-sizing:border-box;min-width:0;min-height:0;display:flex;flex-direction:column;align-self:stretch;text-decoration:none;color:var(--egc-ink);background:#FBFAF7;border:1px solid #D7DDCF;border-radius:12px;overflow:hidden;padding:0;transition:border-color .2s,box-shadow .2s}
          .ep-grocery-collection .egc-photo{position:relative;aspect-ratio:1.25;flex:none;width:100%;min-width:0;min-height:0;background:#fff;border:0;border-bottom:1px solid #E5E8DF;border-radius:0;overflow:hidden;display:grid;place-items:center}
          .ep-grocery-collection .egc-image{position:absolute;inset:8px;display:block;width:calc(100% - 16px);height:calc(100% - 16px);min-height:0;object-fit:contain;transition:transform .3s}
          .ep-grocery-collection .egc-image-empty{display:grid;place-items:center;width:100%;height:100%;color:var(--egc-forest)}
          .ep-grocery-collection .egc-diet-mark{position:absolute;right:8px;top:8px;z-index:1;background:#fff;border-radius:4px;padding:3px;display:grid;place-items:center}
          .ep-grocery-collection .egc-tile-info{flex:1 0 auto;padding:11px 12px 12px;display:flex;flex-direction:column;min-width:0;min-height:0}
          .ep-grocery-collection .ep-grocery-name{display:block!important;margin:0!important;font-size:17px!important;font-weight:700!important;line-height:1.28!important;letter-spacing:-.015em;color:var(--egc-ink);height:auto!important;min-height:0!important;max-height:none!important;overflow:visible!important;text-overflow:clip!important;-webkit-line-clamp:unset!important;white-space:normal!important;overflow-wrap:anywhere!important}
          .ep-grocery-collection .egc-quantity{font-size:14px;line-height:1.4;color:var(--egc-muted);margin:5px 0 10px!important;overflow-wrap:anywhere}
          .ep-grocery-collection .egc-price{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;margin:auto 0 0;padding:9px 0 0;border-top:1px solid var(--egc-line);min-height:36px}
          .ep-grocery-collection .egc-selling{font-size:23px;line-height:1.2;font-weight:750;letter-spacing:-.025em;color:var(--egc-forest);overflow-wrap:anywhere}
          .ep-grocery-collection .egc-list-price{font-size:14px;color:var(--egc-muted);font-weight:500}
          .ep-grocery-collection .egc-skeleton{aspect-ratio:3/4;background:var(--egc-sage);border-radius:12px;animation:egc-pulse 1.4s ease-in-out infinite}
          @keyframes egc-pulse{50%{opacity:.55}}
          .ep-grocery-collection .egc-load-more{display:flex;justify-content:center;margin-top:22px}
          .ep-grocery-collection .egc-more-button{display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:44px;padding:9px 27px;background:var(--egc-clay);color:var(--egc-ink);border:0;border-radius:7px;font-size:15px;font-weight:700;cursor:pointer}
          .ep-grocery-collection .egc-more-button:hover{background:var(--egc-forest);color:#fff}
          .ep-grocery-collection .egc-empty{padding:24px;border:1px solid var(--egc-line);background:#fff;border-radius:8px}
          .ep-grocery-collection .egc-tile:focus-visible{outline:2px solid var(--egc-forest);outline-offset:3px}
          @media (hover:hover){.ep-grocery-collection .egc-tile:hover{border-color:var(--egc-clay);box-shadow:0 4px 14px rgba(32,36,33,.07)}.ep-grocery-collection .egc-tile:hover .egc-image{transform:scale(1.035)}}
          @media (max-width:1359px){.ep-grocery-collection .egc-grid{grid-template-columns:repeat(4,minmax(0,1fr))}.ep-grocery-collection .egc-filterbar{grid-template-columns:minmax(160px,1.2fr) minmax(140px,.85fr) minmax(220px,1fr) auto}.ep-grocery-collection .egc-filter-title{grid-column:1/-1}}
          @media (max-width:900px){.ep-grocery-collection .egc-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.ep-grocery-collection .egc-filterbar{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.ep-grocery-collection .egc-food-group{grid-column:1/-1}.ep-grocery-collection .egc-filter-title{grid-column:1}.ep-grocery-collection .egc-reset{grid-column:2;grid-row:1;justify-self:end;min-height:28px}.ep-grocery-collection .egc-heading{gap:14px}}
          @media (max-width:767px){
            .ep-grocery-collection{padding:16px 0 26px}
            .ep-grocery-collection .page-shell{box-sizing:border-box;width:100%;max-width:none;padding-inline:10px}
            .ep-grocery-collection .egc-heading{display:grid;grid-template-columns:minmax(0,1fr);justify-content:stretch;gap:10px;margin-bottom:10px}
            .ep-grocery-collection #grocery-collection-heading{font-size:clamp(24px,6.4vw,28px)!important}
            .ep-grocery-collection .egc-eyebrow{margin-bottom:4px}
            .ep-grocery-collection .egc-search{width:100%}
            .ep-grocery-collection .egc-search-field{box-sizing:border-box;min-height:46px;padding-inline:10px;gap:8px}
            .ep-grocery-collection .egc-search-field input{box-sizing:border-box;flex:1 1 0;width:0;min-width:0;min-height:44px;font-size:16px}
            .ep-grocery-collection .egc-filterbar{grid-template-columns:repeat(2,minmax(0,1fr));align-items:end;padding:10px;gap:8px 10px;border-top-width:3px}
            .ep-grocery-collection .egc-filter-title{grid-column:1;grid-row:1;align-self:center;min-width:0;gap:6px;font-size:14px!important;white-space:normal}
            .ep-grocery-collection .egc-filter-title svg{width:17px;height:17px}
            .ep-grocery-collection .egc-filter-group:not(.egc-food-group){display:block;min-width:0;grid-row:2}
            .ep-grocery-collection .egc-filter-group:nth-child(2){grid-column:1}
            .ep-grocery-collection .egc-filter-group:nth-child(3){grid-column:2}
            .ep-grocery-collection .egc-filter-label{display:block;margin-bottom:4px;font-size:13px;line-height:1.3}
            .ep-grocery-collection .egc-select{min-height:44px;font-size:16px;padding:7px 25px 7px 8px}
            .ep-grocery-collection .egc-select-chevron{right:7px;width:14px;height:14px}
            .ep-grocery-collection .egc-food-group{grid-column:1/-1;grid-row:3}
            .ep-grocery-collection .egc-diets{box-sizing:border-box}
            .ep-grocery-collection .egc-diets button{min-width:0;min-height:40px;padding:4px;font-size:13px}
            .ep-grocery-collection .egc-reset{grid-column:2;grid-row:1;align-self:center;justify-self:end;min-height:32px}
            .ep-grocery-collection .egc-results{margin-top:12px}
            .ep-grocery-collection .egc-grid{grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:auto;gap:10px 8px}
            .ep-grocery-collection .egc-tile{border-radius:10px;min-height:0;height:auto}
            .ep-grocery-collection .egc-photo{aspect-ratio:1.18}
            .ep-grocery-collection .egc-image{inset:5px;width:calc(100% - 10px);height:calc(100% - 10px)}
            .ep-grocery-collection .egc-diet-mark{top:5px;right:5px;padding:2px}
            .ep-grocery-collection .egc-tile-info{flex:1 1 auto;padding:9px 9px 10px;min-height:0}
            .ep-grocery-collection .ep-grocery-name{font-size:16px!important;line-height:1.3!important}
            .ep-grocery-collection .egc-quantity{font-size:13px;margin:4px 0 8px!important}
            .ep-grocery-collection .egc-price{gap:3px 6px;padding-top:7px;min-height:0}
            .ep-grocery-collection .egc-selling{font-size:20px}
            .ep-grocery-collection .egc-list-price{font-size:13px}
            .ep-grocery-collection .egc-load-more{margin-top:17px}
          }
          @media (prefers-reduced-motion:reduce){.ep-grocery-collection .egc-tile,.ep-grocery-collection .egc-image{transition:none!important;transform:none!important}.ep-grocery-collection .egc-skeleton{animation:none}}
        `}</style>
        <div className="page-shell">
          <header className="egc-heading">
            <div><p className="egc-eyebrow">EPANTRY Grocery</p><h2 id="grocery-collection-heading">Find something good.</h2></div>
                <form role="search" aria-label="Search grocery collection" onSubmit={handleCollectionSearch} className="egc-search">
                  <label className="egc-search-field">
                    <Search size={20} aria-hidden="true"/><span className="sr-only">Search {searchScope}</span>
                    <input type="search" value={collectionQuery} maxLength={150} onChange={event=>{setCollectionQuery(event.target.value);setVisibleCount(revealSize)}} onFocus={()=>setSearchFocused(true)} onBlur={()=>setSearchFocused(false)} placeholder={hint || `Search ${searchScope.toLowerCase()}...`}/>
                    {collectionQuery && <button type="button" aria-label="Clear grocery search" onClick={()=>{setCollectionQuery('');setHeroSearch('');setSearch('');setVisibleCount(revealSize)}}><X size={18}/></button>}
                  </label>
                </form>
          </header>
          <div className="egc-layout">
            <div className="egc-filterbar" role="group" aria-labelledby="grocery-filter-heading">
              <h3 id="grocery-filter-heading" className="egc-filter-title"><SlidersHorizontal size={19} aria-hidden="true"/>Explore by type</h3>
              <div className="egc-filter-group">
                <span className="egc-filter-label">Category</span>
                <AdaptiveSelect label="Category" emptyLabel="All groceries" value={categorySlug} options={categories.map(row=>({value:row.slug,label:row.name}))} onChange={chooseCategory}/>
              </div>
              <div className="egc-filter-group">
                <span className="egc-filter-label">Brand</span>
                <AdaptiveSelect label="Brand" emptyLabel="All brands" value={effectiveBrand} options={brandOptions} onChange={chooseBrand} disabled={loading}/>
              </div>
              <div className="egc-filter-group egc-food-group" role="group" aria-label="Food preference">
                <div className="egc-diets">
                  {[['','All foods'],['veg','Veg'],['nonveg','Non-Veg']].map(([value,label]) => <button key={label} type="button" className="focus-ring" aria-pressed={dietFilter===value} onClick={()=>{ if (dietFilter !== value) recordWebsiteAction('filter_apply',{filterKey:'dietary'}); setDietFilter(value); setVisibleCount(revealSize)}}>{label}</button>)}
                </div>
              </div>
              {(search || categorySlug || brandSlug || dietFilter) && <button type="button" onClick={clearEverything} className="egc-reset focus-ring" aria-label="Reset filters"><RotateCcw size={14} aria-hidden="true"/>Reset</button>}
            </div>
            <div className="egc-results">
              {error ? <div role="alert" className="egc-empty"><CircleAlert size={18} className="mr-2 inline"/>{error}<button type="button" onClick={()=>void collection.refetch()} className="ml-3 font-semibold text-[#173F35] underline">Retry</button></div> : loading ? (
                <div className="egc-grid" role="status" aria-label="Loading groceries">{Array.from({length:8},(_,index)=><div key={index} className="egc-skeleton"/>)}</div>
              ) : <>
                {dietFilter && dietLoading && <p role="status" className="mb-3 text-sm text-[#173F35]">Checking dietary information…</p>}
                {visibleProducts.length ? <div className="egc-grid" aria-live="polite">{visibleProducts.map(product=><GroceryTile key={product.key} product={product} diet={dietFor(product)}/>)}</div> : !(dietFilter && dietLoading) && <div className="egc-empty"><EmptyState title="No matching groceries" description="Try another search or filter."/></div>}
                {canViewMore && <div className="egc-load-more"><button type="button" onClick={handleViewMore} className="egc-more-button focus-ring">View all<ChevronRight size={18} aria-hidden="true"/></button></div>}
              </>}
            </div>
          </div>
        </div>
      </section>
    </main>
  )
}
