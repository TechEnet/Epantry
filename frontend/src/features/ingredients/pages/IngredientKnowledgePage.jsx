import { IngredientCompositionContent, hasCompositionData } from '../../foodIntelligence/components/CustomerIngredientReview'
import { useDetailSeo, seoPath, seoDescription } from '../../seo/pageSeo'
import { useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowUpRight, BookOpen, ChevronDown, ChevronLeft, ChevronRight,
  Globe2, Leaf, MapPin, Search, ShoppingBag, SlidersHorizontal, Sprout,
} from 'lucide-react'
import { getIngredientKnowledge } from '../services/ingredientKnowledge.service'
import { countryFlag } from '../../countries/utils/country.utils'
import BookmarkButton from '../../bookmarks/components/BookmarkButton'

const C = {
  ink: '#173F35',
  body: '#394F45',
  muted: '#607268',
  clay: '#C56C42',
  line: '#D6DED3',
  cream: '#F7F6F2',
}

// Explicit text colours on interactive elements protect the Atlas from global
// anchor/button styles. The original API, links and filter states are unchanged.
function FilterTab({ selected, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      style={{ color: selected ? C.ink : C.body, WebkitTextFillColor: selected ? C.ink : C.body }}
      className={`inline-flex min-h-10 items-center justify-center rounded-full border px-4 py-2 text-[14px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#173F35] ${selected ? 'border-[#C56C42] bg-[#EED5C7]' : 'border-[#D7DDCF] bg-transparent hover:border-[#C56C42] hover:bg-[#F7F6F2]'}`}
    >
      {children}
    </button>
  )
}

