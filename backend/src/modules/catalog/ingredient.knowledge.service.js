/**
 * F2 – Public ingredient knowledge. Reuses the canonical ingredient identity,
 * approved Host listing media and the existing published Recipe lifecycle.
 * Wikimedia facts are optional, source-attributed and never treated as Host data.
 */
import { CanonicalIngredient } from './catalog.models.js'
import { HostUnifiedListingPacket } from '../hostOperations/hostUnifiedListing.models.js'
import { publicHostSlug, publicHostListingFilter, publishedHostRecord } from '../hostOperations/hostUnifiedListing.public.js'
import { Dish, RecipeIngredient, RecipeVersion } from '../recipes/recipe.models.js'
import { getPublicRecipe } from '../recipes/recipe.public.service.js'
import { ingredientKey, loadRecipeIngredientIdentities, resolveIngredientIdentity } from '../hostOperations/hostRecipeIngredientIdentity.service.js'
import { ApiError } from '../../utils/ApiError.js'

const OBJECT_ID = /^[a-f\d]{24}$/i
const ENTITY_ID = /^Q\d+$/
const DAY = 86_400_000
const MAX_TEXT = 720
const WIKIDATA_API = 'https://www.wikidata.org/w/api.php'
const WIKIPEDIA_API = 'https://en.wikipedia.org/w/api.php'
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php'
const REQUEST_MS = 3600
const USER_AGENT = process.env.EPANTRY_WIKIMEDIA_USER_AGENT || 'EPANTRYFoodDiscovery/1.0 (https://epantry.in)'
const FOOD_CONTEXT = /\b(food|ingredient|plant|fruit|vegetable|root|spice|herb|seed|grain|nut|legume|tuber|cereal|edible|crop|culinary|fish|meat|dairy|cheese|pulse|milk|egg|flour|sauce|beverage|fungus|mushroom|species)\b/i
const memo = new Map()

