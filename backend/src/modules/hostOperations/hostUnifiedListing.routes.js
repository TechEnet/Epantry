import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { previewListingIngredients, stageUnknownIngredients, reviewFingerprint, reviewSnapshot, exactIdentityRows, bindListingIngredientIdentities, declarationBoundsValid } from '../foodIntelligence/ingredientListing.service.js'
import { readCustomerIngredientReview } from '../foodIntelligence/ingredientCustomer.service.js'
import { ingredientIntelligenceKey } from '../foodIntelligence/ingredientIntelligence.service.js'
import { Allergen, IngredientRelation } from '../foodIntelligence/foodIntelligence.models.js'
import { createIngredientRelationDraft } from '../foodIntelligence/foodIntelligence.governance.service.js'
import { createCanonicalIngredient, createEvidenceSource, updateCanonicalIngredient } from '../catalog/catalog.governance.service.js'
import { normalizeCatalogSlug } from '../catalog/catalog.constants.js'
import mongoose from 'mongoose'
import { createHash } from 'node:crypto'
import { rejectPrivilegedImpersonation } from '../admin/adminSafety.middleware.js'
import { loadAdminAuthorization, requireAdminAccess, requireAdminPermission } from '../admin/adminPermission.middleware.js'
import { createNotificationIntentBestEffort, notifyActiveSuperAdminsBestEffort, fulfillCustomerDemandForApprovedListingBestEffort } from '../notifications/notification.service.js'
import { createHostListingImageUploadIntent, createHostListingVideoUploadIntent } from '../../integrations/media/cloudinary.provider.js'
import { ApiError } from '../../utils/ApiError.js'
import { authenticateSession, loadCurrentUser, requireActiveAccount, requireCsrfToken, requireMfaAssurance, requireRecentMfaAuthentication } from '../auth/auth.middleware.js'
import { requireHostAccess } from '../auth/authorization.middleware.js'
import { sensitiveResponseNoStoreMiddleware } from '../../middlewares/security.middleware.js'
import { CanonicalIngredient, EvidenceSource } from '../catalog/catalog.models.js'
import { HostUnifiedListingPacket } from './hostUnifiedListing.models.js'
import { ProductVersion, Brand, Pack, ProductVariant, ProductFamily } from '../catalog/catalog.models.js'
import { BrandAuthorityGrant } from '../brands/brandAuthority.models.js'
import { CommunityProductDraft } from '../universalProduct/universalProduct.models.js'
import { materializeNpiDraftToCatalog } from '../universalProduct/universalProduct.catalogHandoff.service.js'
import { publishProductVersion } from '../catalog/catalog.governance.service.js'
import { findProductVersionDuplicateCandidates } from '../catalog/catalog.duplicate.service.js'
import { MarketplaceOrganization, HostOffer, ServiceArea } from '../marketplace/marketplace.models.js'
import { validateOfferCanonicalPack } from '../marketplace/marketplace.host.service.js'
import { listPublicEligibleOffers, hasSharedHostDeliveryCoverage, approvedHostDeliveryAllowsPin } from '../marketplace/marketplace.public.service.js'
import { listPublicProducts, buildPublicProductSlug } from '../catalog/catalog.public.service.js'
import { listPublicRecipes } from '../recipes/recipe.public.service.js'
import { publicListing, publicHostSlug, publishedHostRecord, publicHostListingFilter } from './hostUnifiedListing.public.js'
import { getHostRecipeDiscovery } from '../recipes/recipe.discovery.service.js'
import { normalizeListingWorkspace, normalizeListingPacket, validateListingPacket, calculateListingEstimate, isValidGtin } from './hostUnifiedListing.logic.js'
import { importHostListingRemoteImage } from './hostListingMediaImport.service.js'
import { assertEuTraderReady, publicTrader } from '../dsa/dsa.trader.service.js'
import { DsaTraderProfile } from '../dsa/dsa.models.js'
import { needsCommercialPublication, publishApprovedListingForSale } from './hostUnifiedListing.autoPublish.service.js'

import { syncApprovedRecipeIngredientIdentities } from './hostRecipeIngredientIdentity.service.js'

const router = Router()
const SECTIONS = new Set(['details', 'media', 'ingredients', 'steps', 'nutrition', 'selling', 'delivery'])
const adminSecurity = [sensitiveResponseNoStoreMiddleware, rejectPrivilegedImpersonation, authenticateSession, loadCurrentUser, requireActiveAccount, loadAdminAuthorization, requireAdminAccess, requireMfaAssurance]
const adminWrite = [...adminSecurity, requireCsrfToken, requireRecentMfaAuthentication]
function superAdminOnly(req, res, next) {
  return req.currentUser?.superAdminEnabled === true ? next() : next(new ApiError(403, 'Super Admin authorization is required.'))
}
function objectId(value) { return /^[a-f\d]{24}$/i.test(String(value || '')) }

const readSecurity = [sensitiveResponseNoStoreMiddleware, authenticateSession, loadCurrentUser, requireActiveAccount, requireHostAccess, requireMfaAssurance]
const writeSecurity = [...readSecurity, requireCsrfToken, requireRecentMfaAuthentication]
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next)
function actor(req) {
  const id = req.currentUser?._id || req.currentUser?.id
  if (!id) throw new ApiError(401, 'Host sign-in is required.')
  return id
}
function respond(res, data, code = 200) { return res.status(code).json({ success: true, data }) }
function context(req) { return { ownerUserId: actor(req), workspaceType: normalizeListingWorkspace(req.currentUser?.hostWorkspaceType) } }
function problem(message, status = 400) { throw new ApiError(status, message) }
function matchesCatalogProductIdentity(packet, version) {
  if (!packet || !version) return false
  const name = value => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ')
  if (name(packet.title) !== name(version.displayName)) return false
  const stated = Number(packet.selling?.packQuantity)
  const declared = Number(version.netQuantity?.value)
  const from = String(packet.selling?.packUnit || '').toLowerCase()
  const to = String(version.netQuantity?.unit || '').toLowerCase()
  if (!Number.isFinite(stated) || stated <= 0 || !Number.isFinite(declared) || declared <= 0) return false
  const scale = { g: 1, kg: 1000, ml: 1, l: 1000 }
  if (from === to) return Math.abs(stated - declared) < 0.00001
  if ((from in scale) && (to in scale)) {
    const mass = ['g', 'kg'], volume = ['ml', 'l']
    if (!((mass.includes(from) && mass.includes(to)) || (volume.includes(from) && volume.includes(to)))) return false
    return Math.abs(stated * scale[from] - declared * scale[to]) < 0.00001
  }
  return false
}
function isCommercialCatalogCandidate(packet) {
  return packet?.type === 'grocery' || packet?.type === 'prepared_food' ||
    (packet?.type === 'kitchen_recipe' && packet?.sellReadyMade === true)
}
// A Host's declaration can reference a catalog identity, never create one or
// self-authorize its evidence. Only Super Admin-published versions may be linked.
async function validateCatalogMatch(packet) {
  if (!isCommercialCatalogCandidate(packet)) return
  const gtin = packet.type === 'grocery' ? packet.selling?.barcode || '' : ''
  const linkedId = packet.catalogProductVersionId || ''
  if (gtin && !isValidGtin(gtin)) problem('Check the barcode printed on the product label.')
  if (packet.type === 'grocery' && linkedId && !gtin) {
    problem('Enter the matching product barcode before choosing an existing catalog item.')
  }
  if (gtin) {
    const matches = await ProductVersion.find({ gtin, publicationStatus: 'published' })
      .select('_id displayName gtin netQuantity').limit(8).lean()
    if (matches.length && !linkedId) {
      problem('This barcode already exists in EPANTRY. Select its approved product to avoid a duplicate.', 409)
    }
    if (linkedId && !matches.some(row => String(row._id) === linkedId)) {
      problem('The selected product does not match this barcode.', 409)
    }
  }
  if (!linkedId) return // New catalog identity follows a separate governed review.
  if (!objectId(linkedId)) problem('Choose an approved EPANTRY product.')
  const version = await ProductVersion.findOne({ _id: linkedId, publicationStatus: 'published' })
    .select('_id packId gtin displayName netQuantity').lean()
  if (!version || (gtin && version.gtin !== gtin) || !matchesCatalogProductIdentity(packet, version)) {
    problem('Use the exact approved product name and pack / portion quantity.', 409)
  }
  // Match is also bound to the active governed Pack, its brand and taxonomy.
  const active = await validateOfferCanonicalPack(version.packId)
  if (String(active.currentVersion?._id) !== String(version._id)) {
    problem('Select the latest approved version of this product.', 409)
  }
}
async function resolvePublishedCatalog(packet) {
  const id = packet?.catalogProductVersionId
  if (!id || !objectId(id) || !isCommercialCatalogCandidate(packet)) return null
  const version = await ProductVersion.findOne({ _id: id, publicationStatus: 'published' })
    .select('_id packId gtin displayName netQuantity').lean()
  if (!version?.packId || (packet.type === 'grocery' && version.gtin !== packet.selling?.barcode) ||
    !matchesCatalogProductIdentity(packet, version)) return null
  try {
    const canonical = await validateOfferCanonicalPack(version.packId)
    if (String(canonical.currentVersion?._id) !== String(version._id)) return null
    // validateOfferCanonicalPack already loaded these exact active documents.
    const { pack, variant, family } = canonical
    const slug = buildPublicProductSlug({ familySlug: family?.slug,
      variantKey: variant?.variantKey, packKey: pack?.packKey })
    return { packId: String(version.packId), productPath: slug ? `/grocery/product/${slug}` : null }
  } catch { return null } // Unpublished/retired catalog never creates buy links.
}
// Brand recipes represent the brand. Only active, Super Admin-granted brand authority
// of the Host's ACTIVE organization qualifies; a brand claim is not a grant.
async function validateBrandAuthority(packet, ownerUserId) {
  if (packet.type !== 'brand_recipe') return
  if (!packet.brandName) problem('Select your approved brand before submitting a brand recipe.')
  const name = packet.brandName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const brand = await Brand.findOne({ status: 'active', name: new RegExp(`^${name}$`, 'i') }).select('_id').lean()
  if (!brand) problem('This brand is not in the approved EPANTRY catalog.', 409)
  const organization = await MarketplaceOrganization.findOne({ ownerUserId, status: 'active' }).select('_id').lean()
  if (!organization) problem('An active Host business is required for brand recipes.', 403)
  const now = new Date()
  const authority = await BrandAuthorityGrant.findOne({ organizationId: organization._id, brandId: brand._id,
    status: 'active', scopes: 'brand_recipes', validFrom: { $lte: now },
    $or: [{ validUntil: null }, { validUntil: { $gt: now } }],
  }).select('_id').lean()
  if (!authority) problem('Your business is not yet approved to publish recipes for this brand.', 403)
}
// A newly reviewed NPI draft becomes sellable ONLY after its canonical version
// is separately published. Match the approved Host packet again at read time:
// a replaced catalog version or changed identity never inherits old eligibility.
async function resolveRecordPublishedCatalog(record) {
  const approved = publishedHostRecord(record)
  if (approved.packet?.catalogProductVersionId) return resolvePublishedCatalog(approved.packet)
  if (!record.catalogNpiDraftId || approved.type !== 'grocery') return null
  const draft = await CommunityProductDraft.findOne({
    _id: record.catalogNpiDraftId, createdByUserId: record.ownerUserId,
    status: 'approved_for_catalog', readyForCatalog: true,
  }).select('catalogProductVersionId').lean()
  if (!draft?.catalogProductVersionId) return null
  return resolvePublishedCatalog({ ...approved.packet,
    catalogProductVersionId: String(draft.catalogProductVersionId) })
}
async function approvedPublicProjection(record, knownTrader = undefined) {
  const [catalog, trader] = await Promise.all([
    resolveRecordPublishedCatalog(record),
    knownTrader !== undefined ? Promise.resolve(knownTrader) :
      DsaTraderProfile.findOne({ ownerUserId: record.ownerUserId, status: 'verified' }).lean(),
  ])
  return publicListing({ ...record, publicTrader: publicTrader(trader),
    verifiedPackId: catalog?.packId || null,
    verifiedProductPath: catalog?.productPath || null,
  })
}
async function cleanIncoming(raw, workspace, submit = false, ownerUserId, session = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) problem('Provide a listing object.')
  if ((raw.ingredients?.length || 0) > 100 || (raw.steps?.length || 0) > 75 || (raw.images?.length || 0) > 12) problem('Too many ingredients, steps or photos in this listing.')
  if (JSON.stringify(raw).length > 180000) problem('Listing packet exceeds the size limit.')
  if (!declarationBoundsValid(raw)) problem('Ingredient declarations exceed the permitted depth or count. Maximum 500 total nodes, 100 per level and depth 10.')
  const codes = raw.delivery?.postalCodes
  if (Array.isArray(codes) && codes.some((value) => !/^[1-9][0-9]{5}$/.test(String(value).trim()))) problem('Enter only valid six-digit delivery pincodes.')
  const extra = raw.delivery?.extraPostalCodes
  if (extra !== undefined && (!Array.isArray(extra) || extra.length > 500 || extra.some(value => !/^[1-9][0-9]{5}$/.test(String(value).trim())))) problem('Enter only valid six-digit extra delivery PIN codes (maximum 500).')
  const packet = normalizeListingPacket(raw)
  if (Array.isArray(packet.delivery.extraPostalCodes) && needsCommercialPublication(packet) && packet.delivery.fulfillment === 'delivery') {
    const org = await MarketplaceOrganization.findOne({ ownerUserId, status: 'active' }).select('_id').session(session).lean()
    const area = org ? await ServiceArea.findOne({ organizationId: org._id, serviceAreaKey: 'host-default-delivery', inventoryNodeId: null, fulfillmentTypes: 'delivery', status: 'active' }).select('postalCodes').session(session).lean() : null
    const shared = (area?.postalCodes || []).map(String).filter(pin => /^[1-9][0-9]{5}$/.test(pin))
    packet.delivery.postalCodes = [...new Set([...shared, ...packet.delivery.extraPostalCodes])]
    if (packet.delivery.postalCodes.length > 500) problem('A listing can have at most 500 delivery PIN codes.')
  }
  const errors = validateListingPacket(packet, { workspace, submit })
  if (errors.length) problem(errors.join(' '))
  return packet
}
async function ownedRecord(req) {
  if (!/^[a-f\d]{24}$/i.test(String(req.params.id || ''))) problem('Invalid listing identifier.')
  const record = await HostUnifiedListingPacket.findOne({ _id: req.params.id, ownerUserId: actor(req), deletedAt: null })
  if (!record) problem('Listing not found in this Host workspace.', 404)
  return record
}
function serialize(record) {
  return { id: String(record.id), status: record.status, type: record.type, title: record.title,
    packet: record.packet, bulkBatchId: record.bulkBatchId, updatedAt: record.updatedAt,
    submittedAt: record.submittedAt, approvedAt: record.approvedAt,
    reviewedAt: record.reviewedAt, correctionSection: record.correctionSection,
    reviewNote: record.reviewNote, reviewRevision: record.reviewRevision,
    reviewHistory: record.reviewHistory || [],
    catalogLinkedAt: record.catalogLinkedAt || null,
    estimate: calculateListingEstimate(record.packet) }
}

