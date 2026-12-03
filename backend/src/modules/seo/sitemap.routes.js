import { Router } from 'express'
import { Brand, CanonicalIngredient, ProductVersion } from '../catalog/catalog.models.js'
import { buildPublicProductPipeline, buildPublicProductSlug, parsePublicProductSlug } from '../catalog/catalog.public.service.js'
import { RecipeVersion } from '../recipes/recipe.models.js'
import { listPublicRecipes } from '../recipes/recipe.public.service.js'
import { HostUnifiedListingPacket } from '../hostOperations/hostUnifiedListing.models.js'
import { publicHostListingFilter, publishedHostRecord } from '../hostOperations/hostUnifiedListing.public.js'

// Public discovery only. Never use request Host, cookies, draft titles or user data.
const SITE = 'https://www.epantry.in'
const LIMIT = 50000
const CACHE_MS = 60 * 1000
const STATIC_PATHS = ['/', '/about', '/privacy-policy', '/terms', '/grocery', '/brands', '/recipes', '/beverages', '/community', '/learn']
const HOST_SUFFIX = /(?:^host--[a-f0-9]{24}$|-[a-f0-9]{10}$)/i
const RESERVED_RECIPE = new Set(['what-should-we-cook'])

function segment(value, max = 500) {
  if (typeof value !== 'string' || !value || value.length > max || !/^[a-z0-9][a-z0-9_-]*$/i.test(value)) return null
  return encodeURIComponent(value)
}
function xmlEscape(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}
function makeXml(paths) {
  const unique = [...new Set(paths)].sort()
  if (unique.length > LIMIT) throw new Error('Sitemap URL limit exceeded; split the sitemap before publishing.')
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    unique.map(path => `  <url><loc>${xmlEscape(SITE + path)}</loc></url>`).join('\n') + '\n</urlset>\n'
  if (Buffer.byteLength(xml, 'utf8') > 50 * 1024 * 1024) throw new Error('Sitemap size limit exceeded.')
  return xml
}

// Reuse the governed public catalog pipeline, without the browse pagination facet
// or image/nutrition enrichment. Only identity columns are needed for XML.
async function productPaths() {
  const pipeline = buildPublicProductPipeline({ now: new Date() })
  if (!pipeline.at(-1)?.$facet) throw new Error('Unexpected public catalog pipeline shape.')
  pipeline.pop()
  if (pipeline.at(-1)?.$sort) pipeline.pop()
  pipeline.push({ $project: { _id: 0, 'family.slug': 1, 'variant.variantKey': 1, 'pack.packKey': 1, 'category.slug': 1 } })
  const paths = new Set()
  for await (const row of ProductVersion.aggregate(pipeline).allowDiskUse(true).cursor({ batchSize: 500 })) {
    const slug = buildPublicProductSlug({ familySlug: row.family?.slug, variantKey: row.variant?.variantKey, packKey: row.pack?.packKey })
    const key = segment(slug)
    if (key && parsePublicProductSlug(slug) && !HOST_SUFFIX.test(slug)) paths.add(`/grocery/product/${key}`)
    const category = segment(row.category?.slug)
    if (category) paths.add(`/grocery/category/${category}`)
    if (paths.size > LIMIT) throw new Error('Sitemap URL limit exceeded.')
  }
  return [...paths]
}

async function recipePaths() {
  // Public recipe service already checks effective dates, active dishes and
  // restaurant publication/overlay eligibility. Add an explicit visibility gate.
  const result = await listPublicRecipes({ page: 1, limit: LIMIT + 1, sourceScope: 'all' })
  if (result.pagination.total > LIMIT) throw new Error('Sitemap recipe limit exceeded.')
  const rows = result.recipes || []
  const ids = rows.map(row => row.recipe?.id).filter(id => /^[a-f0-9]{24}$/i.test(id || ''))
  const visible = new Set((await RecipeVersion.find({ _id: { $in: ids }, status: 'published',
    $or: [{ visibility: 'public' }, { visibility: { $exists: false } }] }).select('_id').lean()).map(row => String(row._id)))
  return rows.flatMap(row => {
    const slug = row.dish?.slug
    const key = segment(slug)
    return key && !HOST_SUFFIX.test(slug) && !RESERVED_RECIPE.has(slug.toLowerCase()) && visible.has(row.recipe?.id) ? [`/recipes/${key}`] : []
  })
}

async function hostRecipePaths() {
  // Use the same approval, moderation, deletion and EU publication filter as
  // the public Host API. Only approved recipe sharing is eligible.
  const cursor = HostUnifiedListingPacket.find(publicHostListingFilter())
    .select('_id status type publicSlug publishedType packet.shareRecipe packet.type publishedPacket.shareRecipe publishedPacket.type')
    .lean().cursor({ batchSize: 500 })
  const paths = []
  for await (const row of cursor) {
    const approved = publishedHostRecord(row)
    if (!['kitchen_recipe', 'brand_recipe', 'prepared_food'].includes(approved.type) || approved.packet?.shareRecipe !== true) continue
    const id = String(row._id)
    // Old approvals without a stored slug have a supported ID-based detail URL.
    const slug = row.publicSlug || (/^[a-f0-9]{24}$/i.test(id) ? `host--${id}` : '')
    const key = segment(slug, 200)
    if (key && HOST_SUFFIX.test(slug)) paths.push(`/recipes/${key}`)
    if (paths.length > LIMIT) throw new Error('Sitemap URL limit exceeded.')
  }
  return paths
}

async function activePaths(Model, prefix, maxLength) {
  const paths = []
  for await (const row of Model.find({ status: 'active' }).select('slug').lean().cursor({ batchSize: 500 })) {
    const key = segment(row.slug, maxLength)
    if (key && !/^[a-f0-9]{24}$/i.test(row.slug)) paths.push(`${prefix}/${key}`)
    if (paths.length > LIMIT) throw new Error('Sitemap URL limit exceeded.')
  }
  return paths
}

async function buildSitemap() {
  const groups = await Promise.all([
    productPaths(), recipePaths(), hostRecipePaths(),
    activePaths(Brand, '/brands', 200), activePaths(CanonicalIngredient, '/ingredients', 100),
  ])
  return makeXml([...STATIC_PATHS, ...groups.flat()])
}

let cachedXml = null
let expiresAt = 0
let pending = null
async function getSitemap() {
  if (cachedXml && Date.now() < expiresAt) return cachedXml
  if (!pending) {
    pending = buildSitemap().then(xml => {
      cachedXml = xml
      expiresAt = Date.now() + CACHE_MS
      return xml
    }).finally(() => { pending = null })
  }
  return pending
}

const router = Router()
router.get('/sitemap.xml', async (_req, res) => {
  try {
    const xml = await getSitemap()
    return res.status(200).set({ 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=0, s-maxage=60' }).send(xml)
  } catch (error) {
    // Never send a partial or empty successful sitemap during database failure.
    console.error('[SEO sitemap] generation failed', error?.name || 'Error')
    return res.status(503).set({ 'Cache-Control': 'no-store', 'Retry-After': '60' }).type('text/plain').send('Sitemap temporarily unavailable.')
  }
})
export default router
