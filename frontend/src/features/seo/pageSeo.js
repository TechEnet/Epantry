import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

// M2: metadata only; consumes the already-loaded public page data.
const SITE = 'https://www.epantry.in'
const HOME = ['EPANTRY | Recipes, Groceries & Food Intelligence', 'Discover recipes from around the world, explore groceries and brands, and plan everyday cooking with EPANTRY Food Intelligence.']
const STATIC = {
  '/': HOME,
  '/grocery': ['Groceries & Ingredients | EPANTRY', 'Explore groceries, ingredients, pack sizes and brands for everyday cooking on EPANTRY.'],
  '/recipes': ['Recipes from Around the World | EPANTRY', 'Discover recipes by meal, cuisine and food preference, with ingredients and cooking instructions.'],
  '/brands': ['Explore Food & Grocery Brands | EPANTRY', 'Explore food brands and their published product information on EPANTRY.'],
  '/beverages': ['Drinks & Beverages | EPANTRY', 'Discover drinks, beverages and recipes on EPANTRY.'],
  '/community': ['Food & Recipe Community | EPANTRY', 'Explore public recipes and food stories from the EPANTRY community.'],
  '/learn': ['Learn About Food & Cooking | EPANTRY', 'Explore food and cooking learning resources on EPANTRY.'],
  '/about': ['About EPANTRY | Food Intelligence', 'Learn about EPANTRY and its approach to food, recipes and grocery discovery.'],
  '/login': ['Login | EPANTRY', 'Sign in to your EPANTRY account to cook, shop and save.'],
  '/register': ['Register | EPANTRY', 'Create an EPANTRY account to explore recipes, groceries and food discovery.'],
  '/privacy-policy': ['Privacy Policy | EPANTRY', 'Read the EPANTRY privacy policy.'],
  '/terms': ['Terms & Conditions | EPANTRY', 'Read the terms and conditions for using EPANTRY.'],
  '/explore/host-listings': ['Explore Food Listings | EPANTRY', 'Discover published food listings on EPANTRY.'],
}
export function cleanSeoText(value, max = 160) {
  if (typeof value !== 'string') return ''
  const text = value.replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  if (text.length <= max) return text
  const cut = text.slice(0, max - 1)
  const boundary = cut.lastIndexOf(' ')
  return (boundary > max * .65 ? cut.slice(0, boundary) : cut).trimEnd() + '…'
}
export function seoSegment(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || text.length > 500 || /[\/\\?#%\u0000-\u001f]/.test(text) || text === '.' || text === '..') return ''
  try { return encodeURIComponent(text) } catch { return '' }
}
export function seoPath(prefix, value) {
  const segment = seoSegment(value)
  return segment ? `${prefix}/${segment}` : ''
}
export function seoDescription(value, fallback) {
  const text = cleanSeoText(value)
  return text && !/\b(?:M0[47]|M14|NPI|canonical product graph|catalog handoff)\b/i.test(text) ? text : cleanSeoText(fallback)
}

// M3: JSON-LD is derived exclusively from public, rendered content.
const SCHEMA = 'https://schema.org'
const SCHEMA_SELECTOR = 'script[data-epantry-structured-data]'
function clearStructuredData() {
  document.head.querySelectorAll(SCHEMA_SELECTOR).forEach(node => node.remove())
}
function writeStructuredData(nodes) {
  clearStructuredData()
  if (!nodes.length) return
  const script = document.createElement('script')
  script.type = 'application/ld+json'
  script.setAttribute('data-epantry-structured-data', '')
  // textContent, never innerHTML. Escape angle brackets as defense in depth.
  script.textContent = JSON.stringify({ '@context': SCHEMA, '@graph': nodes }).replace(/</g, '\\u003c')
  document.head.appendChild(script)
}
function publicPageUrl(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || /[?#\\]/.test(path)) return ''
  try {
    const url = new URL(path, SITE)
    return url.origin === SITE && url.pathname === path ? url.href : ''
  } catch { return '' }
}
function publicImageUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return ''
  try {
    if (!/^https:\/\//i.test(value) && !/^\/(?!\/)/.test(value)) return ''
    const url = new URL(value, SITE)
    if (url.protocol !== 'https:' || url.username || url.password || /(?:^|\.)(?:localhost|local|internal|test|invalid)$/i.test(url.hostname) || !url.hostname.includes('.') || /^[\d.]+$/.test(url.hostname) || url.hostname.includes(':')) return ''
    if (/\/(?:authenticated|private|secrets|api)(?:\/|$)/i.test(url.pathname) || [...url.searchParams.keys()].some(key => /token|signature|credential|auth|secret|key|expires/i.test(key))) return ''
    url.hash = ''
    return url.href
  } catch { return '' }
}
function plain(value, max = 5000) { return cleanSeoText(value, max) }
function numeric(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : null
}
function integer(value) { const n = numeric(value); return Number.isSafeInteger(n) && n > 0 ? n : null }
function optionalText(target, key, value) { const t = plain(value); if (t) target[key] = t }
function homepageSchema() {
  return [
    { '@type': 'Organization', '@id': `${SITE}/#organization`, name: 'EPANTRY', url: `${SITE}/`, description: HOME[1], logo: `${SITE}/branding/epantry-wordmark.webp` },
    { '@type': 'WebSite', '@id': `${SITE}/#website`, name: 'EPANTRY', alternateName: 'EPANTRY.in', url: `${SITE}/`, publisher: { '@id': `${SITE}/#organization` } },
  ]
}
const BREADCRUMB_PARENTS = [
  ['/grocery/product/', 'Grocery', '/grocery'], ['/grocery/category/', 'Grocery', '/grocery'],
  ['/recipes/', 'Recipes', '/recipes'], ['/brands/', 'Brands', '/brands'],
]
function breadcrumb(path, name) {
  const url = publicPageUrl(path)
  if (!url || path === '/' || !plain(name)) return null
  const parent = BREADCRUMB_PARENTS.find(([prefix]) => path.startsWith(prefix))
  const parts = [{ name: 'Home', item: `${SITE}/` }]
  if (parent) parts.push({ name: parent[1], item: SITE + parent[2] })
  parts.push({ name: plain(name, 500), item: url })
  return { '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`, itemListElement: parts.map((part, i) => ({ '@type': 'ListItem', position: i + 1, ...part })) }
}
export function buildProductSchema(product, canonical, brandName) {
  const url = publicPageUrl(canonical)
  const name = plain(product?.displayName)
  if (!url || !name) return null
  const node = { '@type': 'Product', '@id': `${url}#product`, url, name }
  const images = Array.isArray(product.images) && product.images.length ? product.images : [product.image]
  const publicImages = [...new Set(images.map(image => publicImageUrl(image?.url)).filter(Boolean))]
  if (publicImages.length) node.image = publicImages
  const description = plain(product.description)
  if (description && !/\b(?:M0[47]|M14|NPI|catalog handoff)\b/i.test(description)) node.description = description
  optionalText(node, 'category', product.category?.name)
  const brand = plain(brandName)
  if (brand && !/^host kitchen(?:\s+[a-f0-9]+)?$/i.test(brand)) node.brand = { '@type': 'Brand', name: brand }
  // Offers depend on a customer-entered delivery PIN. Do not emit personalized
  // quotes, guessed stock, prices, reviews or ratings in public search markup.
  return node
}
const NUTRIENTS = [
  ['calories', 'kcal', ['energy', 'energykcal', 'calories']],
  ['proteinContent', 'g', ['protein', 'proteing']],
  ['carbohydrateContent', 'g', ['carbohydrate', 'carbohydrateg', 'carbohydrates']],
  ['fatContent', 'g', ['fat', 'fatg']],
  ['fiberContent', 'g', ['fiber', 'fibre', 'fiberg', 'fibreg']],
  ['sugarContent', 'g', ['sugar', 'sugarg']],
  ['sodiumContent', 'mg', ['sodium', 'sodiummg']],
]
function recipeNutrition(facts, yieldCount) {
  if (!yieldCount || !/^per[ _-]+serving$/i.test(String(facts?.nutritionBasis || '').trim())) return null
  const node = { '@type': 'NutritionInformation' }
  for (const [field, unit, keys] of NUTRIENTS) {
    const row = (facts.nutritionRows || []).find(item => keys.includes(String(item?.key || item?.name || '').toLowerCase().replace(/[^a-z0-9]/g, '')) && String(item?.unit || '').toLowerCase() === unit)
    const n = numeric(row?.amount)
    if (n !== null) node[field] = `${n} ${unit === 'kcal' ? 'calories' : unit}`
  }
  return Object.keys(node).length > 1 ? node : null
}
export function buildRecipeSchema({ data, canonical, hostListingMode, facts }) {
  const url = publicPageUrl(canonical)
  const dish = data?.dish
  const recipe = data?.recipe
  const host = data?.hostSubmission
  if (!url || !recipe || (hostListingMode ? host?.shareRecipe !== true : recipe.seoIndexable !== true)) return null
  const name = plain(dish?.name)
  const image = publicImageUrl(dish?.heroImageUrl)
  if (!name || !image) return null
  const ingredients = (Array.isArray(data.ingredients) ? data.ingredients : []).map(row => {
    const ingredient = plain(row?.ingredient?.name || row?.name)
    if (!ingredient) return ''
    const amount = numeric(row.quantity)
    const quantity = amount === null ? plain(row.quantity) : String(amount)
    return [quantity, plain(row.unit), ingredient, plain(row.preparationState), row.optional ? '(optional)' : ''].filter(Boolean).join(' ')
  }).filter(Boolean)
  const steps = (Array.isArray(data.steps) ? data.steps : []).map(row => plain(row?.instruction)).filter(Boolean)
  if (!ingredients.length || !steps.length) return null
  const node = { '@type': 'Recipe', '@id': `${url}#recipe`, url, name, image: [image], recipeIngredient: ingredients, recipeInstructions: steps.map(text => ({ '@type': 'HowToStep', text })) }
  optionalText(node, 'description', recipe.description || dish.description)
  optionalText(node, 'recipeCuisine', dish.cuisine)
  optionalText(node, 'recipeCategory', dish.course)
  const servings = integer(hostListingMode ? host.baseServings : recipe.baseServings)
  if (servings) node.recipeYield = String(servings)
  if (!/\bdevelopment seed\b/i.test(String(recipe.source?.name || ''))) {
    const prep = integer(hostListingMode ? host.preparationMinutes : recipe.preparationTimeMinutes)
    const cook = integer(hostListingMode ? host.cookingMinutes : recipe.cookingTimeMinutes)
    if (prep && cook) { node.prepTime = `PT${prep}M`; node.cookTime = `PT${cook}M`; node.totalTime = `PT${prep + cook}M` }
  }
  const nutrition = recipeNutrition(facts, servings)
  if (nutrition) node.nutrition = nutrition
  return node
}

function setMeta(name, content) {
  let node = document.head.querySelector(`meta[name="${name}"]`)
  if (!node) { node = document.createElement('meta'); node.name = name; document.head.appendChild(node) }
  node.content = content
}
function setCanonical(path) {
  const existing = [...document.head.querySelectorAll('link[rel="canonical"]')]
  existing.slice(1).forEach(node => node.remove())
  if (!path || !path.startsWith('/') || path.startsWith('//') || /[?#\\]/.test(path)) { existing[0]?.remove(); return }
  const node = existing[0] || document.createElement('link')
  node.rel = 'canonical'; node.href = SITE + path
  if (!existing[0]) document.head.appendChild(node)
}
function clearDetailRobots() { document.head.querySelector('meta[data-epantry-detail-robots]')?.remove() }
export function applyRouteSeo(pathname, indexable) {
  const path = pathname.replace(/\/+$/, '') || '/'
  const entry = STATIC[path.toLowerCase()]
  document.title = indexable && entry ? entry[0] : 'EPANTRY'
  setMeta('description', indexable && entry ? entry[1] : HOME[1])
  // Unresolved dynamic routes must not inherit a previous page's canonical.
  setCanonical(indexable && entry ? path.toLowerCase() : '')
  clearDetailRobots()
  clearStructuredData()
  if (indexable && path === '/') writeStructuredData(homepageSchema())
  else if (indexable && entry) {
    const crumb = breadcrumb(path.toLowerCase(), entry[0].split(' | ')[0])
    if (crumb) writeStructuredData([crumb])
  }
}
export function applyDetailSeo({ title, description, canonical, status, structuredData }) {
  clearDetailRobots()
  clearStructuredData()
  if (status !== 'ready' || !title || !canonical) {
    document.title = status === 'unavailable' ? 'Content unavailable | EPANTRY' : 'EPANTRY'
    setMeta('description', HOME[1]); setCanonical('')
    if (status === 'unavailable') {
      const node = document.createElement('meta'); node.name = 'robots'; node.content = 'noindex, follow'
      node.setAttribute('data-epantry-detail-robots', ''); document.head.appendChild(node)
    }
    return
  }
  document.title = `${cleanSeoText(title, 115)} | EPANTRY`
  setMeta('description', seoDescription(description, title))
  setCanonical(canonical)
  const crumb = breadcrumb(canonical, structuredData?.name || title)
  const nodes = [structuredData, crumb].filter(Boolean)
  if (publicPageUrl(canonical) && !document.head.querySelector('meta[data-epantry-route-robots]')) writeStructuredData(nodes)
}
export function useDetailSeo({ title, description, canonical, status, structuredData }) {
  const { pathname, search } = useLocation()
  const schemaJson = structuredData ? JSON.stringify(structuredData) : ''
  // App resets the head in a layout effect; this effect runs afterwards.
  // No request, storage, account information or changes to page rendering.
  useEffect(() => {
    applyDetailSeo({ title, description, canonical, status, structuredData: schemaJson ? JSON.parse(schemaJson) : null })
  }, [pathname, search, title, description, canonical, status, schemaJson])
}