router.post('/host/listing-packets/image-upload-intent', ...writeSecurity, wrap(async (req, res) => {
  try { respond(res, { uploadIntent: createHostListingImageUploadIntent({ userId: actor(req) }) }) }
  catch (error) { problem(error?.code === 'CLOUDINARY_NOT_CONFIGURED' ? 'Image upload provider is not configured.' : 'Unable to prepare image upload.', 503) }
}))

// Public Google Drive images are imported server-side into our own Cloudinary storage.
// The only accepted remote host is drive.google.com; arbitrary URL fetching is forbidden.
router.post('/host/listing-packets/import-image', ...writeSecurity, wrap(async (req, res) => {
  try {
    const imageUrl = await importHostListingRemoteImage(req.body?.sourceUrl)
    respond(res, { imageUrl })
  } catch (error) {
    problem(error?.message || 'Unable to import this image.', error?.code === 'MEDIA_NOT_CONFIGURED' ? 503 : 422)
  }
}))

router.post('/host/listing-packets/video-upload-intent', ...writeSecurity, wrap(async (req, res) => {
  try { respond(res, { uploadIntent: createHostListingVideoUploadIntent({ userId: actor(req) }) }) }
  catch (error) { problem(error?.code === 'CLOUDINARY_NOT_CONFIGURED' ? 'Video upload provider is not configured.' : 'Unable to prepare video upload.', 503) }
}))

// M3: same Host workspace and permissions, read-only preview with bounded payload.
const ingredientPreviewLimit = rateLimit({ windowMs: 60_000, limit: 45, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: req => String(actor(req)), message: { success: false, message: 'Too many ingredient checks. Try again shortly.' } })
router.post('/host/listing-packets/ingredient-intelligence/preview', ...readSecurity, requireCsrfToken, ingredientPreviewLimit, wrap(async (req, res) => {
  const raw = req.body?.packet
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || JSON.stringify(raw).length > 180000 ||
    !declarationBoundsValid(raw)) problem('Provide up to 100 ingredients for review.')
  const packet = normalizeListingPacket(raw)
  const onlineReferenceName = typeof req.body?.onlineReferenceName==='string' && req.body.onlineReferenceName.length<=120 ? req.body.onlineReferenceName : null
  respond(res, { preview: await previewListingIngredients(mongoose.connection.db, packet, { onlineReferenceName }) })
}))
async function stageListingIngredientsBestEffort(packet) {
  try { await stageUnknownIngredients(mongoose.connection.db, packet) }
  catch (error) { console.error('[ingredient review queue]', error?.message || String(error)) }
}

// Normalize ingredient lookup only; never rewrite a Host's ingredient name,
// quantities or canonical identity based on a visually similar product.
function ingredientLookupForms(value) {
  const text = String(value || '').normalize('NFKC').toLowerCase().trim()
    .replace(/(?:\s*[-\u2013\u2014,]\s*|\s+)\d+(?:\.\d+)?\s*(?:kg|g|gm|gms|grams?|ml|l|litres?|liters?|oz|lb|pieces?|pcs|packs?)\s*$/i, '')
  const clean = name => name.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')
  // Parenthetical names are often aliases (e.g. aubergine), but may also
  // be variants. They are searchable; ambiguity is handled before auto-fill.
  return [...new Set([clean(text), clean(text.replace(/\([^)]*\)/g, ' ')),
    ...Array.from(text.matchAll(/\(([^)]+)\)/g), match => clean(match[1]))].filter(Boolean))]
}
function ingredientLookupScore(query, labels) {
  const queries = ingredientLookupForms(query)
  const names = labels.flatMap(ingredientLookupForms)
  if (!queries.length || !names.length) return 0
  if (queries[0] === names[0]) return 110
  if (queries.some(q => names.includes(q))) return 100
  // Prefix and whole-word searches support incomplete names, without matching
  // unrelated substrings such as "oil" inside "boiled".
  if (queries.some(q => q.length >= 3 && names.some(n => n.startsWith(q)))) return 70
  if (queries.some(q => q.length >= 3 && names.some(n => (` ${n} `).includes(` ${q} `)))) return 60
  return 0
}
function ingredientLookupPatterns(labels) {
  const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const tokens = [...new Set(labels.flatMap(ingredientLookupForms).flatMap(name => name.split(' ')))]
    .filter(token => token.length >= 2).slice(0, 24)
  return tokens.map(token => new RegExp(`(?:^|[^a-zA-Z0-9])${escape(token)}`, 'i'))
}
function approvedIngredientPhoto(value) {
  try {
    const url = new URL(String(value || ''))
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''
  } catch { return '' }
}
function selectIngredientPhoto(candidates) {
  const ordered = candidates.filter(row => row.imageUrl && row.score > 0)
    .sort((a, b) => b.score - a.score || a.priority - b.priority || a.name.localeCompare(b.name))
  if (!ordered.length) return { photoMatches: [], groceryPhoto: null }
  // Group different pack sizes of the same ingredient, not different foods.
  const groups = new Map()
  for (const row of ordered) {
    const forms = ingredientLookupForms(row.name)
    const key = row.identity || forms[0]
    if (!groups.has(key)) groups.set(key, row)
  }
  const distinct = [...groups.values()]
  const best = distinct[0]
  // A unique normalized exact/alias match can auto-fill. A unique prefix or whole-word match
  // can also auto-fill; ambiguous results are explicitly selectable instead.
  const comparable = distinct.filter(row => best.score === 110 ? row.score === 110 : best.score >= 100 ? row.score >= 100 : true)
  const groceryPhoto = comparable.length === 1 && best.score >= 60 ? best : null
  return { photoMatches: distinct.slice(0, 20), groceryPhoto }
}

// Host-authorized, read-only ingredient search across approved sources.
router.get('/host/listing-packets/catalog/ingredients', ...readSecurity, wrap(async (req, res) => {
  const search = String(req.query?.search || '').trim()
  if (search.length < 2) return respond(res, { ingredients: [], photoMatches: [], groceryPhoto: null })
  if (search.length > 120) problem('Ingredient search is too long.')
  const requestedLimit = Number(req.query?.limit)
  const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(20, Math.floor(requestedLimit))) : 6
  const patterns = ingredientLookupPatterns([search])
  if (!patterns.length) return respond(res, { ingredients: [], photoMatches: [], groceryPhoto: null })
  const failures = []
  async function source(label, load) {
    try { return await load() }
    catch (error) {
      failures.push(label)
      console.warn(`[host ingredient lookup] ${label} unavailable`, error?.message || String(error))
      return []
    }
  }
  const rows = (await source('canonical ingredients', () => CanonicalIngredient.find({
    status: 'active', $or: [{ canonicalName: { $in: patterns } }, { aliases: { $in: patterns } }, { slug: { $in: patterns } }],
  }).select('_id canonicalName slug aliases attributes').sort({ canonicalName: 1 }).limit(250).lean()))
    .map(row => ({ ...row, score: ingredientLookupScore(search, [row.canonicalName, ...(row.aliases || []), row.slug]) }))
    .filter(row => row.score > 0).sort((a, b) => b.score - a.score || a.canonicalName.localeCompare(b.canonicalName))
  const exactRows = rows.filter(row => row.score >= 100)
  const expandedPatterns = ingredientLookupPatterns([search, ...exactRows.flatMap(row => [row.canonicalName, ...(row.aliases || [])])])
  const ids = rows.slice(0, 30).map(row => String(row._id))
  // Match approved grocery titles independently of canonical ingredient IDs.
  // Both last-approved snapshots and legacy approved packets are supported.
  const [groceries, versions, recipes] = await Promise.all([
    source('approved groceries', () => HostUnifiedListingPacket.find({ ...publicHostListingFilter(), $or: [
      { publishedPacket: { $exists: true, $ne: null }, $and: [
        { $or: [{ publishedType: 'grocery' }, { 'publishedPacket.type': 'grocery' }] },
        { $or: [{ publishedTitle: { $in: expandedPatterns } }, { 'publishedPacket.title': { $in: expandedPatterns } }] },
      ] },
      { publishedPacket: null, status: 'approved', type: 'grocery', $or: [{ title: { $in: expandedPatterns } }, { 'packet.title': { $in: expandedPatterns } }] },
    ] }).select('status type title packet publishedPacket publishedTitle publishedType approvedAt')
      .sort({ approvedAt: -1, _id: 1 }).limit(250).lean()),
    source('published products', () => ProductVersion.find({ publicationStatus: 'published', displayName: { $in: expandedPatterns }, 'images.0': { $exists: true } })
      .select('displayName images').sort({ publishedAt: -1, _id: 1 }).limit(250).lean()),
    ids.length ? source('approved recipe photos', () => {
      const eligible = { imageUrl: { $type: 'string', $ne: '' }, $or: [{ canonicalIngredientId: { $in: ids } }, { name: { $in: expandedPatterns } }] }
      return HostUnifiedListingPacket.find({ ...publicHostListingFilter(), $or: [
        { publishedPacket: { $exists: true, $ne: null }, 'publishedPacket.ingredients': { $elemMatch: eligible } },
        { publishedPacket: null, status: 'approved', 'packet.ingredients': { $elemMatch: eligible } },
      ] }).select('status packet.ingredients publishedPacket.ingredients approvedAt').sort({ approvedAt: -1 }).limit(100).lean()
    }) : Promise.resolve([]),
  ])
  const candidates = []
  const identityFor = name => {
    const forms = ingredientLookupForms(name)
    const matched = rows.filter(row => {
      const labels = [row.canonicalName, ...(row.aliases || [])].flatMap(ingredientLookupForms)
      return labels.includes(forms[0]) || (forms.length > 1 && forms.slice(1).every(form => labels.includes(form)))
    })
    return matched.length === 1 ? String(matched[0]._id) : ''
  }
  function add(name, imageUrl, imageSource, priority, id = '') {
    if (!name || !imageUrl) return
    const identity = id || identityFor(name)
    const canonical = rows.find(row => String(row._id) === identity)
    const score = Math.max(ingredientLookupScore(search, [name]), canonical?.score || 0)
    if (!score) return
    candidates.push({ name, imageUrl, imageSource, priority, score,
      identity: identity ? `canonical:${identity}` : '',
      // Only an exact approved canonical name/alias may attach an ID.
      id: canonical && canonical.score >= 100 ? identity : '' })
  }
  for (const row of rows) add(row.canonicalName, approvedIngredientPhoto(row.attributes?.approvedImageUrl), 'EPANTRY catalog', 0, String(row._id))
  for (const record of groceries) {
    const approved = publishedHostRecord(record)
    if (!approved || approved.type !== 'grocery' || (!record.publishedPacket && record.status !== 'approved')) continue
    const packet = approved.packet || {}
    const images = Array.isArray(packet.images) ? packet.images : []
    const roles = Array.isArray(packet.imageRoles) ? packet.imageRoles : []
    const front = roles.find(entry => entry?.role === 'front_of_pack' && images.includes(entry.url))
    const imageUrl = [front?.url, ...images].map(approvedIngredientPhoto).find(Boolean)
    add(packet.title || approved.title, imageUrl, 'EPANTRY approved grocery', 1)
  }
  for (const version of versions) add(version.displayName,
    (Array.isArray(version.images) ? version.images : []).map(entry => approvedIngredientPhoto(entry?.url)).find(Boolean), 'EPANTRY published product', 2)
  for (const record of recipes) {
    const entries = record.publishedPacket?.ingredients || (record.status === 'approved' ? record.packet?.ingredients : []) || []
    for (const entry of Array.isArray(entries) ? entries : []) {
      const id = String(entry?.canonicalIngredientId || '')
      const row = rows.find(row => String(row._id) === id)
      add(entry?.name, approvedIngredientPhoto(entry?.imageUrl), 'EPANTRY approved recipe', 3, row ? id : '')
    }
  }
  const { photoMatches, groceryPhoto } = selectIngredientPhoto(candidates)
  const ingredients = rows.slice(0, limit).map(row => {
    const id = String(row._id)
    const image = candidates.filter(photo => photo.identity === `canonical:${id}`).sort((a, b) => a.priority - b.priority)[0]
    return { id, canonicalName: row.canonicalName, slug: row.slug, aliases: row.aliases || [],
      imageUrl: image?.imageUrl || '', imageSource: image?.imageSource || '' }
  })
  if (failures.length === 3 && !ids.length && !photoMatches.length && !ingredients.length) problem('Ingredient lookup is temporarily unavailable.', 503)
  respond(res, { ingredients, photoMatches, groceryPhoto, lookupIncomplete: failures.length > 0 })
}))

