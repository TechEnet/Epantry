import {
  Router,
} from 'express'

import {
  sensitiveResponseNoStoreMiddleware,
} from '../../middlewares/security.middleware.js'

import {
  authenticateSession,
  loadCurrentUser,
  requireActiveAccount,
  requireCsrfToken,
} from '../auth/auth.middleware.js'

import {
  requireCustomerAccess,
} from '../auth/authorization.middleware.js'

import {
  getPublicRecipeController,
  getRecipeDiscoveryController,
  generateAiCookController,
  getPublicRecipeHistoryController,
  getWhatShouldWeCookController,
  listPublicRecipesController,
  scalePublicRecipeController,
} from './recipe.public.controller.js'

import { ApiError } from '../../utils/ApiError.js'
import { getPublicRecipe } from './recipe.public.service.js'
import { HostUnifiedListingPacket } from '../hostOperations/hostUnifiedListing.models.js'
import { publicHostListingFilter, publishedHostRecord } from '../hostOperations/hostUnifiedListing.public.js'
import { CustomerRecipeRating } from './customerRecipeRating.model.js'

import { CanonicalIngredient } from '../catalog/catalog.models.js'

const router =
  Router()

router.get(
  '/',

  listPublicRecipesController,
)

router.get(
  '/what-should-we-cook',

  getWhatShouldWeCookController,
)

router.post(
  '/ai-cook',
  sensitiveResponseNoStoreMiddleware,
  authenticateSession,
  loadCurrentUser,
  requireActiveAccount,
  requireCustomerAccess,
  requireCsrfToken,
  generateAiCookController,
)

// Public ingredient picker: return only active names and IDs, not internal
// metadata, unpublished recipes, or any account-specific information.
router.get('/ingredient-options', async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : ''
    if (search.length < 2 || search.length > 100) {
      return res.status(400).json({ success: false, message: 'Enter between 2 and 100 characters.' })
    }
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const expression = new RegExp(escaped, 'i')
    const rows = await CanonicalIngredient.find({
      status: 'active',
      $or: [{ canonicalName: expression }, { aliases: expression }, { slug: expression }],
    }).select('_id canonicalName').sort({ canonicalName: 1, _id: 1 }).limit(12).lean()
    return res.status(200).json({ success: true, data: {
      ingredients: rows.map(row => ({ id: String(row._id), name: row.canonicalName })),
    } })
  } catch (error) {
    return next(error)
  }
})

router.get(
  '/:slug/discovery',
  getRecipeDiscoveryController,
)

router.get(
  '/:slug/history',

  getPublicRecipeHistoryController,
)

router.get(
  '/:slug/scale',

  scalePublicRecipeController,
)

// The Host detail adapter supplies its immutable listing ID, not a browser-claimed
// rating target. Canonical recipes are resolved through the existing public service.
async function resolveRatingRecipe(rawSlug) {
  const slug = String(rawSlug || '').trim().toLowerCase()
  if (!/^[a-z0-9][a-z0-9-]{0,199}$/.test(slug)) throw new ApiError(400, 'Invalid recipe URL.')
  const hostId = /^host--([a-f0-9]{24})$/.exec(slug)?.[1]
  if (hostId) {
    const record = await HostUnifiedListingPacket.findOne(publicHostListingFilter({ _id: hostId })).lean()
    const approved = record && publishedHostRecord(record)
    if (!approved || !['kitchen_recipe', 'brand_recipe', 'prepared_food'].includes(approved.type) || approved.packet?.shareRecipe !== true) {
      throw new ApiError(404, 'Published recipe not found.')
    }
    return { key: `host:${String(record._id)}`, ownerId: String(record.ownerUserId || '') }
  }
  const item = await getPublicRecipe(slug)
  if (!item?.dish?.id) throw new ApiError(404, 'Published recipe not found.')
  return { key: `canonical:${String(item.dish.id)}`, ownerId: '' }
}

const ratingRoute = handler => (req, res, next) => Promise.resolve(handler(req, res)).catch(next)
const ratingResponse = (res, data) => res.status(200).json({ success: true, data })
const ratingCustomerGuard = [authenticateSession, loadCurrentUser, requireActiveAccount, requireCustomerAccess]
const ratingId = (key, userId) => `${key}:${String(userId)}`

async function readRatingSummary(recipeKey) {
  const [row] = await CustomerRecipeRating.aggregate([
    { $match: { recipeKey } },
    { $group: { _id: null, count: { $sum: 1 }, average: { $avg: '$rating' } } },
  ])
  // Compare the unrounded average. Never manufacture or round up a score to qualify.
  const average = row?.average
  return Number.isFinite(average) && average > 3.5 && average <= 5 && row.count > 0
    ? { average, count: row.count } : { average: null, count: 0 }
}

router.get('/:slug/ratings', sensitiveResponseNoStoreMiddleware, ratingRoute(async (req, res) => {
  const target = await resolveRatingRecipe(req.params.slug)
  return ratingResponse(res, await readRatingSummary(target.key))
}))

router.get('/:slug/ratings/me', sensitiveResponseNoStoreMiddleware, ...ratingCustomerGuard, ratingRoute(async (req, res) => {
  const target = await resolveRatingRecipe(req.params.slug)
  const userId = req.currentUser._id
  const row = await CustomerRecipeRating.findById(ratingId(target.key, userId)).select('rating').lean()
  return ratingResponse(res, { myRating: row?.rating ?? null, canRate: target.ownerId !== String(userId) })
}))

router.put('/:slug/ratings/me', sensitiveResponseNoStoreMiddleware, ...ratingCustomerGuard, requireCsrfToken, ratingRoute(async (req, res) => {
  const rating = req.body?.rating
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new ApiError(400, 'Choose a rating from 1 to 5 stars.')
  const target = await resolveRatingRecipe(req.params.slug)
  const userId = req.currentUser._id
  if (target.ownerId === String(userId)) throw new ApiError(403, 'You cannot rate your own recipe.')
  const _id = ratingId(target.key, userId)
  const update = { $set: { rating }, $setOnInsert: { recipeKey: target.key, userId } }
  try {
    await CustomerRecipeRating.findOneAndUpdate({ _id }, update, { upsert: true, runValidators: true, setDefaultsOnInsert: true })
  } catch (error) {
    // Concurrent first submissions can race on the primary key. Update the
    // single existing row rather than creating a second vote.
    if (error?.code !== 11000) throw error
    await CustomerRecipeRating.updateOne({ _id }, { $set: { rating } }, { runValidators: true })
  }
  return ratingResponse(res, { myRating: rating, ...(await readRatingSummary(target.key)) })
}))

router.get(
  '/:slug',

  getPublicRecipeController,
)

export default router