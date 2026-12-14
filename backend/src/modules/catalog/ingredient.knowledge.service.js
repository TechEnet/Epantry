/**
 * F2 – Public ingredient knowledge. Reuses the canonical ingredient identity,
 * approved Host listing media and the existing published Recipe lifecycle.
 * Wikimedia facts are optional, source-attributed and never treated as Host data.
 */
import { ingredientIntelligenceKey } from '../foodIntelligence/ingredientIntelligence.service.js'
import { atlasRoot, readMasterIngredientComposition, readCustomerIngredientReview, selectContextComposition } from '../foodIntelligence/ingredientCustomer.service.js'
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
    action: 'query', format: 'json', prop: 'extracts|pageprops|pageimages', piprop: 'name', pilicense: 'free', exintro: '1',
    explaintext: '1', redirects: '1', titles: label,
  }).forEach(([key, value]) => query.searchParams.set(key, value))
  const response = await jsonRequest(query)
  const page = Object.values(response?.query?.pages || {})[0]
  if (!page || page.missing !== undefined || page.pageprops?.disambiguation !== undefined || !page.extract) return null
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
    imageFile: safeWord(page.pageimage, 240),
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
    const image = article ? await licensedCommonsImage(stringClaim(item, 'P18') || article.imageFile) : null
    const fallback = article ? {
      wikidataId: article.wikidataId || '', wikipediaTitle: article.title, summary: article.summary,
      aliases: [], origin: null, source: null, image,
      article: { name: 'Wikipedia', url: `https://en.wikipedia.org/wiki/${encodeURIComponent(article.title.replace(/ /g, '_'))}` },
    } : null
    return cacheMemo(key, fallback, fallback ? 7 * DAY : 60_000)
  }
  const item = (await entities([candidates[0].id]))[candidates[0].id]
  if (!item) {
    const article = await exactWikipediaArticle(searchName)
    const recovered = article?.wikidataId
      ? (await entities([article.wikidataId]))[article.wikidataId] : null
    const image = article ? await licensedCommonsImage(stringClaim(recovered, 'P18') || article.imageFile) : null
    return cacheMemo(key, article ? {
      wikidataId: article.wikidataId || '', wikipediaTitle: article.title, summary: article.summary,
      aliases: [], origin: null, source: null, image,
      article: { name: 'Wikipedia', url: `https://en.wikipedia.org/wiki/${encodeURIComponent(article.title.replace(/ /g, '_'))}` },
    } : null, article ? 7 * DAY : 60_000)
  }
  const enwiki = item.sitelinks?.enwiki?.title || ''
  let summary = '', articleImage = ''
  if (enwiki) {
    const u = new URL(WIKIPEDIA_API)
    Object.entries({ action: 'query', format: 'json', prop: 'extracts|pageprops|pageimages', piprop: 'name', pilicense: 'free', exintro: '1', explaintext: '1', redirects: '1', titles: enwiki }).forEach(([k, v]) => u.searchParams.set(k, v))
    const response = await jsonRequest(u)
    const page = Object.values(response?.query?.pages || {})[0]
    if (page?.extract && page.pageprops?.disambiguation === undefined) {
      articleImage = safeWord(page.pageimage,240)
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
    image: await licensedCommonsImage(stringClaim(item, 'P18') || articleImage),
    source: { name: 'Wikidata', url: `https://www.wikidata.org/wiki/${candidates[0].id}` },
    article: enwiki ? { name: 'Wikipedia', url: `https://en.wikipedia.org/wiki/${encodeURIComponent(enwiki.replace(/ /g, '_'))}` } : null,
  }
  return cacheMemo(key, result, result.summary ? 7 * DAY : 60_000)
}