// List only brands this Host business can represent in brand recipes.
router.get('/host/listing-packets/catalog/approved-brands', ...readSecurity, wrap(async (req, res) => {
  const organization = await MarketplaceOrganization.findOne({ ownerUserId: actor(req), status: 'active' }).select('_id').lean()
  if (!organization) return respond(res, { brands: [] })
  const now = new Date()
  const grants = await BrandAuthorityGrant.find({ organizationId: organization._id,
    status: 'active', scopes: 'brand_recipes', validFrom: { $lte: now },
    $or: [{ validUntil: null }, { validUntil: { $gt: now } }],
  }).select('brandId').lean()
  const ids = [...new Set(grants.map(row => String(row.brandId)))].filter(objectId)
  const brands = ids.length ? await Brand.find({ _id: { $in: ids }, status: 'active' }).select('_id name').sort({ name: 1 }).lean() : []
  respond(res, { brands: brands.map(brand => ({ id: String(brand._id), name: brand.name })) })
}))

// Read-only lookup, never a create or approval action.
router.get('/host/listing-packets/catalog/barcode', ...readSecurity, wrap(async (req, res) => {
  const gtin = String(req.query?.gtin || '').trim()
  if (!isValidGtin(gtin)) problem('Enter a valid product barcode to check the catalog.')
  const rows = await ProductVersion.find({ gtin, publicationStatus: 'published' })
    .select('_id displayName gtin').sort({ version: -1 }).limit(8).lean()
  respond(res, { matches: rows.map(row => ({
    id: String(row._id), title: row.displayName, barcode: row.gtin,
  })) })
}))

router.get('/host/listing-packets/catalog/published-products', ...readSecurity, wrap(async (req, res) => {
  const search = String(req.query?.search || '').trim()
  if (search.length < 3 || search.length > 120) return respond(res, { products: [] })
  const expression = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
  const now = new Date()
  const rows = await ProductVersion.find({ displayName: expression, publicationStatus: 'published',
    $and: [
      { $or: [{ effectiveFrom: null }, { effectiveFrom: { $lte: now } }] },
      { $or: [{ effectiveTo: null }, { effectiveTo: { $gt: now } }] },
    ],
  }).select('_id displayName netQuantity packId').sort({ publishedAt: -1 }).limit(12).lean()
  const available = []
  for (const row of rows) {
    try {
      const canonical = await validateOfferCanonicalPack(row.packId)
      if (String(canonical.currentVersion?._id) !== String(row._id)) continue
      available.push({ id: String(row._id), title: row.displayName,
        quantity: row.netQuantity?.value ?? null, unit: row.netQuantity?.unit || '' })
    } catch { /* Not an active, purchasable catalog identity. */ }
  }
  respond(res, { products: available })
}))

router.get('/host/listing-packets', ...readSecurity, wrap(async (req, res) => {
  const records = await HostUnifiedListingPacket.find({ ownerUserId: actor(req), deletedAt: null }).sort({ updatedAt: -1 }).limit(100)
  respond(res, { listings: records.map(serialize) })
}))
router.get('/host/listing-packets/:id', ...readSecurity, wrap(async (req, res) => {
  respond(res, { listing: serialize(await ownedRecord(req)) })
}))
router.get('/host/listing-packets/:id/selling-readiness', ...readSecurity, wrap(async (req, res) => {
  const record = await ownedRecord(req)
  const hasPublishedVersion = record.status === 'approved' || Boolean(record.publishedPacket)
  const approved = hasPublishedVersion ? publishedHostRecord(record.toObject()) : null
  const readiness = {
    approved: hasPublishedVersion, catalogLinked: false, hasOffer: false,
    packId: null, offerId: null, offerStatus: null, marketplacePath: null,
    message: 'Submit this listing for Super Admin approval before setting up sales.',
  }
  if (!approved) return respond(res, { readiness })
  // The published, approved packet controls live selling. Never use a Host's
  // pending revision to silently change pickup/delivery or service coverage.
  readiness.approvedSelling = {
    selling: {
      listPrice: approved.packet?.selling?.listPrice ?? null,
      salePrice: approved.packet?.selling?.salePrice ?? null,
      stockQuantity: approved.packet?.selling?.stockQuantity ?? null,
    },
    delivery: {
      fulfillment: approved.packet?.delivery?.fulfillment === 'pickup' ? 'pickup' : 'delivery',
      postalCodes: approved.packet?.delivery?.postalCodes || [],
    },
  }
  if (!isCommercialCatalogCandidate(approved.packet)) {
    readiness.message = 'This recipe is shared with customers and is not a sellable product.'
    return respond(res, { readiness })
  }
  const catalog = await resolveRecordPublishedCatalog(record.toObject())
  if (!catalog) {
    readiness.message = 'This listing was approved before one-step selling. Send the saved listing to Super Admin once more; approval will publish its pack and activate selling automatically.'
    return respond(res, { readiness })
  }
  const packId = catalog.packId
  readiness.catalogLinked = true
  readiness.packId = packId
  readiness.marketplacePath = `/host/marketplace?packId=${packId}`
  const organization = await MarketplaceOrganization.findOne({ ownerUserId: actor(req), status: 'active' })
    .select('_id').lean()
  if (!organization) {
    readiness.message = 'Your business must be active before you can set prices and stock.'
    return respond(res, { readiness })
  }
  const offer = await HostOffer.findOne({ organizationId: organization._id,
    packId, status: { $in: ['draft', 'active', 'paused'] },
  }).select('_id status').lean()
  if (offer) {
    readiness.hasOffer = true
    readiness.offerId = String(offer._id)
    readiness.offerStatus = offer.status
    readiness.marketplacePath = `/host/marketplace?editOffer=${String(offer._id)}`
    readiness.message = offer.status === 'active'
      ? 'Approved and ready to sell. Price, stock and delivery were activated with Super Admin approval.'
      : 'Your offer is saved. Complete its price, stock and delivery checks to start selling.'
  } else {
    readiness.message = 'Your product is linked to the approved catalog. Set up an offer, price and stock to start selling.'
  }
  respond(res, { readiness })
}))

router.post('/host/listing-packets', ...writeSecurity, wrap(async (req, res) => {
  const { ownerUserId, workspaceType } = context(req)
  const packet = await cleanIncoming(req.body?.packet, workspaceType, false, ownerUserId)
  const record = await HostUnifiedListingPacket.create({ ownerUserId, workspaceType, type: packet.type, title: packet.title, packet })
  respond(res, { listing: serialize(record) }, 201)
}))
router.patch('/host/listing-packets/:id', ...writeSecurity, wrap(async (req, res) => {
  const record = await ownedRecord(req)
  if (!['draft', 'changes_requested', 'approved'].includes(record.status)) problem('Submitted listings are locked until Super Admin requests corrections.', 409)
  // A Host revision never changes the last Super Admin-approved public snapshot.
  const revisingApproved = record.status === 'approved'
  const packet = await cleanIncoming(req.body?.packet, record.workspaceType, false, record.ownerUserId)
  if (revisingApproved) {
    // Pre-snapshot approved listings are upgraded on their first edit.
    record.publishedPacket ||= structuredClone(record.packet)
    record.publishedTitle ||= record.title
    record.publishedType ||= record.type
    record.publishedRevision ||= record.reviewRevision
    record.status = 'draft'
    record.reviewNote = ''
    record.correctionSection = ''
  }
  record.packet = packet
  record.type = packet.type
  record.title = packet.title
  await record.save()
  respond(res, { listing: serialize(record) })
}))
// Restricted Host update. Preserve the last approved public revision until
// a Super Admin accepts the pending revision, including for legacy records.
router.post('/host/listing-packets/:id/section-revision', ...writeSecurity, wrap(async (req, res) => {
  const record = await ownedRecord(req)
  if (!['submitted_for_review', 'approved', 'rejected'].includes(record.status)) {
    problem('Use Save full draft for an editable draft or changes-requested listing.', 409)
  }
  const edits = req.body?.sections
  const editKeys = ['nutrition', 'allergens', 'dietary', 'selling', 'delivery', 'shareRecipe']
  if (!edits || typeof edits !== 'object' || Array.isArray(edits) ||
      !Object.keys(edits).length || Object.keys(edits).some((key) => !editKeys.includes(key))) {
    problem('Only recipe sharing, Food facts & allergens, and Selling & delivery can be updated here.')
  }
  // A Host can explicitly publish SAVED recipe contents, but cannot silently
  // expose another revision or turn recipe sharing off through this shortcut.
  // Keep this request separate from any other section edits for clear consent.
  const sharingSavedRecipe = Object.prototype.hasOwnProperty.call(edits, 'shareRecipe')
  if (sharingSavedRecipe) {
    if (Object.keys(edits).length !== 1 || edits.shareRecipe !== true || record.status !== 'approved' ||
        record.type === 'grocery' || record.packet?.shareRecipe === true) {
      problem('Only an approved recipe with private cooking details can request publication of its saved recipe.', 409)
    }
    if (!Array.isArray(record.packet?.ingredients) || !record.packet.ingredients.length ||
        record.packet.ingredients.some((item) => !String(item?.name || '').trim() || !(Number(item?.quantity) > 0)) ||
        !Array.isArray(record.packet?.steps) || !record.packet.steps.length ||
        record.packet.steps.some((step) => !String(step?.instruction || '').trim())) {
      problem('Saved ingredients or cooking steps are incomplete. Edit this listing before requesting recipe sharing.', 409)
    }
  }
  if (JSON.stringify(edits).length > 40_000) problem('Updated listing details exceed the permitted size.')
  const updatedCandidate = { ...record.packet }
  for (const key of editKeys) {
    if (Object.prototype.hasOwnProperty.call(edits, key)) updatedCandidate[key] = edits[key]
  }
  // Full validation makes sure the revised listing is still eligible for review.
  const normalized = await cleanIncoming(updatedCandidate, record.workspaceType, true, record.ownerUserId)
  await validateCatalogMatch(normalized)
  await validateBrandAuthority(normalized, actor(req))
  // Keep all identity, photo, video, ingredient and step data EXACTLY as they were.
  const safePacket = { ...record.packet }
  for (const key of editKeys) safePacket[key] = normalized[key]
  const previousStatus = record.status
  const now = new Date()
  if (previousStatus === 'approved') {
    record.publishedPacket ||= structuredClone(record.packet)
    record.publishedTitle ||= record.title
    record.publishedType ||= record.type
    record.publishedRevision ||= record.reviewRevision
  }
  record.packet = safePacket
  record.status = 'submitted_for_review'
  record.submittedAt = now
  if (!record.publishedPacket) record.approvedAt = null
  record.reviewedAt = null
  record.reviewedByUserId = null
  record.correctionSection = ''
  record.reviewNote = ''
  record.reviewHistory.push({
    decision: 'submitted_for_review', actorUserId: actor(req), at: now,
    note: sharingSavedRecipe
      ? 'Host explicitly requested publication of saved ingredients and cooking steps.'
      : `Host updated food facts / selling details from ${previousStatus}.`,
  })
  await record.save()
  await stageListingIngredientsBestEffort(record.packet)
  await notifyActiveSuperAdminsBestEffort({
    triggerType: 'host_unified_listing_submitted', reasonCode: 'host_unified_listing_submission',
    explanation: sharingSavedRecipe
      ? `Host requested to share the saved recipe for ${record.title || 'a listing'}; Super Admin review is required.`
      : `Host updated food facts / selling details for ${record.title || 'a listing'}; Super Admin review is required.`,
    relatedEntityType: 'host_unified_listing', relatedEntityId: String(record.id),
    sourceDomain: 'host_operations', sourceVersion: `host-unified-v${record.reviewRevision + 1}`,
    dedupeScope: `host-unified-section-revision:${record.id}:${record.reviewHistory.length}`,
  })
  respond(res, { listing: serialize(record) })
}))

