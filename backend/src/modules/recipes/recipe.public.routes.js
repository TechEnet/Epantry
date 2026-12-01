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

router.get(
  '/:slug',

  getPublicRecipeController,
)

export default router