function SectionHeading({ index, eyebrow, title, count, note, end, tone = 'clay' }) {
  const forest = tone === 'forest'
  return (
    <div className={`atlas-section-heading flex flex-wrap items-center justify-between gap-3 border-b border-[#D7DDCF] px-3 py-4 sm:px-5 sm:py-5 ${forest ? 'bg-[#E5E9DF]' : 'bg-[#EFE2D8]'}`}>
      <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
        <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-[7px] bg-[#C56C42] text-[17px] font-bold tabular-nums text-[#202421] sm:h-12 sm:w-12 sm:text-[20px]">{String(index).padStart(2, '0')}</span>
        <div className="min-w-0">
          <div className="text-[13px] font-semibold leading-5 text-[#173F35]">{eyebrow}</div>
          <h2 className="mt-0.5 break-words font-bold leading-[1.15] tracking-[-.035em]" style={{ color: C.ink, WebkitTextFillColor: C.ink }}>{title}</h2>
          {note ? <p className="mt-2 max-w-[70ch] text-[15px] leading-[1.55] text-[#394F45]">{note}</p> : null}
        </div>
      </div>
      {typeof count === 'number' && count > 0 ? <span className="shrink-0 text-[14px] font-semibold tabular-nums text-[#173F35]">{count} {count === 1 ? 'item' : 'items'}</span> : null}
      {end}
    </div>
  )
}

function MediaFrame({ imageUrl, alt, icon: Icon = Leaf, tone = 'sage' }) {
  const background = tone === 'blue' ? 'bg-[#F7F6F2]' : tone === 'peach' ? 'bg-[#F6E2D3]' : 'bg-[#D7DDCF]'
  return (
    <div className={`relative aspect-[4/3] w-full overflow-hidden rounded-[10px] ${background}`}>
      {imageUrl ? (
        <img src={imageUrl} alt={alt} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04] motion-reduce:transition-none" />
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center text-[#436E60]">
          <Icon size={30} strokeWidth={1.5} aria-hidden="true" />
          <span className="line-clamp-2 text-[15px] font-semibold text-[#254E42]">{alt}</span>
        </div>
      )}
    </div>
  )
}

function LocationTile({ place }) {
  const flag = countryFlag(place.name) || (/^[A-Z]{2}$/.test(place.iso3 || '') ? String.fromCodePoint(...[...place.iso3].map(c => 127397 + c.charCodeAt(0))) : '') || ({
    TUR: '🇹🇷', MMR: '🇲🇲', MEX: '🇲🇽', CAN: '🇨🇦', USA: '🇺🇸', CHN: '🇨🇳', IND: '🇮🇳', EGY: '🇪🇬', GIN: '🇬🇳', BGD: '🇧🇩', KOR: '🇰🇷',
  }[place.iso3] || '')
  const Tile = place.sourceUrl ? 'a' : 'article'
  return (
    <Tile href={place.sourceUrl || undefined} target={place.sourceUrl ? '_blank' : undefined} rel={place.sourceUrl ? 'noopener noreferrer' : undefined}
      className={`group flex min-w-0 flex-col gap-3 border border-[#D7DDCF] bg-[#F7F6F2] p-3 sm:p-4 ${place.sourceUrl ? 'hover:border-[#C56C42] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#173F35]' : ''}`}>
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-md bg-[#E5E9DF] text-[31px] leading-none" aria-hidden="true">{flag || (place.imageUrl ? <img src={place.imageUrl} alt="" className="h-full w-full object-cover" /> : <Globe2 size={24} />)}</span>
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-[17px] font-bold leading-tight text-[#173F35]">{place.name}</h3>
          {place.region ? <p className="mt-1 break-words text-[14px] text-[#526A5F]">{place.region}</p> : null}
        </div>
        {place.sourceUrl ? <ArrowUpRight size={17} className="shrink-0 text-[#173F35]" aria-hidden="true" /> : null}
      </div>
      {place.description ? <p className="break-words text-[14px] leading-snug text-[#526358]">{place.description}</p> : null}
      {place.sourceUrl ? <span className="mt-auto text-[13px] font-semibold text-[#173F35] underline decoration-[#C56C42] underline-offset-4">Source</span> : null}
    </Tile>
  )
}

function VarietyTile({ item, number }) {
  return (
    <Link to={`/ingredients/${encodeURIComponent(item.id || item.slug)}`} className="group block min-w-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#173F35]">
      <div className="relative">
        <MediaFrame imageUrl={item.imageUrl} alt={item.name} icon={Sprout} />
        <span className="absolute left-2 top-2 grid h-8 min-w-8 place-items-center rounded-md bg-[#F7F6F1] px-1 text-[13px] font-bold text-[#173F35]">{number}</span>
        <span className="absolute bottom-2 right-2 grid h-8 w-8 place-items-center rounded-full bg-[#F7F6F2] text-[#202421]"><ArrowUpRight size={16} aria-hidden="true" /></span>
      </div>
      <h3 className="mt-0.5 text-[17px] font-bold leading-[1.3] text-[#173F35] group-hover:underline group-hover:underline-offset-2">{item.name}</h3>
      {item.country ? <p className="mt-1 flex items-start gap-1.5 text-[14px] leading-5 text-[#586F63]"><MapPin size={14} className="mt-0.5 shrink-0" aria-hidden="true" />{item.country}{item.region ? ` · ${item.region}` : ''}</p> : null}
    </Link>
  )
}

// Match the two-column mobile grid and four-column desktop grid.
function useCollectionBatchSize() {
  const [size, setSize] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches ? 4 : 8)
  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)')
    const sync = () => setSize(media.matches ? 4 : 8)
    sync()
    if (media.addEventListener) media.addEventListener('change', sync)
    else media.addListener(sync)
    return () => {
      if (media.removeEventListener) media.removeEventListener('change', sync)
      else media.removeListener(sync)
    }
  }, [])
  return size
}