// Host may remove any OWN listing. Keep review history and the database record
// intact, while hiding it from Host history, discovery and active admin queues.
router.delete('/host/listing-packets/:id', ...writeSecurity, wrap(async (req, res) => {
  if (!objectId(req.params.id)) problem('Invalid listing identifier.')
  const record = await HostUnifiedListingPacket.findOneAndUpdate(
    { _id: req.params.id, ownerUserId: actor(req), deletedAt: null },
    { $set: { deletedAt: new Date(), deletedByUserId: actor(req) } },
    { new: true, runValidators: true },
  )
  if (!record) problem('Listing not found in this Host workspace.', 404)
  respond(res, { id: String(record.id), removed: true })
}))
router.post('/host/listing-packets/:id/submit', ...writeSecurity, wrap(async (req, res) => {
  const record = await ownedRecord(req)
  if (!['draft', 'changes_requested'].includes(record.status)) problem('This listing has already been submitted.', 409)
  const packet = await cleanIncoming(record.packet, record.workspaceType, true, record.ownerUserId)
  await validateCatalogMatch(packet)
  await validateBrandAuthority(packet, actor(req))
  bindListingIngredientIdentities(packet, await previewListingIngredients(mongoose.connection.db, packet))
  record.packet = packet
  record.status = 'submitted_for_review'
  record.submittedAt = new Date()
  record.reviewNote = ''
  record.correctionSection = ''
  record.reviewHistory.push({ decision: 'submitted_for_review', actorUserId: actor(req), at: new Date() })
  await record.save()
  await stageListingIngredientsBestEffort(record.packet)
  await notifyActiveSuperAdminsBestEffort({
    triggerType: 'host_unified_listing_submitted', reasonCode: 'host_unified_listing_submission',
    explanation: `Host submitted ${record.title || 'a listing'} for review.`,
    relatedEntityType: 'host_unified_listing', relatedEntityId: String(record.id),
    sourceDomain: 'host_operations', sourceVersion: `host-unified-v${record.reviewRevision + 1}`,
    dedupeScope: `host-unified-submit:${record.id}:${record.reviewRevision + 1}`,
  })
  respond(res, { listing: serialize(record) })
}))
// Existing approved listings can be sent through the SAME single-step review
// without making the Host re-enter any ingredients, media, price or stock.
// The previously approved public snapshot remains live until this decision.
router.post('/host/listing-packets/:id/resubmit-for-selling', ...writeSecurity, wrap(async (req, res) => {
  const record = await ownedRecord(req)
  if (record.status !== 'approved' || !needsCommercialPublication(record.packet)) {
    problem('Only an approved sellable listing can be resent for one-step selling approval.', 409)
  }
  const packet = await cleanIncoming(record.packet, record.workspaceType, true, record.ownerUserId)
  const alreadyLinked = await resolveRecordPublishedCatalog(record.toObject())
  if (alreadyLinked?.packId) {
    const org = await MarketplaceOrganization.findOne({ ownerUserId: actor(req), status: 'active' }).select('_id').lean()
    const activeOffer = org ? await HostOffer.findOne({ organizationId: org._id,
      packId: alreadyLinked.packId, status: 'active' }).select('_id').lean() : null
    if (activeOffer) problem('This item is already active for customer selling. Submit only actual changes for review.', 409)
  }
  // Host resubmission never changes the submitted content, and is not approval.
  // Existing publication is retained until the reviewer accepts the resubmission.
  if (!record.publishedPacket) {
    record.publishedPacket = structuredClone(record.packet)
    record.publishedTitle = record.title
    record.publishedType = record.type
  }
  bindListingIngredientIdentities(packet, await previewListingIngredients(mongoose.connection.db, packet))
  record.packet = packet
  record.status = 'submitted_for_review'
  record.submittedAt = new Date()
  record.reviewedAt = null
  record.reviewNote = ''
  record.correctionSection = ''
  record.reviewHistory.push({ decision: 'submitted_for_review', actorUserId: actor(req),
    at: new Date(), note: 'Resubmitted existing approved listing for one-step selling activation.' })
  await record.save()
  await stageListingIngredientsBestEffort(record.packet)
  await notifyActiveSuperAdminsBestEffort({
    triggerType: 'host_unified_listing_submitted', reasonCode: 'host_unified_listing_submission',
    explanation: `Host requests one-step selling approval for ${record.title}.`,
    relatedEntityType: 'host_unified_listing', relatedEntityId: String(record.id),
    sourceDomain: 'host_operations', sourceVersion: `host-unified-v${record.reviewRevision + 1}`,
    dedupeScope: `host-unified-one-step-selling:${record.id}:${record.reviewHistory.length}`,
  })
  respond(res, { listing: serialize(record) })
}))