function safeWord(value, max = 160) {
  return String(value || '').normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max)
}
function norm(value) {
  return safeWord(value).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function readableSearchName(value) {
  // Catalog identity is unchanged. This only repairs legacy joined names
  // such as "ChickenBreast" when searching public encyclopedias.
  return safeWord(value)
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
function media(value) {
  const url = safeWord(value, 2000)
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' ? url : ''
  } catch { return '' }
}
function lookupMemo(key) {
  const record = memo.get(key)
  if (!record || record.until < Date.now()) {
    memo.delete(key)
    return undefined
  }
  return record.data
}
function cacheMemo(key, data, ttl) {
  if (memo.size >= 250) memo.delete(memo.keys().next().value)
  memo.set(key, { data, until: Date.now() + ttl })
  return data
}
async function jsonRequest(url) {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' || !['www.wikidata.org', 'en.wikipedia.org', 'commons.wikimedia.org'].includes(u.hostname)) return null
    const response = await fetch(u, {
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(REQUEST_MS),
    })
    if (!response.ok || Number(response.headers.get('content-length') || 0) > 800_000) return null
    const body = await response.text()
    return body.length <= 800_000 ? JSON.parse(body) : null
  } catch { return null }
}
async function wikidata(query) {
  const u = new URL(WIKIDATA_API)
  Object.entries({ format: 'json', ...query }).forEach(([k, v]) => u.searchParams.set(k, v))
  return jsonRequest(u)
}
function entityId(entity, property) {
  const statement = (entity?.claims?.[property] || []).find(item =>
    item.rank !== 'deprecated' && item.mainsnak?.snaktype === 'value',
  )
  const value = statement?.mainsnak?.datavalue?.value
  return value?.id || ''
}
function stringClaim(entity, property) {
  const statement = (entity?.claims?.[property] || []).find(item => item.rank !== 'deprecated')
  const value = statement?.mainsnak?.datavalue?.value
  return typeof value === 'string' ? value : ''
}
async function entities(ids) {
  const unique = [...new Set(ids.filter(id => ENTITY_ID.test(id)))].slice(0, 5)
  if (!unique.length) return {}
  const response = await wikidata({
    action: 'wbgetentities', ids: unique.join('|'), props: 'labels|descriptions|claims|aliases|sitelinks',
  })
  return response?.entities || {}
}
// Only show an image when an exact Wikidata ingredient identifies the
// Commons file and Commons explicitly provides a reusable license.
// Artist/license/source stay visible to the customer for attribution.
async function licensedCommonsImage(filename) {
  const file = safeWord(filename, 240)
  if (!file || !/\.(?:jpe?g|png|webp)$/i.test(file)) return null
  const url = new URL(COMMONS_API)
  Object.entries({
    action: 'query', format: 'json', titles: `File:${file}`,
    prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '900',
  }).forEach(([key, value]) => url.searchParams.set(key, value))
  const response = await jsonRequest(url)
  const page = Object.values(response?.query?.pages || {})[0]
  const info = page?.imageinfo?.[0]
  const license = safeWord(String(info?.extmetadata?.LicenseShortName?.value || '')
    .replace(/<[^>]*>/g, ''), 80)
  const free = /^CC BY(?:-SA)?(?:\s|$)/i.test(license) ||
    /^(?:CC0|public domain|PD-old|PD-self|PD-author)/i.test(license)
  const imageUrl = media(info?.thumburl || info?.url)
  const sourceUrl = media(info?.descriptionurl)
  if (!free || !imageUrl || !sourceUrl) return null
  const artist = safeWord(String(info?.extmetadata?.Artist?.value || '')
    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '), 160)
  return { imageUrl, license, artist, sourceUrl }
}

async function exactWikipediaArticle(name) {
  const label = readableSearchName(name)
  if (!label) return null
  const query = new URL(WIKIPEDIA_API)
  Object.entries({
    action: 'query', format: 'json', prop: 'extracts|pageprops', exintro: '1',
    explaintext: '1', redirects: '1', titles: label,
  }).forEach(([key, value]) => query.searchParams.set(key, value))
  const response = await jsonRequest(query)
  const page = Object.values(response?.query?.pages || {})[0]
  if (!page || page.missing !== undefined || !page.extract) return null
  const redirects = response?.query?.redirects || []
  const exactTitle = norm(page.title) === norm(label)
  const redirectedFromExactName = redirects.some(row => norm(row.from) === norm(label))
  if (!exactTitle && !redirectedFromExactName) return null
  const cleaned = String(page.extract).replace(/\s+/g, ' ').trim()
  return cleaned ? {
    summary: cleaned.length > MAX_TEXT
      ? `${cleaned.slice(0, MAX_TEXT).replace(/\s+\S*$/, '')}…`
      : cleaned,
    title: safeWord(page.title, 160),
    wikidataId: ENTITY_ID.test(page.pageprops?.wikibase_item || '') ? page.pageprops.wikibase_item : '',
  } : null
}

async function encyclopedia(name) {
  const searchName = readableSearchName(name)
  const key = `wiki:${norm(searchName)}`
  if (!norm(searchName)) return null
  const saved = lookupMemo(key)
  if (saved !== undefined) return saved
  const search = await wikidata({ action: 'wbsearchentities', search: searchName, language: 'en', limit: '8' })
  const candidates = (search?.search || []).filter(item =>
    (norm(item.label) === norm(searchName) || (item.aliases || []).some(alias => norm(alias) === norm(searchName))) &&
    FOOD_CONTEXT.test(item.description || ''),
  )
  // When a precise Wikidata identity is not available, use only a directly
  // matching Wikipedia article/redirect. Do not accept loose search hits.
  if (candidates.length !== 1 || !ENTITY_ID.test(candidates[0].id)) {
    const article = await exactWikipediaArticle(searchName)
    const item = article?.wikidataId
      ? (await entities([article.wikidataId]))[article.wikidataId] : null
    const image = item ? await licensedCommonsImage(stringClaim(item, 'P18')) : null
    const fallback = article ? {
      wikidataId: article.wikidataId || '', wikipediaTitle: article.title, summary: article.summary,
      aliases: [], origin: null, source: null, image,
      article: { name: 'Wikipedia', url: `https://en.wikipedia.org/wiki/${encodeURIComponent(article.title.replace(/ /g, '_'))}` },
    } : null
    return cacheMemo(key, fallback, fallback ? 7 * DAY : DAY)
  }
  const item = (await entities([candidates[0].id]))[candidates[0].id]
  if (!item) {
    const article = await exactWikipediaArticle(searchName)
    const recovered = article?.wikidataId
      ? (await entities([article.wikidataId]))[article.wikidataId] : null
    const image = recovered ? await licensedCommonsImage(stringClaim(recovered, 'P18')) : null
    return cacheMemo(key, article ? {
      wikidataId: article.wikidataId || '', wikipediaTitle: article.title, summary: article.summary,
      aliases: [], origin: null, source: null, image,
      article: { name: 'Wikipedia', url: `https://en.wikipedia.org/wiki/${encodeURIComponent(article.title.replace(/ /g, '_'))}` },
    } : null, article ? 7 * DAY : DAY)
  }
  const enwiki = item.sitelinks?.enwiki?.title || ''
  let summary = ''
  if (enwiki) {
    const u = new URL(WIKIPEDIA_API)
    Object.entries({ action: 'query', format: 'json', prop: 'extracts', exintro: '1', explaintext: '1', redirects: '1', titles: enwiki }).forEach(([k, v]) => u.searchParams.set(k, v))
    const response = await jsonRequest(u)
    const page = Object.values(response?.query?.pages || {})[0]
    if (page?.extract) {
      const cleaned = String(page.extract).replace(/\s+/g, ' ').trim()
      summary = cleaned.length > MAX_TEXT ? `${cleaned.slice(0, MAX_TEXT).replace(/\s+\S*$/, '')}…` : cleaned
    }
  }
  const countryId = entityId(item, 'P495') || entityId(item, 'P17')
  const regionId = entityId(item, 'P131')
  const places = await entities([countryId, regionId])
  const country = places[countryId]
  const region = places[regionId]
  const iso3 = stringClaim(country, 'P298').toUpperCase()
  const origin = country?.labels?.en?.value && /^[A-Z]{3}$/.test(iso3)
    ? {
        country: { name: country.labels.en.value, iso3, wikidataId: countryId },
        region: region?.labels?.en?.value ? { name: region.labels.en.value, wikidataId: regionId } : null,
      }
    : null
  const result = {
    wikidataId: candidates[0].id,
    wikipediaTitle: enwiki,
    summary,
    aliases: (item.aliases?.en || []).map(row => safeWord(row.value, 80)).filter(Boolean).slice(0, 8),
    origin,
    image: await licensedCommonsImage(stringClaim(item, 'P18')),
    source: { name: 'Wikidata', url: `https://www.wikidata.org/wiki/${candidates[0].id}` },
    article: enwiki ? { name: 'Wikipedia', url: `https://en.wikipedia.org/wiki/${encodeURIComponent(enwiki.replace(/ /g, '_'))}` } : null,
  }
  return cacheMemo(key, result, 7 * DAY)
}

async function publishedDishesForIngredient(canonicalIngredientId) {
  if (!canonicalIngredientId) return []
  const rows = await RecipeIngredient.find({ canonicalIngredientId }).select('recipeVersionId').limit(220).lean()
  const ids = [...new Set(rows.map(row => String(row.recipeVersionId)).filter(Boolean))]
  if (!ids.length) return []
  const now = new Date()
  const versions = await RecipeVersion.find({
    _id: { $in: ids }, status: 'published', effectiveFrom: { $lte: now },
    visibility: { $in: ['public', null] },
    $or: [{ effectiveTo: null }, { effectiveTo: { $gt: now } }],
  }).select('_id dishId').sort({ effectiveFrom: -1 }).limit(50).lean()
  if (!versions.length) return []
  const dishes = await Dish.find({
    _id: { $in: versions.map(v => v.dishId) }, status: 'active',
  }).select('_id slug name').lean()
  const dishMap = new Map(dishes.map(dish => [String(dish._id), dish]))
  const results = []
  const used = new Set()
  // getPublicRecipe enforces the existing published-version and chef outlet gates.
  for (const version of versions.slice(0, 30)) {
    const dish = dishMap.get(String(version.dishId))
    if (!dish || used.has(String(dish._id))) continue
    try {
      const published = await getPublicRecipe(dish.slug)
      if (String(published?.recipe?.id) !== String(version._id) || published.recipe.seoIndexable === false) continue
      used.add(String(dish._id))
      results.push({ dish: published.dish, recipe: published.recipe, path: `/recipes/${published.dish.slug}` })
      if (results.length === 8) break
    } catch { /* Never disclose unpublished or ineligible recipes. */ }
  }
  return results
}

// publicHostListingFilter owns its $and array. Append our identity gate AFTER
// building it; passing $and as extra silently discards the ingredient filter.
function scopedHostFilter(conditions) {
  const query = publicHostListingFilter({})
  query.$and.push(...conditions)
  return query
}
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function identityNames(ingredient) {
  return [ingredient?.canonicalName, ...(ingredient?.aliases || [])].filter(Boolean)
}
function identityPatterns(ingredients) {
  const words = [...new Set(ingredients.flatMap(identityNames).flatMap(name => ingredientKey(name).split(' ')).filter(word => word.length >= 2))]
  return words.map(word => new RegExp(`(?:^|[^a-z0-9])${escapeRegex(word)}(?:[^a-z0-9]|$)`, 'i'))
}
function approvedFields(conditions) {
  return { $or: [
    ...conditions.map(([path, value]) => ({ [`publishedPacket.${path}`]: value })),
    ...conditions.map(([path, value]) => ({ publishedPacket: null, [`packet.${path}`]: value })),
  ] }
}
const hostProjection = '_id title publicSlug type packet publishedPacket publishedTitle publishedType'
const recipeTypes = ['brand_recipe', 'kitchen_recipe', 'prepared_food']
function approvedTypeFilter(types) {
  return { $or: [
    { publishedType: { $in: types } },
    { 'publishedPacket.type': { $in: types } },
    { publishedPacket: null, type: { $in: types } },
  ] }
}

async function approvedHostMatches(ingredient, listingId, name) {
  if (!ingredient) {
    // Preserve the selected shared Host ingredient's own photo when there is
    // no canonical match. Never infer other recipes/products in this case.
    if (!OBJECT_ID.test(String(listingId || ''))) return { dishes: [], image: '' }
    const record = await HostUnifiedListingPacket.findOne(publicHostListingFilter({ _id: listingId })).select(hostProjection).lean()
    const row = record ? publishedHostRecord(record) : null
    const image = row?.packet?.shareRecipe === true && recipeTypes.includes(row.type)
      ? (row.packet.ingredients || []).filter(line => ingredientKey(line.name) === ingredientKey(name)).map(line => media(line.imageUrl)).find(Boolean) || ''
      : ''
    return { dishes: [], image }
  }
  const canonicalId = String(ingredient._id)
  const patterns = identityPatterns([ingredient])
  const criteria = [['ingredients.canonicalIngredientId', { $in: [canonicalId, ingredient._id] }]]
  if (patterns.length) criteria.push(['ingredients.name', { $in: patterns }])
  const query = scopedHostFilter([
    approvedTypeFilter(recipeTypes),
    approvedFields([['shareRecipe', true]]),
    approvedFields(criteria),
  ])
  const records = await HostUnifiedListingPacket.find(query).select(hostProjection).sort({ approvedAt: -1 }).lean()
  const candidates = records.map(publishedHostRecord).filter(row => recipeTypes.includes(row.type) && row.packet?.shareRecipe === true)
  // The public Host Recipe Detail resolves legacy lines at read time using
  // the active canonical catalog. Reuse that resolver instead of assuming
  // every historical approved packet persisted canonicalIngredientId.
  const lines = candidates.flatMap(row => row.packet.ingredients || [])
  const catalog = lines.length ? await loadRecipeIngredientIdentities(lines) : []
  if (!catalog.some(row => String(row._id) === canonicalId)) catalog.push(ingredient)
  const matched = candidates.flatMap(row => {
    const ingredients = (row.packet.ingredients || []).filter(line =>
      String(resolveIngredientIdentity(line, catalog)?._id || '') === canonicalId)
    return ingredients.length ? [{ row, ingredients }] : []
  })
  const imageOrder = [...matched].sort((a, b) => Number(String(b.row._id) === String(listingId)) - Number(String(a.row._id) === String(listingId)))
  const photos = imageOrder.flatMap(({ ingredients }) => ingredients)
  const image = photos.filter(line => line.imageOrigin !== 'catalog').map(line => media(line.imageUrl)).find(Boolean) ||
    photos.map(line => media(line.imageUrl)).find(Boolean) || ''
  return {
    image,
    dishes: matched.slice(0, 8).map(({ row }) => ({
      id: String(row._id), name: row.title,
      imageUrl: (row.packet.images || []).map(media).find(Boolean) || '',
      category: safeWord(row.packet.category, 60),
      path: `/recipes/${publicHostSlug(row)}`,
    })),
  }
}

// Only evidence-backed catalog places are displayed. Origin is not a
// worldwide popularity measure, and Host listings never supply this claim.
function verifiedCatalogPlace(attributes = {}) {
  const geo = attributes.origin || attributes.geography || {}
  const verified = geo.verified === true ||
    ['verified', 'approved'].includes(String(geo.evidenceState || '').toLowerCase())
  const countryName = safeWord(geo.country?.name || geo.countryName || '', 100)
  const countryCode = safeWord(geo.country?.iso3 || geo.iso3 || '', 3).toUpperCase()
  if (!verified || !countryName || !/^[A-Z]{3}$/.test(countryCode)) return null
  return {
    name: countryName,
    iso3: countryCode,
    region: safeWord(geo.region?.name || geo.regionName || '', 100),
    imageUrl: media(geo.imageUrl),
    description: 'Verified EPANTRY catalog origin',
    sourceUrl: media(geo.sourceUrl),
  }
}

// Public, source-backed production geography for common food ingredients.
// This is NOT recipe-country data, nor proof of a specific shop's supply chain.
// Only explicitly named commodities are mapped; never guess a country from a
// recipe cuisine, an unrelated product, or a fuzzy name match.
// To extend coverage, add independently verifiable producer data here or
// approve an ingredient's evidence-backed geography in the canonical catalog.
const PRODUCTION_EVIDENCE = [
  // Bell peppers are distinct from black pepper and hot chilli. Use only
  // documented growing locations, not global rankings inferred from aggregate peppers.
  {
    names: ['bell pepper', 'bell peppers', 'sweet pepper', 'sweet peppers', 'capsicum', 'green bell pepper', 'red bell pepper', 'yellow bell pepper', 'orange bell pepper', 'bell pepper (red or yellow)', 'bell pepper (capsicum)', 'shimla mirch'],
    description: 'Documented bell pepper production',
    sourceUrl: 'https://www.gob.mx/senasica/documentos/bell-pepper-ready-to-arrive-in-japan',
    places: [['Mexico', 'MEX'], ['Mexico', 'MEX', 'Sinaloa']],
  },
  {
    names: ['bell pepper', 'bell peppers', 'sweet pepper', 'sweet peppers', 'capsicum', 'green bell pepper', 'red bell pepper', 'yellow bell pepper', 'orange bell pepper', 'bell pepper (red or yellow)', 'bell pepper (capsicum)', 'shimla mirch'],
    description: 'Documented bell pepper cultivation',
    sourceUrl: 'https://ask.ifas.ufl.edu/publication/FE1146',
    places: [['United States', 'USA'], ['United States', 'USA', 'California'], ['United States', 'USA', 'Florida'], ['United States', 'USA', 'Georgia']],
  },
  {
    names: ['bell pepper', 'bell peppers', 'sweet pepper', 'sweet peppers', 'capsicum', 'green bell pepper', 'red bell pepper', 'yellow bell pepper', 'orange bell pepper', 'bell pepper (red or yellow)', 'bell pepper (capsicum)', 'shimla mirch'],
    description: 'Documented greenhouse sweet pepper cultivation',
    sourceUrl: 'https://www.alberta.ca/production-of-sweet-bell-peppers',
    places: [['Canada', 'CAN', 'Alberta']],
  },
  {
    names: ['eggplant', 'eggplants', 'aubergine', 'aubergines', 'brinjal', 'eggplant (aubergine)', 'eggplant (brinjal)'],
    description: 'Eggplant production (FAOSTAT 2024)',
    sourceUrl: 'https://growearth.farm/explore/eggplants',
    places: [['China', 'CHN'], ['India', 'IND'], ['Egypt', 'EGY'], ['Guinea', 'GIN'], ['Turkey', 'TUR']],
  },
  {
    names: ['garlic', 'fresh garlic', 'garlic bulb', 'garlic cloves'],
    description: 'Garlic crop production (FAOSTAT 2024)',
    sourceUrl: 'https://growearth.farm/explore/garlic',
    places: [['China', 'CHN'], ['India', 'IND'], ['Egypt', 'EGY'], ['Bangladesh', 'BGD'], ['South Korea', 'KOR']],
  },
  {
    names: ['salt', 'table salt', 'sea salt', 'rock salt', 'sodium chloride'],
    description: 'Documented salt production',
    sourceUrl: 'https://www.world-mining-data.info/wmd/downloads/PDF/WMD%202025.pdf#page=187',
    places: [
      ['China', 'CHN'], ['United States', 'USA'], ['India', 'IND'],
      ['Germany', 'DEU'], ['Australia', 'AUS'],
    ],
  },
  {
    names: ['salt', 'table salt', 'sea salt'],
    description: 'Major salt-producing state in India',
    sourceUrl: 'https://www.saltcomindia.gov.in/MS_ByRail.aspx',
    places: [
      ['India', 'IND', 'Gujarat'],
      ['India', 'IND', 'Tamil Nadu'],
      ['India', 'IND', 'Rajasthan'],
    ],
  },
  {
    names: ['rice', 'rice grain', 'white rice', 'brown rice', 'basmati rice', 'poha', 'flattened rice', 'thick poha', 'rice flakes'],
    description: 'Rice-producing country (source crop for rice products)',
    sourceUrl: 'https://fas.usda.gov/data/production/commodity/0422110',
    places: [['India', 'IND'], ['China', 'CHN'], ['Bangladesh', 'BGD'], ['Indonesia', 'IDN'], ['Vietnam', 'VNM']],
  },
  {
    names: ['wheat', 'wheat grain', 'wheat flour', 'whole wheat flour', 'atta', 'whole wheat atta'],
    description: 'Wheat-producing country (source crop)',
    sourceUrl: 'https://fas.usda.gov/data/production/commodity/0410000',
    places: [['China', 'CHN'], ['India', 'IND'], ['Russia', 'RUS'], ['United States', 'USA'], ['Canada', 'CAN']],
  },
  {
    names: ['potato', 'potatoes', 'aloo'],
    description: 'Documented potato-growing country',
    sourceUrl: 'https://agriculture.canada.ca/en/sector/horticulture/reports/potato-market-information-review-2024-2025',
    places: [['China', 'CHN'], ['India', 'IND'], ['Ukraine', 'UKR'], ['United States', 'USA'], ['Russia', 'RUS']],
  },
  {
    names: ['peanut', 'peanuts', 'groundnut', 'groundnuts', 'raw peanuts'],
    description: 'Documented groundnut-growing country',
    sourceUrl: 'https://onlinelibrary.wiley.com/doi/full/10.1002/fes3.70311',
    places: [['China', 'CHN'], ['India', 'IND'], ['Nigeria', 'NGA'], ['United States', 'USA'], ['Myanmar', 'MMR']],
  },
  {
    names: ['onion', 'onions', 'red onion', 'white onion', 'yellow onion'],
    description: 'Documented dry-onion growing country',
    sourceUrl: 'https://terra-cultiva.com/en/rankings/onions-and-shallots-dry-excluding-dehydrated/production/',
    places: [['India', 'IND'], ['China', 'CHN'], ['United States', 'USA'], ['Egypt', 'EGY'], ['Bangladesh', 'BGD']],
  },
  {
    names: ['tomato', 'tomatoes', 'fresh tomato', 'fresh tomatoes'],
    description: 'Documented tomato-growing country',
    sourceUrl: 'https://commodityorigins.com/commodities/tomatoes/',
    places: [['China', 'CHN'], ['India', 'IND'], ['Turkey', 'TUR'], ['United States', 'USA'], ['Egypt', 'EGY']],
  },
  {
    names: ['olive oil', 'extra virgin olive oil', 'virgin olive oil'],
    description: 'Documented olive-oil producing country',
    sourceUrl: 'https://www.internationaloliveoil.org/olive-sector-statistics-december-2025-and-forecasts/',
    places: [['Spain', 'ESP'], ['Italy', 'ITA'], ['Greece', 'GRC'], ['Tunisia', 'TUN'], ['Portugal', 'PRT']],
  },
]

function productionName(value) {
  // Keep ingredient identity intact; strip only an explicit trailing retail weight.
  return norm(readableSearchName(value).replace(/(?:\s*[-–—:]\s*|\s+)\d+(?:\.\d+)?\s*(?:kg|g|gm|grams?|ml|l|litres?|liters?)\s*$/i, ''))
}

function sourcedProductionLocations(name, aliases = []) {
  const matches = term => PRODUCTION_EVIDENCE.filter(entry => entry.names.some(value => productionName(value) === term))
  const primary = productionName(name)
  let rows = primary ? matches(primary) : []
  if (!rows.length) {
    // Do not let generic aliases (e.g. "pepper") silently mix commodities.
    const candidates = [...new Set(aliases.map(productionName).filter(term => term && !['pepper', 'peppers'].includes(term)))].map(matches).filter(group => group.length)
    if (candidates.length && candidates.every(group => group.length === candidates[0].length && group.every(entry => candidates[0].includes(entry)))) rows = candidates[0]
  }
  return rows.flatMap(entry => entry.places.map(([country, iso3, region = '']) => ({
    name: country,
    iso3,
    region,
    imageUrl: '',
    description: entry.description,
    sourceUrl: entry.sourceUrl,
  })))
}

function uniqueLocations(origin, varieties, ingredientPlace) {
  const places = []
  if (origin?.country?.name) {
    places.push({
      name: safeWord(origin.country.name, 100),
      iso3: safeWord(origin.country.iso3, 3),
      region: safeWord(origin.region?.name, 100),
      description: 'Documented ingredient origin · Wikidata',
      sourceUrl: /^Q\d+$/.test(origin.country.wikidataId || '')
        ? `https://www.wikidata.org/wiki/${origin.country.wikidataId}` : '',
      imageUrl: '',
    })
  }
  if (ingredientPlace) places.push(ingredientPlace)
  for (const variety of varieties) {
    if (variety.place) places.push(variety.place)
  }
  const seen = new Set()
  return places.filter(place => {
    const key = `${place.iso3 || norm(place.name)}:${norm(place.region)}`
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, 12)
}

function approvedProductPhoto(packet) {
  const images = (Array.isArray(packet?.images) ? packet.images : []).map(media).filter(Boolean)
  const front = (Array.isArray(packet?.imageRoles) ? packet.imageRoles : []).find(item => item.role === 'front_of_pack' && images.includes(media(item.url)))
  return media(front?.url) || images[0] || ''
}

async function approvedIngredientProducts(ingredient, varieties) {
  if (!ingredient) return []
  const identities = [ingredient, ...varieties]
  const linkedIds = identities.flatMap(row => [String(row._id), row._id])
  const listingIds = identities.map(row => String(row.attributes?.approvedGroceryIdentity?.listingId || '')).filter(id => OBJECT_ID.test(id))
  const patterns = identityPatterns(identities)
  const exactNames = new Set(identities.flatMap(identityNames).map(ingredientKey).filter(Boolean))
  const criteria = [
    ['canonicalIngredientId', { $in: linkedIds }], ['ingredientId', { $in: linkedIds }],
  ]
  if (patterns.length) criteria.push(['title', { $in: patterns }])
  const branches = approvedFields(criteria).$or
  if (patterns.length) branches.push({ publishedTitle: { $in: patterns } }, { publishedPacket: null, title: { $in: patterns } })
  if (listingIds.length) branches.push({ _id: { $in: listingIds } })
  const records = await HostUnifiedListingPacket.find(scopedHostFilter([
    approvedTypeFilter(['grocery']), { $or: branches },
  ])).select(hostProjection).sort({ approvedAt: -1 }).lean()
  // Candidate names are only a DB narrowing step. Require a direct governed
  // identity or an exact normalized title/alias (ignoring retail pack size).
  // A shared category or another ingredient in the same recipe is NOT a match.
  const ids = new Set(linkedIds.map(String))
  const rows = records.map(publishedHostRecord).filter(row => row.type === 'grocery' && (
    ids.has(String(row.packet?.canonicalIngredientId || '')) ||
    ids.has(String(row.packet?.ingredientId || '')) ||
    exactNames.has(ingredientKey(row.packet?.title || row.title))
  ))
  return rows.slice(0, 18).map(row => ({
    id: String(row._id), name: safeWord(row.title, 180),
    category: safeWord(row.packet?.grocerySubcategory || row.packet?.category, 80),
    brand: safeWord(row.packet?.brandName, 100),
    imageUrl: approvedProductPhoto(row.packet),
    path: `/grocery/product/${publicHostSlug(row)}`,
  }))
}

export async function getIngredientKnowledge(rawKey, { listingId = '' } = {}) {
  const key = safeWord(rawKey, 100)
  if (!key || key.length > 100 || /[/\\?#]/.test(key)) throw new ApiError(400, 'Invalid ingredient reference.')
  let ingredient = null
  if (OBJECT_ID.test(key)) {
    ingredient = await CanonicalIngredient.findOne({ _id: key, status: 'active' }).lean()
    if (!ingredient) throw new ApiError(404, 'Ingredient information is not available.')
  } else {
    const regex = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')
    ingredient = await CanonicalIngredient.findOne({ status: 'active', $or: [{ slug: key.toLowerCase() }, { canonicalName: regex }, { aliases: regex }] }).lean()
  }
  const name = safeWord(ingredient?.canonicalName || key, 160)
  const lookupFacts = async () => {
    const terms = [name, ...(ingredient?.aliases || [])]
      .map(readableSearchName).filter(Boolean)
    for (const term of [...new Set(terms.map(value => value.toLowerCase()))].slice(0, 4)) {
      const result = await encyclopedia(term)
      if (result) return result
    }
    return null
  }
  const [facts, relatedRecipes, hostMatches, varieties] = await Promise.all([
    lookupFacts(),
    ingredient ? publishedDishesForIngredient(ingredient._id) : Promise.resolve([]),
    approvedHostMatches(ingredient, listingId, name),
    ingredient ? CanonicalIngredient.find({ parentId: ingredient._id, status: 'active' })
      .select('_id slug canonicalName aliases attributes').sort({ canonicalName: 1 }).limit(24).lean() : Promise.resolve([]),
  ])
  const origin = facts?.origin || null
  const topProducts = await approvedIngredientProducts(ingredient, varieties)
  const relatedHostDishes = hostMatches.dishes
  const hostImage = hostMatches.image || topProducts.find(item => item.imageUrl)?.imageUrl || ''
  const varietyRows = varieties.map(row => {
    const place = verifiedCatalogPlace(row.attributes)
    return {
      id: String(row._id), name: row.canonicalName, slug: row.slug,
      imageUrl: media(row.attributes?.approvedImageUrl),
      country: place?.name || '', region: place?.region || '',
      place,
    }
  })
  // Geography must describe this INGREDIENT, not a country declared on a recipe.
  // Put documented growing/production areas first, followed by independently
  // verified origin evidence from the canonical catalog and Wikidata.
  const documentedLocations = uniqueLocations(origin, varietyRows, verifiedCatalogPlace(ingredient?.attributes))
  const sourcedLocations = sourcedProductionLocations(name, ingredient?.aliases || [])
  const seenLocations = new Set()
  const topLocations = [...sourcedLocations, ...documentedLocations].filter(place => {
    const key = `${place.iso3 || norm(place.name)}:${norm(place.region)}`
    if (seenLocations.has(key)) return false
    seenLocations.add(key)
    return true
  }).slice(0, 12)
  // Existing canonical approved media may be reused; never manufacture a photo.
  const canonicalImage = media(ingredient?.attributes?.approvedImageUrl)
  const commonsImage = facts?.image || null
  const displayImage = hostImage || canonicalImage || commonsImage?.imageUrl || ''
  return {
    identity: {
      id: ingredient ? String(ingredient._id) : null,
      name,
      displayName: readableSearchName(name) || name,
      slug: ingredient?.slug || '',
      imageUrl: displayImage,
      imageSource: hostImage ? 'Approved EPANTRY Host listing' : canonicalImage ? 'EPANTRY catalog' : commonsImage ? 'Wikimedia Commons' : '',
      imageCredit: commonsImage && displayImage === commonsImage.imageUrl ? commonsImage.artist : '',
      imageLicense: commonsImage && displayImage === commonsImage.imageUrl ? commonsImage.license : '',
      imageCreditUrl: commonsImage && displayImage === commonsImage.imageUrl ? commonsImage.sourceUrl : '',
      aliases: [...new Set([...(ingredient?.aliases || []), ...(facts?.aliases || [])].map(item => safeWord(item, 80)).filter(Boolean))].slice(0, 12),
      catalogMatched: Boolean(ingredient),
    },
    overview: facts?.summary || '',
    origin, map: null,
    topLocations,
    varieties: varietyRows.map(({ place, ...publicVariety }) => publicVariety),
    topProducts,
    relatedRecipes,
    relatedHostDishes,
    sources: [facts?.source, facts?.article].filter(Boolean),
    dataNotice: 'Top Locations shows sourced ingredient production or verified origin evidence, not recipe countries or a claim about the supply chain of any specific product.',
  }
}