function CollectionMore({ visible, total, onMore, label }) {
  if (visible >= total) return null
  return (
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-[#D7DDCF] pb-5">
      <span aria-live="polite" className="text-[14px] font-medium text-[#526358]">{visible} of {total} {label}</span>
      <button type="button" onClick={onMore} style={{ color: '#F7F6F2', WebkitTextFillColor: '#F7F6F2' }} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-[#173F35] bg-[#173F35] px-5 py-2 text-[15px] font-bold transition-colors hover:bg-[#285448] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#173F35] sm:w-auto">
        View all <ChevronDown size={18} aria-hidden="true" />
      </button>
    </div>
  )
}

function CollectionTile({ href, name, imageUrl, kind, details, featured = false }) {
  const isProduct = kind === 'grocery'
  const Icon = isProduct ? ShoppingBag : Leaf
  return (
    <article className={`atlas-item relative min-w-0 ${isProduct ? 'overflow-hidden rounded-[8px] border border-[#D7DDCF] bg-[#F7F6F2]' : 'overflow-hidden border border-[#D7DDCF] bg-[#E5E9DF] rounded-[8px]'} ${featured ? 'atlas-featured-dish' : ''}`}>
      <Link to={href} className={`group flex h-full min-w-0 flex-col focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#173F35] ${featured ? 'md:grid md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]' : ''}`}>
        <div className={`relative overflow-hidden ${featured ? 'aspect-[16/10] md:aspect-[5/3]' : isProduct ? 'aspect-[5/4]' : 'aspect-[4/3]'} ${isProduct ? 'bg-white' : 'bg-[#D7DDCF]'}`}>
          {imageUrl ? (
            <img src={imageUrl} alt={name} loading="lazy" className={`h-full w-full transition-transform duration-300 group-hover:scale-[1.035] motion-reduce:transition-none ${isProduct ? 'object-contain p-2 sm:p-4' : 'object-cover'}`} />
          ) : <div className="grid h-full place-items-center text-[#173F35]"><Icon size={34} strokeWidth={1.5} aria-hidden="true" /></div>}
        </div>
        <div className={`flex min-w-0 flex-1 flex-col ${featured ? 'justify-center gap-3 p-4 pr-12 sm:p-7 sm:pr-14' : isProduct ? 'gap-1.5 p-3 sm:p-4' : 'gap-2 p-3 sm:p-4'}`}>
          <h3 className={`break-words font-bold leading-[1.35] text-[#202421] [overflow-wrap:anywhere] ${featured ? 'text-[21px] sm:text-[30px]' : 'text-[16px] sm:text-[19px]'}`}>{name}</h3>
          <div className="mt-auto flex min-w-0 items-center justify-between gap-2">
            {details ? <div className="min-w-0 break-words text-[13px] font-medium leading-snug text-[#526358] sm:text-[14px]">{details}</div> : <span />}
            <span className={`grid shrink-0 place-items-center rounded-full border border-[#173F35]/25 text-[#173F35] transition-colors group-hover:bg-[#173F35] group-hover:text-[#F7F6F2] ${featured ? 'h-11 w-11' : 'h-8 w-8'}`} aria-hidden="true"><ArrowUpRight size={featured ? 20 : 16} /></span>
          </div>
        </div>
      </Link>
      <div className="absolute right-2 top-2 z-10"><BookmarkButton kind={kind} slug={String(href || '').split('/').pop()} title={name} /></div>
    </article>
  )
}

function ProductTile({ item }) {
  return <CollectionTile href={item.path} name={item.name} imageUrl={item.imageUrl} kind="grocery" details={item.category ? String(item.category).replaceAll('_', ' ') : null} />
}

function DishTile({ item, isHost, featured = false }) {
  const dish = item?.dish || {}
  const recipe = item?.recipe || {}
  const name = isHost ? item.name : dish.name || recipe.title || 'Recipe'
  const href = isHost ? item.path : item?.path || `/recipes/${encodeURIComponent(dish.slug || '')}`
  const imageUrl = isHost ? item.imageUrl : dish.heroImageUrl
  const time = isHost ? 0 : Number(recipe.preparationTimeMinutes || 0) + Number(recipe.cookingTimeMinutes || 0)
  const details = [!isHost ? dish.course : '', !isHost ? dish.cuisine : '', time > 0 ? `${time} min` : ''].filter(Boolean).join(' · ')
  return <CollectionTile href={href} name={name} imageUrl={imageUrl} kind="recipe" details={details} featured={featured} />
}

export default function IngredientKnowledgePage() {
  const { ref } = useParams()
  const [query] = useSearchParams()
  const listingId = query.get('listing') || ''
  const [data, setData] = useState(null)
  const [seoLoadedKey, setSeoLoadedKey] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [locationIndex, setLocationIndex] = useState(0)
  const [locationView, setLocationView] = useState('countries')
  const [varietySearch, setVarietySearch] = useState('')
  const [varietySort, setVarietySort] = useState('catalog')
  const [dishFilter, setDishFilter] = useState('all')
  const [productPages, setProductPages] = useState(1)
  const [dishPages, setDishPages] = useState(1)
  const batchSize = useCollectionBatchSize()

  useEffect(() => {
    let alive = true
    setData(null)
    setError('')
    setLoading(true)
    setLocationIndex(0)
    setLocationView('countries')
    setVarietySearch('')
    setVarietySort('catalog')
    setDishFilter('all')
    setProductPages(1)
    setDishPages(1)
    getIngredientKnowledge(ref, { listingId })
      .then(result => { if (alive) setData(result) })
      .catch(cause => { if (alive) setError(cause?.response?.data?.message || cause?.message || 'Ingredient details are unavailable.') })
      .finally(() => { if (alive) { setLoading(false); setSeoLoadedKey(JSON.stringify([ref, listingId])) } })
    return () => { alive = false }
  }, [ref, listingId])

  const ingredient = data?.identity || {}
  const name = ingredient.displayName || ingredient.name || 'Ingredient'
  const geographyReference = data?.geographyReference
  useDetailSeo({
    title: `${name} – Ingredient Atlas`,
    description: seoDescription(data?.overview, `Explore ${name}, related recipes and ingredient information on EPANTRY.`),
    canonical: seoPath('/ingredients', ingredient.slug),
    status: loading || seoLoadedKey !== JSON.stringify([ref, listingId]) ? 'pending' : error || !ingredient.catalogMatched || !ingredient.slug ? 'unavailable' : 'ready',
  })

  const locations = Array.isArray(data?.topLocations) ? data.topLocations : []
  const varieties = Array.isArray(data?.varieties) ? data.varieties : []
  const products = Array.isArray(data?.topProducts) ? data.topProducts : []
  const relatedRecipes = Array.isArray(data?.relatedRecipes) ? data.relatedRecipes : []
  const relatedHostDishes = Array.isArray(data?.relatedHostDishes) ? data.relatedHostDishes : []

  const dishes = useMemo(() => [
    ...relatedRecipes.map(item => ({ item, type: 'recipe', name: item?.dish?.name || item?.recipe?.title || '' })),
    ...relatedHostDishes.map(item => ({ item, type: 'host', name: item?.name || '' })),
  ], [relatedRecipes, relatedHostDishes])
  const filteredDishes = useMemo(() => dishes.filter(item => dishFilter === 'all' || item.type === dishFilter), [dishes, dishFilter])
  const visibleProducts = products.slice(0, productPages * batchSize)
  const visibleDishes = filteredDishes.slice(0, dishPages * batchSize)
  const filteredVarieties = useMemo(() => {
    const rows = varieties.filter(item => item.name?.toLowerCase().includes(varietySearch.toLowerCase().trim()))
    return varietySort === 'az' ? [...rows].sort((a, b) => a.name.localeCompare(b.name)) : rows
  }, [varieties, varietySearch, varietySort])

  const countryLocations = [...locations.reduce((map, place) => {
    const key = place.iso3 || place.name
    if (!map.has(key) || (!place.region && map.get(key).region)) map.set(key, place)
    return map
  }, new Map()).values()]
  const regionLocations = locations.filter(place => Boolean(place.region))
  const locationRows = locationView === 'regions' ? regionLocations : countryLocations.map(place => ({ ...place, region: '' }))
  const visibleLocations = locationRows.slice(locationIndex, locationIndex + 5)
  const sources = (data?.sources || []).filter(source => Boolean(source?.url))
  const composition = data?.composition
  const showComposition = hasCompositionData(composition)
  const showMarketplace = products.length > 0 || ingredient.catalogMatched === true
  let sectionCounter = 0
  const indexes = {
    composition: showComposition ? ++sectionCounter : null,
    locations: ++sectionCounter,
    varieties: varieties.length ? ++sectionCounter : null,
    products: showMarketplace ? ++sectionCounter : null,
    dishes: ++sectionCounter,
  }

  return (
    <main className="ingredient-atlas-v2 min-h-screen bg-[#F7F6F2] text-[#202421]">
      <style>{`
        .ingredient-atlas-v2 .atlas-title { font-size: clamp(32px, 4.2vw, 54px) !important; line-height: 1.08 !important; font-weight: 750; }
        .ingredient-atlas-v2 .atlas-section-heading h2 { font-size: clamp(22px, 2.2vw, 30px) !important; line-height: 1.2 !important; font-weight: 700; }
        .ingredient-atlas-v2 .atlas-item h3 { font-size: 18px !important; line-height: 1.35 !important; font-weight: 650; text-wrap: wrap; }
        .ingredient-atlas-v2 .atlas-featured-dish h3 { font-size: 28px !important; line-height: 1.22 !important; }

        @media (max-width: 767px) {
          .ingredient-atlas-v2 .atlas-title { font-size: clamp(23px, 6vw, 34px) !important; overflow-wrap: anywhere; }
          .ingredient-atlas-v2 .atlas-item h3 { font-size: 16px !important; }
          .ingredient-atlas-v2 .atlas-featured-dish h3 { font-size: 22px !important; }
        }
      `}</style>
      <div className="page-shell max-w-[1400px] pb-10 pt-3 sm:pt-6">

        {loading ? (
          <div className="mt-6 space-y-5" role="status" aria-label="Loading ingredient information">
            <div className="h-44 animate-pulse rounded-[14px] bg-[#E6EEE4]" />
            <div className="h-40 animate-pulse rounded-[14px] bg-[#F4E6DD]" />
          </div>
        ) : error ? (
          <section role="alert" className="mt-7 border-l-4 border-[#B65637] bg-[#FFE4D7] p-5">
            <h1 className="text-[26px] font-bold text-[#173F35]">Ingredient unavailable</h1>
            <p className="mt-2 text-[15px] leading-6 text-[#394F45]">{error}</p>
          </section>
        ) : data ? (
          <>
            {/* Warm-neutral editorial hero; keeps the existing real ingredient image and sources. */}
            <header className="overflow-hidden border border-[#D7DDCF] bg-[#F7F6F2]">
              <div className={`grid ${ingredient.imageUrl ? 'grid-cols-[minmax(0,1fr)_minmax(96px,30%)] md:grid-cols-[minmax(0,1fr)_minmax(0,32%)]' : ''}`}>
                <div className="min-w-0 flex flex-col">
                  <div className={`border-l-[6px] border-[#C56C42] bg-[#E5E9DF] px-4 py-5 sm:px-8 sm:py-7 ${!data.overview && !sources.length ? 'flex flex-1 flex-col justify-center' : ''}`}>
                  <p className="inline-flex items-center gap-2 text-[13px] font-bold text-[#173F35]">
                    <Sprout size={17} aria-hidden="true" />Ingredient Atlas
                  </p>
                  <h1 className="atlas-title mt-2 break-words text-[34px] font-bold leading-[1.08] tracking-[-.045em] text-[#173F35] sm:text-[52px]">{name}</h1>{geographyReference?.id && geographyReference.id !== ingredient.id && <p className="mt-2 text-sm text-[#53635A]">Production and overview reference: {geographyReference.name}</p>}
                  {ingredient.aliases?.length ? <p className="mt-2 text-[14px] leading-5 text-[#394F45]">Also known as {ingredient.aliases.slice(0, 5).join(' · ')}</p> : null}
                  </div>
                  {data.overview || sources.length ? <div className="flex flex-1 flex-col justify-center px-5 py-5 sm:px-8 sm:py-7">
                  {data.overview ? (
                    <p className="max-w-[76ch] text-[16px] leading-[1.65] text-[#394F45]">{data.overview}</p>
                  ) : null}
                  {sources.length ? (
                    <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-[#E1E8DE] pt-4">
                      <span className="text-[13px] font-semibold text-[#5E7266]">Read more</span>
                      {sources.map(source => (
                        <a
                          key={source.url}
                          href={source.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ color: C.ink, WebkitTextFillColor: C.ink }}
                          className="inline-flex items-center gap-1.5 text-[14px] font-bold underline decoration-[#CC8E74] underline-offset-4 hover:decoration-2"
                        >
                          <BookOpen size={15} aria-hidden="true" />
                          {source.name || (source.url?.includes('wikipedia.org') ? 'Wikipedia' : source.url?.includes('wikidata.org') ? 'Wikidata' : 'Reference')}
                          <ArrowUpRight size={14} aria-hidden="true" />
                        </a>
                      ))}
                    </div>
                  ) : null}
                  </div> : null}
                </div>
                {ingredient.imageUrl ? (
                  <figure className="flex min-w-0 flex-col border-l border-[#D7DDCF] bg-white">
                    <div className="relative min-h-[140px] flex-1 overflow-hidden bg-white md:min-h-[210px]">
                      <img src={ingredient.imageUrl} alt={name} className="absolute inset-0 h-full w-full object-contain p-2 sm:p-4" />
                    </div>
                    {((ingredient.imageSource && !/^Approved EPANTRY Host listing$/i.test(ingredient.imageSource.trim())) || ingredient.imageCredit || ingredient.imageCreditUrl) ? (
                    <figcaption className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-[13px] leading-5 text-[#394F45]">
                      <span>{[ingredient.imageSource && !/^Approved EPANTRY Host listing$/i.test(ingredient.imageSource.trim()) ? ingredient.imageSource : '', ingredient.imageCredit].filter(Boolean).join(' · ')}</span>
                      {ingredient.imageCreditUrl ? <a href={ingredient.imageCreditUrl} target="_blank" rel="noopener noreferrer" style={{ color: C.ink }} className="inline-flex items-center gap-1 font-semibold underline underline-offset-2">{ingredient.imageLicense || 'Image credit'} <ArrowUpRight size={13} aria-hidden="true" /></a> : null}
                    </figcaption>
                    ) : null}
                  </figure>
                ) : null}
              </div>
              {!ingredient.catalogMatched ? <div className="border-t border-[#E6D1C4] bg-[#FFF0E5] px-5 py-3 text-[14px] text-[#805844] sm:px-8">No catalog match yet.</div> : null}
            </header>

            {showComposition && (
              <section className="mt-7 overflow-hidden border border-[#D7DDCF] sm:mt-9" aria-label="Ingredients and allergens">
                <SectionHeading index={indexes.composition} eyebrow="What's inside" title="Ingredients & allergens" />
                <div className="bg-[#F7F6F2] px-4 py-5 sm:px-7 sm:py-6">
                  <IngredientCompositionContent node={composition} layout="atlas" listingId={composition.scope==='listing'?composition.listingId:''} />
                </div>
              </section>
            )}

            {/* Only independently sourced ingredient production or origin locations appear here. */}
            <section className="mt-7 overflow-hidden border border-[#D7DDCF] sm:mt-9" aria-label="Ingredient geography and dishes">
                <SectionHeading
                  index={indexes.locations}
                  eyebrow="Where it grows or is produced"
                  title="Top Locations"
                  tone="forest"
                  count={locationRows.length}
                  end={locationRows.length > 5 ? (
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={() => setLocationIndex(index => Math.max(0, index - 1))} disabled={locationIndex === 0} className="grid h-10 w-10 place-items-center rounded-full border border-[#B8CDD0] bg-white text-[#173F35] disabled:opacity-40" aria-label="Previous locations"><ChevronLeft size={18} /></button>
                      <button type="button" onClick={() => setLocationIndex(index => Math.min(locationRows.length - 5, index + 1))} disabled={locationIndex >= locationRows.length - 5} className="grid h-10 w-10 place-items-center rounded-full border border-[#B8CDD0] bg-white text-[#173F35] disabled:opacity-40" aria-label="Next locations"><ChevronRight size={18} /></button>
                    </div>
                  ) : null}
                />
                <div className="bg-[#F7F6F2] px-4 py-3 sm:px-6 sm:py-4">
                {locations.length ? (
                  <>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <FilterTab selected={locationView === 'countries'} onClick={() => { setLocationView('countries'); setLocationIndex(0) }}>Countries ({countryLocations.length})</FilterTab>
                      {regionLocations.length > 0 ? <FilterTab selected={locationView === 'regions'} onClick={() => { setLocationView('regions'); setLocationIndex(0) }}>Regions ({regionLocations.length})</FilterTab> : null}
                    </div>
                    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                      {visibleLocations.map(place => <LocationTile key={`${place.name}-${place.region || ''}`} place={place}  />)}
                    </div>
                  </>
                ) : (
                  <p className="flex items-center gap-2 text-[15px] leading-6 text-[#526A5F]">
                    <MapPin size={18} className="shrink-0 text-[#173F35]" aria-hidden="true" /> Production locations are not available yet.
                  </p>
                )}
                </div>
              </section>


            {varieties.length ? (
              <section className="mt-7 overflow-hidden border border-[#D7DDCF] sm:mt-9" aria-label="Ingredient types">
                <SectionHeading index={indexes.varieties} eyebrow="Ingredient varieties" title={`${name} Types & Varieties`} count={varieties.length} />
                <div className="px-4 pb-5 sm:px-6 sm:pb-6">
                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <label className="relative min-w-[190px] flex-1 sm:max-w-xs">
                    <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#637568]" aria-hidden="true" />
                    <input type="search" value={varietySearch} onChange={event => setVarietySearch(event.target.value)} placeholder="Find a variety" aria-label="Find an ingredient variety" className="h-11 w-full rounded-[10px] border border-[#D6CDC2] bg-white pl-10 pr-3 text-[15px] text-[#173F35] outline-none focus:border-[#B65637]" />
                  </label>
                  <div className="flex flex-wrap items-center gap-2"><SlidersHorizontal size={18} className="text-[#6F7B6D]" aria-hidden="true" /><FilterTab selected={varietySort === 'catalog'} onClick={() => setVarietySort('catalog')}>Catalog</FilterTab><FilterTab selected={varietySort === 'az'} onClick={() => setVarietySort('az')}>A–Z</FilterTab></div>
                </div>
                {filteredVarieties.length ? (
                  <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-3 lg:grid-cols-4">{filteredVarieties.map((item, index) => <VarietyTile key={item.id} item={item} number={index + 1} />)}</div>
                ) : <p className="mt-5 border-l-[3px] border-[#C9876B] bg-white px-4 py-3 text-[15px] text-[#475E51]">No varieties match this search.</p>}
                </div>
              </section>
            ) : null}

            {showMarketplace ? (
              <section className="mt-7 sm:mt-9" aria-label="Ingredient products">
                <SectionHeading index={indexes.products} eyebrow="EPANTRY marketplace" title={`${name} Products`} count={products.length} />
                {products.length ? <div className="mt-5 grid grid-cols-2 gap-x-3 gap-y-6 md:grid-cols-4 md:gap-x-6 md:gap-y-8">{visibleProducts.map(item => <ProductTile key={item.id} item={item} />)}</div> : <p className="mt-4 border-l-[3px] border-[#C56C42] bg-[#F7F6F2] px-4 py-3 text-[15px] text-[#526A5F]">No marketplace products available yet.</p>}
                <CollectionMore visible={visibleProducts.length} total={products.length} onMore={() => setProductPages(current => current + 1)} label="products" />
              </section>
            ) : null}

            {/* All published dishes and Host dish paths remain clickable; no invented rankings. */}
            <section className="mt-7 sm:mt-9" aria-label="Dishes with ingredient">
              <SectionHeading index={indexes.dishes} eyebrow="Cook with it" title={`Dishes with ${name}`} count={dishes.length} tone="forest" />
              {dishes.length ? (
                <>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {[
                      ['all', `All (${dishes.length})`],
                      ['recipe', `Recipes (${relatedRecipes.length})`],
                      ['host', `Host dishes (${relatedHostDishes.length})`],
                    ].filter(([value]) => value === 'all' || (value === 'recipe' ? relatedRecipes.length > 0 : relatedHostDishes.length > 0)).map(([value, label]) => (
                      <FilterTab key={value} selected={dishFilter === value} onClick={() => { setDishFilter(value); setDishPages(1) }}>{label}</FilterTab>
                    ))}
                  </div>
                  <div className={filteredDishes.length === 1 ? "mt-5 grid grid-cols-1 md:max-w-[920px]" : "mt-5 grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-5"}>
                    {visibleDishes.map(({ item, type }) => (
                      <DishTile key={type === 'host' ? `host-${item.id}` : `recipe-${item.recipe?.id || item.dish?.id}`} item={item} isHost={type === 'host'} featured={filteredDishes.length === 1} />
                    ))}
                  </div>
                  <CollectionMore visible={visibleDishes.length} total={filteredDishes.length} onMore={() => setDishPages(current => current + 1)} label="dishes" />
                </>
              ) : (
                <p className="mt-5 border-l-[3px] border-[#7BA28B] bg-[#F7FCF7] px-4 py-3 text-[15px] text-[#4B6556]">No dishes available yet.</p>
              )}
            </section>
            <p className="mt-6 border-t border-[#D6DED3] pt-4 text-[13px] leading-5 text-[#68786D]">Information is based on linked EPANTRY records and cited public references.</p>
          </>
        ) : null}
      </div>
    </main>
  )
}