router.post('/host/listing-packets/bulk', ...writeSecurity, wrap(async (req, res) => {
  const { ownerUserId, workspaceType } = context(req)
  const raw = req.body?.packets
  if (!Array.isArray(raw) || !raw.length || raw.length > 25) problem('Import between 1 and 25 food listings per batch.')
  const packets = await Promise.all(raw.map(item => cleanIncoming(item, workspaceType, false, ownerUserId)))
  const bulkBatchId = `bulk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  const records = await HostUnifiedListingPacket.insertMany(packets.map((packet) => ({
    ownerUserId, workspaceType, type: packet.type, title: packet.title, packet, bulkBatchId,
  })), { ordered: true })
  respond(res, { listings: records.map(serialize), bulkBatchId }, 201)
}))
// Admin queue. Root Super Admin is required for all decisions, with existing
// admin MFA, CSRF, anti-impersonation and active-session middleware preserved.
// Secured Super Admin queue. Ordinary approval requests keep their original
// non-draft behavior. The Bulk Overview mode explicitly includes Host-imported
// drafts so the reviewer can SEE what was saved, not mistakenly treat 0 pending
// approvals as 0 imported listings. Drafts are read-only to Super Admin: Host
// must still submit each item through its validated /submit action.
router.get('/admin/host-listing-packets', ...adminSecurity, superAdminOnly, wrap(async (req, res) => {
  const bulkOverview = req.query.bulkOnly === '1' && req.query.includeDrafts === '1'
  const requestedStatus = String(req.query.status || '')
  const knownStatuses = ['draft', 'submitted_for_review', 'changes_requested', 'approved', 'rejected']
  const filter = { deletedAt: null }
  if (bulkOverview) {
    // Imported Excel/ZIP packets have an explicit backend-assigned bulkBatchId.
    // The 100-item frontend import is persisted as <=25-item server batches.
    filter.bulkBatchId = { $type: 'string', $ne: '' }
    if (knownStatuses.includes(requestedStatus)) filter.status = requestedStatus
  } else {
    // Backwards compatible: the normal Host approvals page never includes drafts.
    filter.status = knownStatuses.slice(1).includes(requestedStatus)
      ? requestedStatus : { $ne: 'draft' }
  }
  const limit = bulkOverview ? 500 : 150
  const rows = await HostUnifiedListingPacket.find(filter)
    .sort(bulkOverview ? { updatedAt: -1, _id: -1 } : { submittedAt: -1, _id: -1 })
    .limit(limit)
  if (!bulkOverview) return respond(res, { listings: rows.map(serialize) })
  const total = await HostUnifiedListingPacket.countDocuments(filter)
  respond(res, {
    mode: 'bulk_overview',
    listings: rows.map(serialize),
    total,
    returned: rows.length,
    hasMore: total > rows.length,
    draftApprovalAllowed: false,
  })
}))
router.get('/admin/host-listing-packets/:id', ...adminSecurity, superAdminOnly, wrap(async (req, res) => {
  if (!objectId(req.params.id)) problem('Invalid listing identifier.')
  const record = await HostUnifiedListingPacket.findOne({ _id: req.params.id, deletedAt: null })
  if (!record) problem('Listing not found.', 404)
  respond(res, { listing: serialize(record) })
}))
// Review the exact submitted packet; the hash binds the preview to the listing and evidence state.
router.get('/admin/host-listing-packets/:id/ingredient-intelligence', ...adminSecurity, superAdminOnly, wrap(async (req,res) => {
  if (!objectId(req.params.id)) problem('Invalid listing identifier.')
  const record=await HostUnifiedListingPacket.findOne({_id:req.params.id,deletedAt:null}).lean()
  if(!record) problem('Listing not found.',404)
  const preview=await previewListingIngredients(mongoose.connection.db, record.packet)
  respond(res,{preview,reviewHash:reviewFingerprint(record,preview)})
}))
// Existing staging collection, not another canonical database. Raw source terms stay pending until reviewed.
const candidateKinds=['host_unknown_ingredient','editorial_identity_proposal','source_food_observation','source_ontology_term']
const reviewText=(value,max=200)=>typeof value==='string'?value.trim().slice(0,max):''
const escapePattern=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
router.get('/admin/ingredient-intelligence/candidates', ...adminSecurity, superAdminOnly, requireAdminPermission('catalog.read'), wrap(async(req,res)=>{
  const search=reviewText(req.query.search), kind=reviewText(req.query.kind,60)||'host_unknown_ingredient'
  if(!candidateKinds.includes(kind)) problem('Choose a valid source type.')
  if(kind!=='host_unknown_ingredient' && search.length<2) return respond(res,{candidates:[],searchRequired:true})
  const filter={kind,reviewStatus:'pending',...(search?{originalName:{$regex:escapePattern(search),$options:'i'}}:{})}
  const candidates=await mongoose.connection.db.collection('ingredientImportCandidates').find(filter,{projection:{kind:1,originalName:1,sourceName:1,sourceUri:1,externalReference:1,canonicalIngredientId:1,proposedIdentity:1,allergenProposals:1,reviewStatus:1}}).sort({_id:1}).limit(40).toArray()
  respond(res,{candidates})
}))
router.get('/admin/ingredient-intelligence/master', ...adminSecurity, superAdminOnly, requireAdminPermission('catalog.read'), wrap(async(req,res)=>{
  const search=reviewText(req.query.search)
  const [ingredients,allergens]=await Promise.all([
    search.length>=2?CanonicalIngredient.find({status:'active',$or:[{canonicalName:{$regex:escapePattern(search),$options:'i'}},{aliases:{$regex:escapePattern(search),$options:'i'}}]}).select('_id canonicalName slug aliases parentId').sort({canonicalName:1}).limit(40).lean():[],
    Allergen.find({status:'active'}).select('_id key canonicalName').sort({canonicalName:1}).lean()
  ])
  const ingredientId=reviewText(req.query.ingredientId,80)
  let relations=[]
  if(objectId(ingredientId)){
    const rows=await IngredientRelation.find({canonicalIngredientId:ingredientId,status:{$in:['draft','active']}}).sort({createdAt:-1}).limit(100).lean()
    const evidence=await EvidenceSource.find({_id:{$in:rows.map(row=>row.evidenceSourceId).filter(Boolean)}}).select('_id entityType entityId sourceName sourceUri evidenceState metadata').lean()
    const sources=new Map(evidence.map(row=>[String(row._id),row]))
    relations=rows.map(row=>({...row,evidence:sources.get(String(row.evidenceSourceId))||null}))
  }
  respond(res,{ingredients,allergens,relations})
}))
router.post('/admin/ingredient-intelligence/candidates/review', ...adminWrite, superAdminOnly, requireAdminPermission('catalog.mutate'), wrap(async(req,res)=>{
  const candidateId=reviewText(req.body?.candidateId,500), name=reviewText(req.body?.canonicalName), note=reviewText(req.body?.reason,1000)
  const candidates=mongoose.connection.db.collection('ingredientImportCandidates')
  const candidate=await candidates.findOne({_id:candidateId,kind:{$in:candidateKinds},reviewStatus:'pending'})
  if(!candidate) problem('Candidate is no longer pending. Refresh the queue.',409)
  if(note.length<10) problem('Record the evidence or reason for your review.')
  const action=req.body?.action
  if(action==='reject') {
    // Editorial records support M2 hints; rejecting a source candidate must not silently disable an existing canonical identity.
    if(candidate.kind==='editorial_identity_proposal') problem('Review editorial allergen proposals separately; do not reject the linked identity.')
    const result=await candidates.updateOne({_id:candidateId,reviewStatus:'pending'},{$set:{reviewStatus:'rejected',reviewReason:note,reviewedByUserId:actor(req),reviewedAt:new Date()}})
    if(!result.modifiedCount) problem('Candidate changed. Refresh the queue.',409)
    return respond(res,{reviewed:true})
  }
  if(action!=='link' && action!=='create') problem('Choose link or create.')
  if(candidate.kind==='editorial_identity_proposal') problem('Editorial identities are already imported; review their allergen proposals separately.')
  const existing=await CanonicalIngredient.find({}).select('_id canonicalName aliases slug status').lean()
  let identity
  if(action==='link') {
    identity=existing.find(row=>String(row._id)===String(req.body?.ingredientId)&&row.status==='active')
    if(!identity) problem('Choose an active master ingredient.')
    // A Host unknown can be explicitly reviewed as an equivalent name. External source observations remain references only.
    if(candidate.kind==='host_unknown_ingredient'){
      const alias=reviewText(candidate.originalName)
      if(exactIdentityRows(existing,alias).some(row=>String(row._id)!==String(identity._id))) problem('Host name conflicts with another master identity.',409)
      if(!exactIdentityRows([identity],alias).length) await CanonicalIngredient.updateOne({_id:identity._id,status:'active'},{$addToSet:{aliases:alias},$set:{updatedByUserId:actor(req)}})
    }
  } else {
    const slug=normalizeCatalogSlug(name)
    if(!name || !ingredientIntelligenceKey(name) || !slug || slug.length>250) problem('Enter a valid canonical ingredient name.')
    if(exactIdentityRows(existing,name).length || existing.some(row=>row.slug===slug)) problem('That identity already exists or conflicts. Link or review the existing ingredient instead.',409)
    const aliases=candidate.kind==='host_unknown_ingredient'&&ingredientIntelligenceKey(candidate.originalName)!==ingredientIntelligenceKey(name)?[reviewText(candidate.originalName)]:[]
    if(aliases.some(alias=>exactIdentityRows(existing,alias).length)) problem('Host name conflicts with an existing master identity.',409)
    const created=await createCanonicalIngredient({canonicalName:name,slug,aliases,status:'active',attributes:{ingredientIntelligence:{sourceCandidateId:candidateId,identityReviewReason:note}}},req.currentUser)
    identity={_id:created.id,canonicalName:created.canonicalName}
  }
  const result=await candidates.updateOne({_id:candidateId,reviewStatus:'pending'},{$set:{reviewStatus:'linked',canonicalIngredientId:new mongoose.Types.ObjectId(String(identity._id)),reviewReason:note,reviewedByUserId:actor(req),reviewedAt:new Date()}})
  if(!result.modifiedCount) problem('Candidate changed during review. Check the master before retrying.',409)
  respond(res,{reviewed:true,ingredientId:String(identity._id)})
}))
router.post('/admin/ingredient-intelligence/master/aliases', ...adminWrite, superAdminOnly, requireAdminPermission('catalog.mutate'), wrap(async(req,res)=>{
  const ingredientId=reviewText(req.body?.ingredientId,80), alias=reviewText(req.body?.alias)
  if(!objectId(ingredientId) || !ingredientIntelligenceKey(alias)) problem('Choose an ingredient and a valid alias.')
  const rows=await CanonicalIngredient.find({}).select('_id canonicalName aliases status').lean()
  const target=rows.find(row=>String(row._id)===ingredientId&&row.status==='active')
  if(!target) problem('Active ingredient not found.',404)
  if(exactIdentityRows(rows,alias).some(row=>String(row._id)!==ingredientId)) problem('Alias belongs to another identity. Review the conflict.',409)
  if(!exactIdentityRows([target],alias).length) await CanonicalIngredient.updateOne({_id:ingredientId,status:'active'},{$addToSet:{aliases:alias},$set:{updatedByUserId:actor(req)}})
  respond(res,{saved:true})
}))
router.post('/admin/ingredient-intelligence/master/parent', ...adminWrite, superAdminOnly, requireAdminPermission('catalog.mutate'), wrap(async(req,res)=>{
  const ingredientId=reviewText(req.body?.ingredientId,80), parentId=reviewText(req.body?.parentId,80)
  if(!objectId(ingredientId)||!objectId(parentId)||ingredientId===parentId) problem('Choose a different active parent ingredient.')
  const rows=await CanonicalIngredient.find({status:'active'}).select('_id parentId').lean()
  const map=new Map(rows.map(row=>[String(row._id),row]));const target=map.get(ingredientId)
  if(!target||!map.has(parentId)) problem('Choose active ingredients.')
  if(target.parentId&&String(target.parentId)!==parentId) problem('An existing parent is assigned. Review it in the governed catalog first.',409)
  const seen=new Set([ingredientId]);let current=parentId
  while(current){if(seen.has(current)||!map.has(current)||seen.size>=10) problem('Invalid or circular hierarchy.',409);seen.add(current);current=String(map.get(current).parentId||'')}
  // Existing catalog service keeps parent validation and audit attribution.
  await updateCanonicalIngredient(ingredientId,{parentId},req.currentUser)
  respond(res,{saved:true})
}))
router.post('/admin/ingredient-intelligence/master/allergen-draft', ...adminWrite, superAdminOnly, requireAdminPermission('catalog.mutate'), requireAdminPermission('trust_safety.mutate'), wrap(async(req,res)=>{
  const ingredientId=reviewText(req.body?.ingredientId,80), allergenId=reviewText(req.body?.allergenId,80), relationType=reviewText(req.body?.relationType,30)
  const sourceName=reviewText(req.body?.sourceName,250), sourceUri=reviewText(req.body?.sourceUri,2000), reason=reviewText(req.body?.reason,1000)
  let url;try{url=new URL(sourceUri)}catch{}
  if(!objectId(ingredientId)||!objectId(allergenId)||!['contains','may_contain','cross_contact'].includes(relationType)||!sourceName||!url||url.protocol!=='https:'||reason.length<20||req.body?.evidenceReviewed!==true) problem('Supply specific reviewed ingredient evidence, an HTTPS source and a reason of at least 20 characters.')
  const [ingredient,allergen,existing]=await Promise.all([CanonicalIngredient.findOne({_id:ingredientId,status:'active'}).lean(),Allergen.findOne({_id:allergenId,status:'active'}).lean(),IngredientRelation.findOne({canonicalIngredientId:ingredientId,allergenId,relationType,status:{$in:['draft','active']}}).lean()])
  if(!ingredient||!allergen) problem('Choose active ingredient and allergen records.')
  if(existing) problem('A draft or active link already exists. Review the existing relationship.',409)
  const evidence=await createEvidenceSource({entityType:'ingredient',entityId:ingredientId,sourceType:'admin_entry',sourceName,sourceUri,evidenceState:'verified_source',capturedAt:new Date(),metadata:{reviewReason:reason,scope:'specific_ingredient_allergen_claim',reviewedByUserId:String(actor(req))}},req.currentUser)
  const relation=await createIngredientRelationDraft({canonicalIngredientId:ingredientId,allergenId,relationType,evidenceState:'verified_source',evidenceSourceId:evidence.id,effectiveFrom:null,effectiveTo:null,changeReason:reason,notes:'M3 maker reviewed evidence; independent activation required.'},req.currentUser)
  respond(res,{relationId:String(relation._id),status:'draft'},201)
}))

// Link a Super Admin-published canonical version after its separate evidence review.
// No Product/Pack is created, no offer is activated, and no price is trusted here.
router.post('/admin/host-listing-packets/:id/link-catalog', ...adminWrite, superAdminOnly, wrap(async (req, res) => {
  if (!objectId(req.params.id)) problem('Invalid listing identifier.')
  const versionId = String(req.body?.productVersionId || '').trim()
  if (!objectId(versionId)) problem('Choose a published catalog product.')
  const record = await HostUnifiedListingPacket.findOne({ _id: req.params.id, deletedAt: null })
  if (!record || !(record.status === 'approved' || record.publishedPacket)) problem('Approve this listing first.', 409)
  const current = publishedHostRecord(record.toObject())
  if (!isCommercialCatalogCandidate(current.packet)) problem('Only sellable items can be linked to a catalog product.', 409)
  const packet = structuredClone(current.packet)
  packet.catalogProductVersionId = versionId
  await validateCatalogMatch(packet)
  const previousPublishedId = String(current.packet.catalogProductVersionId || '')
  if (previousPublishedId && previousPublishedId !== versionId) {
    problem('A different approved product is already linked. Review the identity change as a new listing revision.', 409)
  }
  // A pending Host revision must not be promoted by this catalog operation.
  const matched = await HostUnifiedListingPacket.findOneAndUpdate(
    { _id: record._id, reviewRevision: record.reviewRevision, deletedAt: null },
    { $set: { publishedPacket: packet,
        // Keep an approved Host editor in sync; do not touch a pending revision.
        ...(record.status === 'approved' ? { packet } : {}),
        publishedTitle: current.title, publishedType: current.type,
        catalogLinkedAt: new Date(), catalogLinkedByUserId: actor(req) } },
    { new: true, runValidators: true },
  )
  if (!matched) problem('The listing changed. Refresh before linking its product.', 409)
  respond(res, { listing: serialize(matched), catalogLinked: true })
}))

// Create a canonical catalog draft ONLY from evidence already reviewed through
// the existing NPI governance process. The result is NOT automatically published
// or activated for sale; independent catalog publication is still required.
router.post('/admin/host-listing-packets/:id/catalog-draft', ...adminWrite, superAdminOnly, wrap(async (req, res) => {
  if (!objectId(req.params.id)) problem('Invalid listing identifier.')
  const npiDraftId = String(req.body?.npiDraftId || '').trim()
  const categoryName = String(req.body?.categoryName || '').trim()
  if (!objectId(npiDraftId)) problem('Choose a reviewed product evidence record.')
  if (categoryName.length < 2 || categoryName.length > 180) problem('Enter the approved product category name.')
  const record = await HostUnifiedListingPacket.findOne({ _id: req.params.id, deletedAt: null })
  if (!record || !(record.status === 'approved' || record.publishedPacket)) problem('Approve this listing first.', 409)
  const approved = publishedHostRecord(record.toObject())
  if (approved.type !== 'grocery') problem('Product evidence publication is only available for grocery listings.', 409)
  const organization = await MarketplaceOrganization.findOne({ ownerUserId: record.ownerUserId, status: 'active' }).select('_id').lean()
  if (!organization) problem('The listing Host must have an active business.', 409)
  const npiDraft = await CommunityProductDraft.findOne({
    _id: npiDraftId,
    organizationId: organization._id,
    createdByUserId: record.ownerUserId,
    status: 'approved_for_catalog', readyForCatalog: true,
  }).select('_id barcode candidateFields catalogProductVersionId').lean()
  if (!npiDraft) problem('Select this Host’s approved product evidence record.', 409)
  const expectedBarcode = String(approved.packet?.selling?.barcode || '').trim()
  const evidenceBarcode = String(npiDraft.barcode || npiDraft.candidateFields?.gtin?.value || '').trim()
  if (expectedBarcode && expectedBarcode !== evidenceBarcode) problem('This evidence record has a different product barcode.', 409)
  const evidenceName = String(npiDraft.candidateFields?.displayName?.value || '').trim().toLowerCase().replace(/\s+/g, ' ')
  const listingName = String(approved.title || '').trim().toLowerCase().replace(/\s+/g, ' ')
  if (!evidenceName || evidenceName !== listingName) problem('The evidence product name must match the approved listing.', 409)
  const result = await materializeNpiDraftToCatalog({
    draftId: npiDraft._id, categoryName, packType: 'other',
    reason: 'Approved Host listing product evidence handoff',
    actorUser: req.currentUser, adminAuthorization: req.adminAuthorization, requestId: req.requestId,
  })
  // Revisions submitted during the handoff cannot inherit an obsolete match.
  const linked = await HostUnifiedListingPacket.updateOne({
    _id: record._id, publishedRevision: record.publishedRevision, deletedAt: null,
  }, { $set: { catalogNpiDraftId: npiDraft._id } })
  if (!linked.matchedCount) problem('The listing changed during catalog review. Refresh and check its latest approved version.', 409)
  respond(res, { handoff: result, catalogReviewRequired: true })
}))

// Final catalog publication uses exactly the same evidence, duplicate and hierarchy
// checks as Catalog governance. Never turn a Host's declared stock/price into an offer.
// Only the approved public revision is eligible; private pending edits stay private.
router.post('/admin/host-listing-packets/:id/publish-catalog', ...adminWrite, superAdminOnly, requireAdminPermission('catalog.publish'), wrap(async (req, res) => {
  if (!objectId(req.params.id)) problem('Invalid listing identifier.')
  const npiDraftId = String(req.body?.npiDraftId || '').trim()
  const reason = String(req.body?.reason || '').trim()
  if (!objectId(npiDraftId)) problem('Choose this listing’s reviewed product evidence record.')
  if (reason.length < 10 || reason.length > 1200) problem('Describe the evidence and reason for publication (10–1200 characters).')
  const record = await HostUnifiedListingPacket.findOne({ _id: req.params.id, deletedAt: null })
  if (!record || !(record.status === 'approved' || record.publishedPacket)) problem('Approve this listing first.', 409)
  const reviewed = publishedHostRecord(record.toObject())
  if (reviewed.type !== 'grocery') problem('Only approved grocery products can be published through this catalog evidence path.', 409)
  if (record.catalogNpiDraftId && String(record.catalogNpiDraftId) !== npiDraftId) {
    problem('A different product evidence record is already linked. Review the identity change before publication.', 409)
  }
  const organization = await MarketplaceOrganization.findOne({ ownerUserId: record.ownerUserId, status: 'active' }).select('_id').lean()
  if (!organization) problem('An active Host business is required.', 409)
  const npiDraft = await CommunityProductDraft.findOne({
    _id: npiDraftId, organizationId: organization._id, createdByUserId: record.ownerUserId,
    status: 'approved_for_catalog', readyForCatalog: true,
  }).select('barcode candidateFields catalogProductVersionId').lean()
  if (!npiDraft || !npiDraft.catalogProductVersionId) problem('First create the catalog draft from reviewed product evidence.', 409)
  const id = String(npiDraft.catalogProductVersionId)
  const alreadyLinked = String(reviewed.packet?.catalogProductVersionId || '')
  if (alreadyLinked && alreadyLinked !== id) {
    problem('A different catalog identity is already approved. Submit an identity revision for review.', 409)
  }
  const version = await ProductVersion.findById(id).select('_id packId displayName gtin netQuantity publicationStatus').lean()
  if (!version || !['in_review', 'published'].includes(version.publicationStatus)) {
    problem('Submit the canonical product version for catalog review first.', 409)
  }
  const listedBarcode = String(reviewed.packet?.selling?.barcode || '').trim()
  if ((listedBarcode && listedBarcode !== version.gtin) || !matchesCatalogProductIdentity(reviewed.packet, version)) {
    problem('The reviewed canonical product identity does not match this Host listing.', 409)
  }
  if (version.publicationStatus === 'in_review') {
    const duplicates = await findProductVersionDuplicateCandidates(id)
    if (duplicates.candidates?.length) problem('Resolve duplicate catalog product candidates before publication.', 409)
    await publishProductVersion({ versionId: id, reasonCode: 'catalog.governance', reasonDetails: reason,
      actorUser: req.currentUser, adminAuthorization: req.adminAuthorization, requestId: req.requestId })
  }
  // Publication and Host link are separately recoverable: a retry re-links an
  // already-published version without publishing it or charging a customer twice.
  const publishedPacket = { ...reviewed.packet, catalogProductVersionId: id }
  await validateCatalogMatch(publishedPacket)
  const linked = await HostUnifiedListingPacket.findOneAndUpdate({
    _id: record._id, publishedRevision: record.publishedRevision, deletedAt: null,
    $or: [{ catalogNpiDraftId: null }, { catalogNpiDraftId: npiDraftId }],
  }, { $set: { publishedPacket, publishedTitle: reviewed.title, publishedType: reviewed.type,
      catalogNpiDraftId: npiDraftId, catalogLinkedAt: new Date(), catalogLinkedByUserId: actor(req),
      ...(record.status === 'approved' ? { packet: publishedPacket } : {}) } }, { new: true, runValidators: true })
  if (!linked) problem('The approved listing changed during publication. Refresh and retry linking; the catalog version is preserved.', 409)
  respond(res, { listing: serialize(linked), catalogPublished: true, catalogLinked: true,
    productVersionId: id, packId: String(version.packId) })
}))

router.post('/admin/host-listing-packets/:id/decision', ...adminWrite, superAdminOnly, wrap(async (req, res) => {
  if (!objectId(req.params.id)) problem('Invalid listing identifier.')
  const decision = String(req.body?.decision || '')
  const note = String(req.body?.note || '').trim().slice(0, 1500)
  const section = String(req.body?.section || '').trim()
  if (!['approved', 'changes_requested', 'rejected'].includes(decision)) problem('Choose a valid review decision.')
  if (decision !== 'approved' && note.length < 5) problem('Explain what needs changing or why this listing was rejected.')
  if (section && !SECTIONS.has(section)) problem('Choose a valid correction section.')
  const now = new Date()
  const reviewerId = actor(req)
  let record = null
  let commercial = false
  let ingredientReview = null, reviewedVersion = null
  if (decision === 'approved') {
    // Review the exact submitted version. In particular, a Host revision must
    // never rewrite a previously approved version without governance.
    const candidate = await HostUnifiedListingPacket.findOne({ _id: req.params.id,
      status: 'submitted_for_review', deletedAt: null })
    if (!candidate) problem('Only a submitted listing can be approved. Refresh the queue.', 409)
    if (candidate.moderationStatus === 'restricted') problem('This listing is restricted by Trust & Safety and cannot be approved.', 409)
    const preview = await previewListingIngredients(mongoose.connection.db, candidate.packet)
    if (req.body?.ingredientReviewAcknowledged !== true || req.body?.ingredientReviewHash !== reviewFingerprint(candidate,preview)) problem('Review the current ingredient and allergen information, acknowledge unknowns, then approve.',409)
    if (preview.reviewBlockers.length) problem('Resolve ingredient identity or actual formulation issues before approving. Review master data or request corrections.',409)
    if (preview.unsupportedAbsence.length) problem('This review cannot certify allergen absence. Ask the Host to replace unsupported does-not-contain declarations with unknown before approving.',409)
    ingredientReview = reviewSnapshot(preview,reviewerId,now)
    reviewedVersion = candidate.__v ?? null
    const reviewedPacket = await cleanIncoming(candidate.packet, candidate.workspaceType, true, candidate.ownerUserId)
    // The Host should not have to re-enter the same canonical identity when
    // resubmitting an already-approved listing with a price or stock update.
    const priorCatalogId = String(candidate.publishedPacket?.catalogProductVersionId || '')
    if (!reviewedPacket.catalogProductVersionId && objectId(priorCatalogId)) {
      const priorCatalog = await ProductVersion.findById(priorCatalogId)
        .select('displayName netQuantity').lean()
      if (priorCatalog && matchesCatalogProductIdentity(reviewedPacket, priorCatalog)) {
        reviewedPacket.catalogProductVersionId = priorCatalogId
      }
    }
    await validateCatalogMatch(reviewedPacket)
    await validateBrandAuthority(reviewedPacket, candidate.ownerUserId)
    commercial = needsCommercialPublication(reviewedPacket)
    if (commercial) {
      // One Super Admin decision does *all* governed publication and selling
      // activation. MongoDB transactions prevent half-approved/half-orderable
      // listings if catalog, price, stock or service coverage fails.
      const session = await mongoose.startSession()
      try {
        await session.withTransaction(async () => {
          const pending = await HostUnifiedListingPacket.findOne({ _id: candidate._id,
            status: 'submitted_for_review', deletedAt: null }).session(session)
          if (!pending || pending.moderationStatus === 'restricted' || pending.reviewRevision !== candidate.reviewRevision || (pending.__v ?? null) !== reviewedVersion) {
            problem('Listing changed during approval. Refresh and review again.', 409)
          }
          const approvedPacket = await cleanIncoming(pending.packet, pending.workspaceType, true, pending.ownerUserId, session)
          bindListingIngredientIdentities(approvedPacket, preview)
          await assertEuTraderReady({ ownerUserId: pending.ownerUserId, session })
          // Recheck prior catalog identity within this exact submitted revision.
          if (reviewedPacket.catalogProductVersionId) approvedPacket.catalogProductVersionId = reviewedPacket.catalogProductVersionId
          const published = await publishApprovedListingForSale({ listing: pending,
            packet: approvedPacket, reviewerId, now, session })
          record = await HostUnifiedListingPacket.findOneAndUpdate({ _id: pending._id,
            status: 'submitted_for_review', reviewRevision: pending.reviewRevision, __v: reviewedVersion, deletedAt: null, moderationStatus: { $ne: 'restricted' } },
          { $set: { status: 'approved', reviewedAt: now, reviewedByUserId: reviewerId,
              reviewNote: note, correctionSection: '', approvedAt: now, publicSlug: publicHostSlug(pending),
              packet: published.packet, publishedPacket: published.packet, ingredientIntelligenceReview: ingredientReview, publishedTitle: pending.title,
              euTraderVerifiedAtPublication: process.env.EPANTRY_EU_MARKET_ENABLED === 'true',
              publishedType: pending.type, catalogLinkedAt: now, catalogLinkedByUserId: reviewerId },
            $inc: { reviewRevision: 1, publishedRevision: 1, __v: 1 },
            $push: { reviewHistory: { decision: 'approved', actorUserId: reviewerId,
              note, section: '', at: now } } },
          { new: true, runValidators: true, session })
          if (!record) problem('Listing changed during approval. Refresh and retry.', 409)
        }, { readPreference: 'primary', writeConcern: { w: 'majority' } })
      } finally { await session.endSession() }
    }
  }
  if (!record) {
    // Recipe-only and rejection/correction decisions keep the existing simple
    // review path; they must never generate a commercial offer.
    const pendingForSlug = decision === 'approved' ? await HostUnifiedListingPacket.findOne(
      { _id: req.params.id, status: 'submitted_for_review', deletedAt: null, moderationStatus: { $ne: 'restricted' } }) : null
    if (decision === 'approved' && (!pendingForSlug || (pendingForSlug.__v ?? null) !== reviewedVersion)) problem('This listing cannot be approved while Trust & Safety restriction is active.', 409)
    const approvedPublicSlug = pendingForSlug ? publicHostSlug(pendingForSlug) : ''
    record = await HostUnifiedListingPacket.findOneAndUpdate(
      { _id: req.params.id, status: 'submitted_for_review', deletedAt: null, ...(decision === 'approved' ? { moderationStatus: { $ne: 'restricted' }, __v: reviewedVersion } : {}) },
      { $set: { status: decision, reviewedAt: now, reviewedByUserId: reviewerId,
          reviewNote: note, correctionSection: decision === 'changes_requested' ? section : '',
          ...(decision === 'approved' ? { approvedAt: now, publicSlug: approvedPublicSlug,
            publishedPacket: bindListingIngredientIdentities(structuredClone(pendingForSlug?.packet), {ingredients: ingredientReview.ingredients}), ingredientIntelligenceReview: ingredientReview, publishedTitle: pendingForSlug?.title,
            publishedType: pendingForSlug?.type } : {}) },
        $inc: { reviewRevision: 1, __v: 1, ...(decision === 'approved' ? { publishedRevision: 1 } : {}) },
        $push: { reviewHistory: { decision, actorUserId: reviewerId, note,
          section: decision === 'changes_requested' ? section : '', at: now } } },
      { new: true, runValidators: true },
    )
    if (!record) problem('Only a submitted listing can be reviewed. Refresh the queue.', 409)
  }
  // Approval already completed; link only exact approved grocery/recipe names.
  // Keep the approval response authoritative if optional identity sync fails.
  if (decision === 'approved') {
    try {
      await syncApprovedRecipeIngredientIdentities({ apply: true, listingId: record._id, reviewerId })
    } catch (error) {
      console.error('[approved recipe ingredient identity sync]', error?.message || String(error))
    }
  }
  await createNotificationIntentBestEffort({
    userId: record.ownerUserId, category: 'operations', triggerType: 'host_unified_listing_review',
    reasonCode: `host_unified_listing_${decision}`,
    explanation: decision === 'approved'
      ? `${record.title} was approved${commercial ? ' and is ready for online selling' : ''}. ${note}`.trim()
      : `${record.title}: ${decision === 'changes_requested' ? 'changes requested' : 'not approved'}. ${note}`,
    relatedEntityType: 'host_unified_listing', relatedEntityId: String(record.id),
    sourceDomain: 'host_operations', sourceVersion: `host-unified-review-v${record.reviewRevision}`,
    actions: ['dismiss'], requestedChannels: ['in_app'],
    dedupeKey: `host-unified-decision:${record.id}:${record.reviewRevision}`,
  })
  if (decision === 'approved' && commercial) {
    // Only the successful Super Admin publication can fulfill customer demand.
    await fulfillCustomerDemandForApprovedListingBestEffort(record)
  }
  respond(res, { listing: serialize(record), sellingActivated: decision === 'approved' && commercial })
}))

// Country discovery is public-only and never exposes operational Host fields.
// Country names identify declared origin, not a claim that every food is native to that location.
const countryHistoryCache = new Map()
const DEMONYM = {
  india: 'Indian', japan: 'Japanese', italy: 'Italian', mexico: 'Mexican',
  china: 'Chinese', thailand: 'Thai', france: 'French', germany: 'German',
  spain: 'Spanish', greece: 'Greek', korea: 'Korean',
  'south korea': 'Korean', vietnam: 'Vietnamese', turkey: 'Turkish',
  'united states': 'American', 'united kingdom': 'British',
  pakistan: 'Pakistani', bangladesh: 'Bangladeshi', nepal: 'Nepali',
  indonesia: 'Indonesian', portugal: 'Portuguese', brazil: 'Brazilian',
}
const COUNTRY_CODES = {
  india: ['IN', 'IND'], japan: ['JP', 'JPN'], italy: ['IT', 'ITA'],
  mexico: ['MX', 'MEX'], 'united states': ['US', 'USA'],
  'united kingdom': ['GB', 'GBR'], france: ['FR', 'FRA'],
  thailand: ['TH', 'THA'], china: ['CN', 'CHN'],
}
function countryKey(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}
function safeCountry(value) {
  const name = String(value || '').trim()
  if (!name || name.length > 85 || !/^[\p{L}\p{M} .'-]+$/u.test(name)) throw new ApiError(400, 'Choose a valid country.')
  return name
}
function escapedRegex(value) { return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }
function countryRegex(name) {
  const variants = [name, ...(COUNTRY_CODES[countryKey(name)] || [])]
  return new RegExp(`^(?:${variants.map(escapedRegex).join('|')})$`, 'i')
}
function previewImage(image) {
  const candidate = typeof image === 'string' ? image : (image?.url || image?.imageUrl || '')
  return typeof candidate === 'string' && /^https:\/\//i.test(candidate) ? candidate : ''
}
// Food histories and cuisines, not an unrelated political-history summary.
// Public Wikipedia API: no key needed. India has a clearly attributed source
// fallback for periods when the public encyclopedia endpoint is unreachable.
const KNOWN_FOOD_CULTURES = {
  india: {
    // Source checked against the Government of India's Press Information Bureau
    // World Food India 2017 address (Nov 5, 2017), with a separate Ministry
    // of Culture source for India's diverse regional food traditions.
    summary: 'Indian cuisine reflects a wide range of regional food traditions, crops, spices and cooking methods. The Government of India describes differences across states, from sarson da saag in Punjab and dhokla in Gujarat to dosa in southern India. Dal, biryani and other everyday dishes have many regional preparations. Trade and travel have also shaped foods such as samosa.',
    url: 'https://www.pib.gov.in/PressReleasePage.aspx?PRID=1508300&lang=2&reg=48',
    source: 'Press Information Bureau · World Food India 2017',
    sources: [
      { label: 'Press Information Bureau · Food traditions', url: 'https://www.pib.gov.in/PressReleasePage.aspx?PRID=1508300&lang=2&reg=48' },
      { label: 'Ministry of Culture · Regional cuisine', url: 'https://www.pib.gov.in/newsite/PrintRelease.aspx?lang=2&reg=48&relid=159991' },
    ],
    // These are explicitly mentioned by the government source above.
    // Do not treat them as a popularity ranking or an exclusive origin claim.
    dishes: [
      { name: 'Biryani', region: 'Many regional preparations' },
      { name: 'Dosa', region: 'Tamil Nadu and southern India' },
      { name: 'Dhokla', region: 'Gujarat' },
      { name: 'Sarson da saag', region: 'Punjab' },
      { name: 'Samosa', region: 'Food shaped by cultural exchange' },
    ],
  },
}
async function wikiFoodStory(country) {
  const key = countryKey(country)
  const cached = countryHistoryCache.get(key)
  if (cached && cached.until > Date.now()) return cached.value
  // India uses an already attributed government food-heritage publication.
  // Serve it immediately even if Wikipedia is blocked or rate-limited.
  if (KNOWN_FOOD_CULTURES[key]) {
    const verified = { ...KNOWN_FOOD_CULTURES[key] }
    countryHistoryCache.set(key, { until: Date.now() + 86400000, value: verified })
    return verified
  }
  const culinaryName = DEMONYM[key] || country
  const articleTitle = `${culinaryName} cuisine`
  const headers = { Accept: 'application/json', 'User-Agent': process.env.EPANTRY_WIKIMEDIA_USER_AGENT || 'EPANTRYFoodDiscovery/1.0 (https://epantry.in)' }
  let result = null
  // REST summaries can work when the older /w/api.php extracts endpoint is blocked.
  try {
    const endpoint = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(articleTitle.replace(/ /g, '_'))}`
    const response = await fetch(endpoint, { headers, signal: AbortSignal.timeout(4000) })
    if (response.ok && Number(response.headers.get('content-length') || 0) < 140000) {
      const raw = await response.text()
      if (raw.length < 140000) {
        const page = JSON.parse(raw)
        const summary = String(page.extract || '').replace(/\[\d+\]/g, '').replace(/\s+/g, ' ').trim()
        const title = countryKey(page.title)
        if (page.type !== 'disambiguation' && title === countryKey(articleTitle) && summary.length >= 65) {
          result = { summary: summary.slice(0, 1450), url: page.content_urls?.desktop?.page || endpoint, source: 'Wikipedia · culinary overview', dishes: [] }
        }
      }
    }
  } catch { /* Continue to the attributed fallback. */ }
  // Some Wikimedia deployments still expose only the standard action API.
  if (!result) {
    try {
      const api = new URL('https://en.wikipedia.org/w/api.php')
      for (const [k,v] of Object.entries({ action:'query',format:'json',redirects:'1',titles:articleTitle,prop:'extracts',exintro:'1',explaintext:'1' })) api.searchParams.set(k,v)
      const response = await fetch(api, { headers, signal: AbortSignal.timeout(3500) })
      if (response.ok && Number(response.headers.get('content-length') || 0) < 140000) {
        const raw = await response.text()
        if (raw.length < 140000) {
          const page = Object.values(JSON.parse(raw)?.query?.pages || {})[0]
          const summary = String(page?.extract || '').replace(/\[\d+\]/g,'').replace(/\s+/g,' ').trim()
          if (page && page.missing === undefined && countryKey(page.title) === countryKey(articleTitle) && summary.length >= 65) {
            result = { summary: summary.slice(0, 1450), url:`https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g,'_'))}`, source:'Wikipedia · culinary overview', dishes: [] }
          }
        }
      }
    } catch { /* Public API may be rate-limited or unavailable. */ }
  }
  // The India fallback is directly attributed to an official food-heritage publication.
  if (!result && KNOWN_FOOD_CULTURES[key]) result = { ...KNOWN_FOOD_CULTURES[key] }
  if (result && KNOWN_FOOD_CULTURES[key]?.dishes) result.dishes = KNOWN_FOOD_CULTURES[key].dishes
  if (countryHistoryCache.size >= 80) countryHistoryCache.delete(countryHistoryCache.keys().next().value)
  countryHistoryCache.set(key, { until: Date.now() + (result ? 86400000 : 1200000), value: result })
  return result
}

async function publicCountryRecipes(country) {
  const cuisine = DEMONYM[countryKey(country)] || country
  const cards = []
  for (let page = 1; page <= 12; page++) {
    // This existing service enforces published versions and Restaurant visibility gates.
    const result = await listPublicRecipes({ page, limit: 100, cuisine })
    for (const row of result?.recipes || []) {
      if (!row?.dish?.slug) continue
      cards.push({
        title: row.dish.name, path: `/recipes/${encodeURIComponent(row.dish.slug)}`,
        imageUrl: previewImage(row.dish.heroImageUrl),
        caption: row.dish.course || 'Recipe', sourceLabel: 'EPANTRY published recipe · cuisine',
      })
    }
    if (page >= (result?.pagination?.pages || 0)) break
  }
  return cards
}
async function publicCountryGrocery(country) {
  const codes = countryRegex(country)
  const now = new Date()
  const rows = await ProductVersion.find({
    countryOfOrigin: codes, publicationStatus: 'published',
    $and: [{ $or: [{ effectiveFrom: null }, { effectiveFrom: { $lte: now } }] },
      { $or: [{ effectiveTo: null }, { effectiveTo: { $gt: now } }] }],
  }).select('_id').limit(1200).lean()
  const matched = new Set(rows.map(row => String(row._id)))
  if (!matched.size) return []
  const cards = []
  for (let page = 1; page <= 12; page++) {
    // Read through the EXISTING public listing service. No drafts or unapproved media.
    const result = await listPublicProducts({ page, limit: 100 })
    for (const row of result?.products || []) {
      if (!matched.has(String(row.productVersionId)) || !row.slug) continue
      cards.push({ title: row.displayName, path: `/grocery/product/${encodeURIComponent(row.slug)}`,
        imageUrl: previewImage(row.image), caption: row.category?.name || 'Grocery',
        sourceLabel: 'EPANTRY published product · declared origin' })
    }
    if (page >= (result?.pagination?.pages || 0)) break
  }
  return cards
}
// Country is a public discovery page, not an endorsement of geographic provenance.
router.get('/public/country-discovery/:countryName', wrap(async (req, res) => {
  const name = safeCountry(req.params.countryName)
  const origin = countryRegex(name)
  const publicFilter = publicHostListingFilter()
  const [history, hostRecords, canonicalRecipes, canonicalGrocery] = await Promise.all([
    wikiFoodStory(name),
    HostUnifiedListingPacket.find({ ...publicFilter,
      $and: [...publicFilter.$and, { $or: [{ 'publishedPacket.countryOfOrigin': origin },
        { publishedPacket: null, 'packet.countryOfOrigin': origin }] }],
    })
      .select('_id title publicSlug type packet publishedPacket publishedTitle publishedType').sort({ approvedAt: -1 }).limit(250).lean(),
    publicCountryRecipes(name), publicCountryGrocery(name),
  ])
  const recipes = [...canonicalRecipes]
  const grocery = [...canonicalGrocery]
  for (const entry of hostRecords) {
    const row = publishedHostRecord(entry)
    const card = { title: String(row.title || ''),
      imageUrl: previewImage(row.packet?.images?.[0]), caption: String(row.packet?.category || '').replace(/_/g, ' '),
      sourceLabel: 'Super Admin-approved Host listing · Host-declared country' }
    if (row.type === 'grocery') grocery.push({ ...card, path: `/grocery/product/${publicHostSlug(row)}` })
    else if (row.type === 'kitchen_recipe' || row.type === 'brand_recipe' || (row.type === 'prepared_food' && row.packet?.shareRecipe)) {
      recipes.push({ ...card, path: `/recipes/${publicHostSlug(row)}` })
    }
  }
  respond(res, { country: { name }, history, recipes, grocery })
}))

// For a published Host recipe, resolve EACH ingredient against the active EPANTRY
// catalog before allowing its customer Pantry/Recipe Cart actions. Host-provided
// Public detail and server-side shopping use the SAME governed identity resolver.
async function publicListingWithIngredientIdentities(record) {
  const approved = publishedHostRecord(record)
  const published = await approvedPublicProjection(record)
  const ingredientReview = await readCustomerIngredientReview(mongoose.connection.db, record)
  let offset=0
  const ingredients = (published.ingredients || []).map(line => {
    const candidate = typeof line.name==='string' && line.name.trim() ? ingredientReview?.ingredients?.[offset++] : null
    const node = candidate?.declaredName === String(line.name||'').trim() ? candidate : null
    return {...line,canonicalIngredientId:node?.canonicalIngredientId||'',ingredientReview:node||null}
  })
  return { ...published, ingredients, ingredientReview,
    ...(approved.type === 'grocery' ? { foodFacts: {...published.foodFacts, ingredientReview} } : {}) }
}

// Public read model: only Super-Admin-approved packets, no private cost, stock,
// Host service area, raw evidence notes or unrelated draft data is returned.
// Grocery collection only: compact approved card facts, never private operational data.
// Both sources are paginated; the page can merge by exact published identity, not names.
router.get('/public/grocery-collection', wrap(async (req, res) => {
  const page = Math.max(1, Math.floor(Number(req.query?.page) || 1))
  const limit = Math.max(1, Math.min(100, Math.floor(Number(req.query?.limit) || 100)))
  if (!Number.isSafeInteger(page) || page > 1000000) problem('Invalid page.')
  const filter = publicHostListingFilter()
  filter.$and.push({ $or: [
    { publishedPacket: { $exists: true, $ne: null }, publishedType: 'grocery' },
    { publishedPacket: { $exists: true, $ne: null }, publishedType: null, 'publishedPacket.type': 'grocery' },
    { publishedPacket: { $exists: true, $ne: null }, publishedType: null, 'publishedPacket.type': null, type: 'grocery' },
    { publishedPacket: null, type: 'grocery' },
  ] })
  const [rows, hostTotal, catalog] = await Promise.all([
    HostUnifiedListingPacket.find(filter).select('_id type title packet publishedPacket publishedTitle publishedType approvedAt publicSlug').sort({ approvedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    HostUnifiedListingPacket.countDocuments(filter),
    listPublicProducts({ page, limit, includeBrowseCategory: true }),
  ])
  const listings = rows.map(row => {
    const approved = publishedHostRecord(row)
    if (approved.type !== 'grocery') return null
    const packet = approved.packet || {}
    const selling = packet.selling || {}
    return {
      id: String(row._id), title: approved.title, image: packet.images?.[0] || '',
      brandName: packet.brandName || '', productFamily: packet.productFamily || '', grocerySubcategory: packet.grocerySubcategory || '',
      grocerySubcategoryOther: packet.grocerySubcategoryOther || '',
      dietary: packet.dietary || '', packQuantity: selling.packQuantity ?? null,
      packUnit: selling.packUnit || '', declaredPrice: selling.salePrice ?? null,
      declaredListPrice: selling.listPrice ?? null,
      catalogProductVersionId: objectId(packet.catalogProductVersionId) ? String(packet.catalogProductVersionId) : null,
    }
  }).filter(Boolean)
  respond(res, { listings, products: catalog.products,
    pages: Math.max(Math.ceil(hostTotal / limit), catalog.pagination.pages), page })
}))

router.get('/public/host-listings', wrap(async (req, res) => {
  const category = String(req.query?.category || '').trim().toLowerCase()
  const type = String(req.query?.type || '').trim().toLowerCase()
  const filter = publicHostListingFilter()
  if (category) filter.$and = [{ $or: [
    { 'publishedPacket.category': category }, { publishedPacket: null, 'packet.category': category },
  ] }]
  if (type) filter.$and = [...(filter.$and || []), { $or: [
    { publishedType: type }, { publishedPacket: null, type },
  ] }]
  const rows = await HostUnifiedListingPacket.find(filter).sort({ approvedAt: -1 }).limit(100).lean()
  // One-time lightweight backfill for approved pre-slug submissions.
  const legacy = rows.filter(row => !row.publicSlug)
  if (legacy.length) await Promise.all(legacy.map(row =>
    HostUnifiedListingPacket.updateOne({ _id: row._id, $or: [{ publicSlug: { $exists: false } }, { publicSlug: null }] },
      { $set: { publicSlug: publicHostSlug(row) } })))
  // Group approved listings by Host without exposing private owner account IDs.
  // Marketplace businesses are public-facing; fallback labels remain anonymous.
  const ownerIds = [...new Set(rows.map(row => String(row.ownerUserId || '')).filter(objectId))]
  const [organizations, verifiedTraders] = ownerIds.length ? await Promise.all([
    MarketplaceOrganization.find({ ownerUserId: { $in: ownerIds }, status: 'active' }).select('ownerUserId displayName').lean(),
    DsaTraderProfile.find({ ownerUserId: { $in: ownerIds }, status: 'verified' }).lean(),
  ]) : [[], []]
  const nameByOwner = new Map(organizations.map(org => [String(org.ownerUserId), String(org.displayName || '').trim()]))
  const traderByOwner = new Map()
  const ambiguousTraders = new Set()
  for (const trader of verifiedTraders) {
    const ownerId = String(trader.ownerUserId)
    if (traderByOwner.has(ownerId)) ambiguousTraders.add(ownerId)
    else traderByOwner.set(ownerId, trader)
  }
  const listings = await Promise.all(rows.map(async row => {
    const ownerId = String(row.ownerUserId || '')
    const key = createHash('sha256').update(`epantry-public-host:${ownerId}`).digest('hex').slice(0, 20)
    const hostName = nameByOwner.get(ownerId) || `EPANTRY Host ${key.slice(0, 4).toUpperCase()}`
    return approvedPublicProjection({ ...row, publicHost: { id: key, name: hostName } }, ambiguousTraders.has(ownerId) || !objectId(ownerId) ? undefined : traderByOwner.get(ownerId) || null)
  }))
  respond(res, { listings })
}))
// Resolve friendly Host URLs without exposing unapproved records. Older host--id
// links continue to work. This route is BEFORE the /:id catch-all.
router.get('/public/host-listings/by-slug/:slug', wrap(async (req, res) => {
  const slug = String(req.params.slug || '').trim().toLowerCase()
  if (!/^[a-z0-9][a-z0-9-]{1,199}$/.test(slug)) problem('Invalid listing URL.', 404)
  let record = await HostUnifiedListingPacket.findOne(publicHostListingFilter({ publicSlug: slug })).lean()
  if (!record) {
    // Compatibility for the already-approved listings created before publicSlug existed.
    const older = await HostUnifiedListingPacket.find({ ...publicHostListingFilter(),
      $and: [{ $or: [{ publicSlug: { $exists: false } }, { publicSlug: null }] }] })
      .select('_id title type publicSlug packet publishedPacket publishedTitle publishedType').sort({ approvedAt: -1 }).limit(300).lean()
    record = older.find(row => publicHostSlug(row) === slug) || null
    if (record) {
      await HostUnifiedListingPacket.updateOne({ _id: record._id, $or: [{ publicSlug: { $exists: false } }, { publicSlug: null }] },
        { $set: { publicSlug: slug } })
    }
  }
  if (!record) problem('This approved listing is unavailable.', 404)
  respond(res, { listing: await publicListingWithIngredientIdentities(record) })
}))

// Return only the match for the requested PIN, never the Host's full private
// service-area list. Approved Host packets are not verified Marketplace offers.
// A Host's delivery declaration is not an orderable checkout offer. Return only
// this Host's currently eligible canonical-pack offers, already revalidated by
// the existing Marketplace serviceability / inventory / price pipeline.
router.get('/public/host-listings/:id/pincode-quote', wrap(async (req, res) => {
  if (!objectId(req.params.id)) problem('Invalid listing identifier.')
  const pincode = String(req.query?.pincode || '').trim()
  if (!/^[1-9][0-9]{5}$/.test(pincode)) problem('Enter a valid six-digit PIN code.')
  const record = await HostUnifiedListingPacket.findOne(publicHostListingFilter({ _id: req.params.id }))
    .select('ownerUserId type packet publishedPacket publishedType').lean()
  if (!record) problem('This approved sellable listing is unavailable.', 404)
  const approved = publishedHostRecord(record)
  const sellable = approved.type === 'grocery' || approved.type === 'prepared_food' || approved.packet?.sellReadyMade === true
  if (!sellable) problem('This approved sellable listing is unavailable.', 404)
  const delivery = approved.packet?.delivery || {}
  const pickupOnly = delivery.fulfillment === 'pickup'
  // For an existing approved item, the Host's saved and active business
  // delivery area supplements the PINs captured in its older approved packet.
  // No draft revisions are published and no product can sell without an
  // active owned offer, current price, stock and inventory/serviceability.
  const [catalog, organization] = pickupOnly ? [null, null] : await Promise.all([
    resolveRecordPublishedCatalog(record),
    MarketplaceOrganization.findOne({ ownerUserId: record.ownerUserId, status: 'active' }).select('_id').lean(),
  ])
  const sharedCoverage = !pickupOnly && organization ? await hasSharedHostDeliveryCoverage({
    organizationId: organization._id, pincode,
  }) : false
  const declaredCoverage = approvedHostDeliveryAllowsPin({
    delivery, pincode, sharedCoverage,
  })
  const rawPrice = approved.packet?.selling?.salePrice
  const declaredPrice = rawPrice !== null && rawPrice !== undefined && Number.isFinite(Number(rawPrice)) && Number(rawPrice) >= 0 ? Number(rawPrice) : null
  let offers = []
  let packId = null
  if (!pickupOnly && organization) {
    // Auto-published, barcode-free listings may have an active marketplace offer
    // even when the older catalog identity resolver returns null. Recover only
    // the exact listing-owned offer; never search by product title or guess a pack.
    const exact = await HostOffer.find({ organizationId: organization._id,
      merchantSku: `epantry-${String(record._id)}`, status: 'active' }).select('_id packId').lean()
    const exactPacks = [...new Set(exact.map(row => String(row.packId || '')).filter(objectId))]
    const resolvedPack = exactPacks.length === 1 ? exactPacks[0] : exactPacks.length === 0 && declaredCoverage ? catalog?.packId : null
    if (resolvedPack) {
      const owned = exact.length ? exact.filter(row => String(row.packId) === String(resolvedPack)) :
        await HostOffer.find({ organizationId: organization._id, packId: resolvedPack, status: 'active' }).select('_id').lean()
      const ownedIds = new Set(owned.map(row => String(row._id)))
      if (ownedIds.size) {
        const marketplace = await listPublicEligibleOffers({ packId: resolvedPack, pincode, fulfillmentType: 'delivery' })
        offers = (marketplace.offers || []).filter(offer => ownedIds.has(String(offer.id)))
          .sort((a, b) => Number(a.price?.effectiveAmountMinor ?? Infinity) - Number(b.price?.effectiveAmountMinor ?? Infinity))
        if (offers.length) packId = String(resolvedPack)
      }
    }
  }
  respond(res, { pincode, declaredCoverage: declaredCoverage || offers.length > 0, pickupOnly, declaredPrice: declaredCoverage ? declaredPrice : null,
    priceSource: 'host_declared_unverified', packId, offers, purchasable: offers.length > 0 })
}))

router.get('/public/host-listings/:id/discovery', wrap(async (req, res) => {
  if (!objectId(req.params.id)) problem('Invalid listing identifier.')
  const record = await HostUnifiedListingPacket.findOne(publicHostListingFilter({ _id: req.params.id })).lean()
  if (!record || publishedHostRecord(record).type === 'grocery') problem('Approved recipe not found.', 404)
  respond(res, { discovery: await getHostRecipeDiscovery(publishedHostRecord(record)) })
}))
router.get('/public/host-listings/:id', wrap(async (req, res) => {
  if (!objectId(req.params.id)) problem('Invalid listing identifier.')
  const record = await HostUnifiedListingPacket.findOne(publicHostListingFilter({ _id: req.params.id })).lean()
  if (!record) problem('This approved listing is unavailable.', 404)
  respond(res, { listing: await publicListingWithIngredientIdentities(record) })
}))
export default router