async function publishedDishesForIngredient(canonicalIngredientId) {
  if (!canonicalIngredientId) return []
  const idsToMatch = Array.isArray(canonicalIngredientId) ? canonicalIngredientId : [canonicalIngredientId]
  const rows = await RecipeIngredient.find({ canonicalIngredientId: {$in:idsToMatch} }).select('recipeVersionId').limit(220).lean()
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

// Read-only lookup: exact Unicode-normalized name, alias or slug only.
// Conflicting names never select the first database row arbitrarily.
export function findAtlasIdentity(rawKey, rows) {
  const key = ingredientIntelligenceKey(rawKey)
  if (!key) return null
  const matches = rows.filter(row => row.status === 'active' &&
    [row.slug, ...identityNames(row)].some(label => ingredientIntelligenceKey(label) === key))
  return matches.length === 1 ? matches[0] : null
}

// A declared text match is a recipe-discovery link, NOT a canonical food,
// purchase, or allergen mapping. This also preserves legacy unlinked recipes.
export function declaredAtlasNameMatches(line, names) {
  const key = ingredientIntelligenceKey(line?.name)
  return Boolean(key) && names.some(name => ingredientIntelligenceKey(name) === key)
}

// Only actually declared, confirmed nested lines may participate in discovery.
// Staged example ingredients are never used to claim a recipe contains them.
export function confirmedIngredientLines(rows) {
  const result=[]; let budget=500
  function visit(items,depth=0){if(!Array.isArray(items)||depth>10)return;for(const line of items){if(--budget<0)return;if(!line||typeof line.name!=='string')continue;result.push(line);if(line.compositionConfirmed===true)visit(line.components,depth+1)}}
  visit(rows);return result
}
function nestedCriteria(root, ids, patterns) {
  return Array.from({length:10},(_,i)=>root+'.components'.repeat(i+1)).flatMap(path=>[
    [path+'.canonicalIngredientId',{$in:ids}], ...(patterns.length?[[path+'.name',{$in:patterns}]]:[]),
  ])
}
async function atlasComposition(ingredient,listingId) {
  if(!ingredient)return null
  const db=CanonicalIngredient.db?.db
  let master=null
  try { master=await readMasterIngredientComposition(db,ingredient) } catch { /* optional public knowledge */ }
  if(!OBJECT_ID.test(String(listingId||'')))return master?{...master,scope:'master'}:null
  try {
    const record=await HostUnifiedListingPacket.findOne(publicHostListingFilter({_id:listingId})).select(hostProjection+' status moderationStatus deletedAt ingredientIntelligenceReview.schemaVersion').lean()
    if(record) {
      const review=await readCustomerIngredientReview(db,record)
      const node=selectContextComposition(review,String(ingredient._id))
      if(node)return {...node,scope:'listing',listingId:String(record._id),listingName:safeWord(publishedHostRecord(record).title,180)}
    }
  } catch { /* use master-only data when approved context is unavailable */ }
  return master?{...master,scope:'master'}:null
}

async function approvedHostMatches(ingredient, listingId, name, relatives=[], requestedName='') {
  if (!ingredient) {
    const patterns = [name].filter(Boolean).map(label => new RegExp('^'+escapeRegex(label)+'$','i'))
    const query = scopedHostFilter([
      approvedTypeFilter(recipeTypes), approvedFields([['shareRecipe',true]]),
      approvedFields([['ingredients.name',{$in:patterns}]])
    ])
    const records = await HostUnifiedListingPacket.find(query).select(hostProjection).sort({approvedAt:-1}).limit(80).lean()
    const matched = records.map(publishedHostRecord).filter(row => recipeTypes.includes(row.type) && row.packet?.shareRecipe === true)
      .map(row => ({row, ingredients:(row.packet.ingredients||[]).filter(line=>declaredAtlasNameMatches(line,[name]))}))
      .filter(entry=>entry.ingredients.length)
    const ordered = [...matched].sort((a,b)=>Number(String(b.row._id)===String(listingId))-Number(String(a.row._id)===String(listingId)))
    return {
      image:ordered.flatMap(entry=>entry.ingredients).map(line=>media(line.imageUrl)).find(Boolean)||'',
      dishes:matched.slice(0,8).map(({row})=>({id:String(row._id),name:row.title,imageUrl:(row.packet.images||[]).map(media).find(Boolean)||'',category:safeWord(row.packet.category,60),path:`/recipes/${publicHostSlug(row)}`,matchBasis:'declared_name'})),
    }
  }
  const canonicalId = String(ingredient._id)
  const family = [ingredient,...relatives]
  const familyIds = new Set(family.map(row=>String(row._id)))
  const declaredNames = [...family.flatMap(identityNames), ...(requestedName && !OBJECT_ID.test(requestedName) ? [requestedName] : [])]
  const patterns = [...identityPatterns(family),...declaredNames.slice(0,160).map(name=>new RegExp('^'+escapeRegex(name)+'$','i'))]
  const criteria = [['ingredients.canonicalIngredientId', { $in: family.flatMap(row=>[String(row._id),row._id]) }]]
  if (patterns.length) criteria.push(['ingredients.name', { $in: patterns }])
  criteria.push(...nestedCriteria('ingredients',family.flatMap(row=>[String(row._id),row._id]),patterns))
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
  const lines = candidates.flatMap(row => confirmedIngredientLines(row.packet.ingredients))
  const catalog = lines.length ? await loadRecipeIngredientIdentities(lines) : []
  if (!catalog.some(row => String(row._id) === canonicalId)) catalog.push(ingredient)
  const matched = candidates.flatMap(row => {
    const topLevel = new Set(row.packet.ingredients || [])
    const ingredients = confirmedIngredientLines(row.packet.ingredients).filter(line =>
      familyIds.has(String(resolveIngredientIdentity(line, catalog)?._id || '')) || (topLevel.has(line) && declaredAtlasNameMatches(line, declaredNames)))
    return ingredients.length ? [{ row, ingredients }] : []
  })
  const imageOrder = [...matched].sort((a, b) => Number(String(b.row._id) === String(listingId)) - Number(String(a.row._id) === String(listingId)))
  const photos = imageOrder.flatMap(({ ingredients }) => ingredients.filter(line=>String(resolveIngredientIdentity(line,catalog)?._id||'')===canonicalId))
  const image = photos.filter(line => line.imageOrigin !== 'catalog').map(line => media(line.imageUrl)).find(Boolean) ||
    photos.map(line => media(line.imageUrl)).find(Boolean) || ''
  return {
    image,
    dishes: matched.slice(0, 8).map(({ row }) => ({
      id: String(row._id), name: row.title,
      imageUrl: (row.packet.images || []).map(media).find(Boolean) || '',
      category: safeWord(row.packet.category, 60),
      path: `/recipes/${publicHostSlug(row)}`,
      matchBasis: confirmedIngredientLines(row.packet.ingredients).some(line=>familyIds.has(String(resolveIngredientIdentity(line,catalog)?._id||''))) ? 'canonical_identity' : 'declared_name',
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
  { names:['mirin'], description:'Traditional mirin production in Japan (MAFF)', sourceUrl:'https://www.maff.go.jp/e/policies/market/dento_syoku/bunrui/syouyu-miso.html', places:[['Japan','JPN']] },
  { names:['soybeans','soybean','soya bean'], description:'Documented soybean production (USDA FAS; marketing year 2025/26)', sourceUrl:'https://fas.usda.gov/data/production/commodity/2222000', places:[['Brazil','BRA'],['United States','USA'],['Argentina','ARG'],['China','CHN'],['Paraguay','PRY'],['India','IND'],['Russia','RUS'],['Canada','CAN'],['Ukraine','UKR'],['Bolivia','BOL']] },
  { names:['apple','apples'], description:'Documented apple production (USDA FAS; marketing year 2025/26)', sourceUrl:'https://fas.usda.gov/data/production/commodity/0574000', places:[['China','CHN'],['United States','USA'],['India','IND'],['Iran','IRN'],['Turkey','TUR'],['Russia','RUS'],['South Africa','ZAF'],['Brazil','BRA'],['Ukraine','UKR']] },
  { names:['orange','oranges'], description:'Documented orange production (USDA FAS; marketing year 2025/26)', sourceUrl:'https://fas.usda.gov/data/production/commodity/0571120', places:[['Brazil','BRA'],['China','CHN'],['Mexico','MEX'],['Egypt','EGY'],['United States','USA'],['Vietnam','VNM'],['South Africa','ZAF'],['Turkey','TUR'],['Morocco','MAR']] },
  { names:['coffee','coffee beans'], description:'Documented coffee production (USDA FAS; marketing year 2025/26)', sourceUrl:'https://fas.usda.gov/data/production/commodity/0711100', places:[['Brazil','BRA'],['Vietnam','VNM'],['Colombia','COL'],['Indonesia','IDN'],['Ethiopia','ETH'],['Uganda','UGA'],['India','IND'],['Honduras','HND'],['Peru','PER'],['Mexico','MEX']] },
  { names:['chicken'], description:'Documented chicken meat production (USDA FAS; marketing year 2025/26)', sourceUrl:'https://fas.usda.gov/data/production/commodity/0115000', places:[['United States','USA'],['China','CHN'],['Brazil','BRA'],['Russia','RUS'],['Mexico','MEX'],['Thailand','THA'],['Turkey','TUR'],['Argentina','ARG'],['Colombia','COL']] },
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
    ['canonicalIngredientId', { $in: linkedIds }], ['ingredientId', { $in: linkedIds }], ['groceryIngredientDeclarations.canonicalIngredientId', { $in: linkedIds }],
  ]
  if (patterns.length) criteria.push(['title', { $in: patterns }])
  criteria.push(...nestedCriteria('groceryIngredientDeclarations',linkedIds,[]))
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
    (row.packet?.groceryIngredientDeclarations || []).some(line=>ids.has(String(line.canonicalIngredientId || ''))) ||
    confirmedIngredientLines(row.packet?.groceryIngredientDeclarations).some(line=>ids.has(String(resolveIngredientIdentity(line,identities)?._id||''))) ||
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

// Explicit legacy preparation references. These are NOT aliases or product
// substitutions: the requested ingredient remains unresolved if absent from
// the master. They only provide a labelled overview/source-crop reference.
const ATLAS_PREPARATION_REFERENCES = new Map(Object.entries({
  'thick poha':'rice', 'fine semolina rava sooji':'semolina-wheat',
  'split urad dal':'black-gram', 'fresh lemon juice':'lemon',
  'ground cumin':'cumin-seeds', 'sweet corn kernels':'corn',
  'plain thick yoghurt':'yogurt', 'smoked paprika':'paprika',
  'long grain rice dry':'long-grain-rice', 'raw cleaned prawns':'prawns',
  'live mussels':'mussels', 'crushed tomatoes':'tomato',
  'full fat milk powder':'milk-powder-dairy', 'plain wheat flour maida':'refined-wheat-flour',
  'whole milk':'milk-unspecified-animal', 'cinnamon stick':'cinnamon',
  'ground cinnamon':'cinnamon', 'glutinous rice dry':'sticky-rice',
  'cooked rice':'rice', 'cold water':'water', 'ice cubes':'water',
  'saffron threads':'saffron', 'green cardamom pods':'green-cardamom',
  'whole black peppercorns':'black-pepper', 'lemon zest':'lemon',
}))
export function atlasPreparationReference(name, rows) {
  const slug = ATLAS_PREPARATION_REFERENCES.get(ingredientIntelligenceKey(name))
  if (!slug) return null
  const matches = rows.filter(row=>row.status==='active' && row.slug===slug)
  return matches.length===1 ? matches[0] : null
}
const MIRIN_SOURCE = {name:'Japan Ministry of Agriculture (MAFF)',url:'https://www.maff.go.jp/e/policies/market/dento_syoku/bunrui/syouyu-miso.html'}
function localOverview(ingredient) {
  if (ingredient?.slug !== 'mirin') return null
  return {summary:'Mirin is a sweet Japanese cooking seasoning. Traditional mirin is made with glutinous rice, rice koji and a distilled spirit. It contributes sweetness and a glossy finish to dishes. Mirin-style products can have different formulations.',source:MIRIN_SOURCE}
}

export async function getIngredientKnowledge(rawKey, { listingId = '' } = {}) {
  const raw = String(rawKey || '').trim()
  if (!raw || raw.length > 100 || /[\\?#\u0000-\u001f\u007f]/.test(raw) || !ingredientIntelligenceKey(raw)) throw new ApiError(400, 'Invalid ingredient reference.')
  const key = safeWord(raw, 220)
  const familyRows = await CanonicalIngredient.find({status:'active'}).select('_id canonicalName aliases slug parentId status attributes').lean()
  const ingredient = OBJECT_ID.test(key)
    ? familyRows.find(row=>String(row._id).toLowerCase()===key.toLowerCase()) || null
    : findAtlasIdentity(key,familyRows)
  if (OBJECT_ID.test(key) && !ingredient) throw new ApiError(404, 'Ingredient information is not available.')
  const name = safeWord(ingredient?.canonicalName || key, 220)
  const referenceOnly = !ingredient ? atlasPreparationReference(key,familyRows) : null
  const root = ingredient ? atlasRoot(ingredient, familyRows) : referenceOnly ? atlasRoot(referenceOnly,familyRows) : null
  const geographyIngredient = root || ingredient
  const geographyName = safeWord(geographyIngredient?.canonicalName || key,220)
  const familyChildren = new Map()
  for(const row of familyRows){const k=String(row.parentId||'');if(!familyChildren.has(k))familyChildren.set(k,[]);familyChildren.get(k).push(row)}
  const relatedFamily = [], seenFamily=new Set([String(ingredient?._id||'')]), queue=ingredient&&root?[...(familyChildren.get(String(ingredient._id))||[])]:[]
  while(queue.length&&relatedFamily.length<40){const row=queue.shift(),k=String(row._id);if(seenFamily.has(k))continue;seenFamily.add(k);relatedFamily.push(row);queue.push(...(familyChildren.get(k)||[]))}
  const lookupFacts = async () => {
    const terms = [geographyName, ...(geographyIngredient?.aliases || [])]
      .map(readableSearchName).filter(Boolean)
    for (const term of [...new Set(terms.map(value => value.toLowerCase()))].slice(0, 4)) {
      const result = await encyclopedia(term)
      if (result?.summary || result?.image || result?.origin) return result
    }
    return null
  }
  const [facts, relatedRecipes, hostMatches, varieties, composition] = await Promise.all([
    lookupFacts(),
    ingredient ? publishedDishesForIngredient([ingredient._id,...relatedFamily.map(row=>row._id)]) : Promise.resolve([]),
    approvedHostMatches(ingredient, listingId, name, relatedFamily, key),
    ingredient ? CanonicalIngredient.find({ parentId: ingredient._id, status: 'active' })
      .select('_id slug canonicalName aliases attributes').sort({ canonicalName: 1 }).limit(24).lean() : Promise.resolve([]),
    atlasComposition(ingredient,listingId),
  ])
  const fallbackOverview = localOverview(geographyIngredient)
  const origin = facts?.origin || null
  const topProducts = await approvedIngredientProducts(ingredient, [...varieties, ...relatedFamily])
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
  const documentedLocations = uniqueLocations(origin, varietyRows, verifiedCatalogPlace(geographyIngredient?.attributes))
  const sourcedLocations = sourcedProductionLocations(geographyName, geographyIngredient?.aliases || [])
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
      aliases: [...new Set([...(ingredient?.aliases || []), ...(ingredient && (!root || String(root._id)===String(ingredient._id)) ? facts?.aliases || [] : [])].map(item => safeWord(item, 80)).filter(Boolean))].slice(0, 12),
      catalogMatched: Boolean(ingredient),
    },
    geographyReference: root ? {id:String(root._id),name:root.canonicalName,slug:root.slug} : null,
    overview: facts?.summary || fallbackOverview?.summary || '',
    origin, map: null,
    topLocations,
    composition,
    varieties: varietyRows.map(({ place, ...publicVariety }) => publicVariety),
    topProducts,
    relatedRecipes,
    relatedHostDishes,
    sources: [facts?.source, facts?.article, fallbackOverview?.source].filter(Boolean),
    dataNotice: 'Top Locations shows sourced ingredient production or verified origin evidence, not recipe countries or a claim about the supply chain of any specific product.',
  }
}
