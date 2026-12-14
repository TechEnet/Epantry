import { CustomerIngredientReview, IngredientComposition, ingredientAtlasHref } from '../../foodIntelligence/components/CustomerIngredientReview'
import { useDetailSeo, seoPath, seoDescription, buildRecipeSchema } from '../../seo/pageSeo'
import {
  ArrowRight,
  ArrowUpRight,
  Leaf,
  BellRing,
  Check,
  ChefHat,
  ChevronDown,
  History,
  Globe2,
  LoaderCircle,
  MapPin,
  Minus,
  Plus,
  Save,
  ShoppingCart,
  Star,
  X,
} from 'lucide-react'

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import {
  Link,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom'


import { countryFlag, countryExplorePath } from '../../countries/utils/country.utils'
import BookmarkButton from '../../bookmarks/components/BookmarkButton'
import { publicImageProps, publicImageVariant } from '../../../lib/publicMediaDelivery'
import { apiClient } from '../../../api/apiClient'
import GuidedCookingMode from '../components/GuidedCookingMode'
import { getCookingJourney, saveCookingJourney } from '../utils/cookingJourney'
import { createOutcomePlanIdempotencyKey, createRecipeOutcomePlan, getOutcomePlanErrorMessage } from '../../outcomes/services/outcomePlan.service'

import {
  useAuth,
} from '../../auth/context/AuthContext'

import {
  openAvailabilityNotifyModal,
} from '../../notifications/components/AvailabilityNotifyModal'

import {
  createCommerceIdempotencyKey,
  createRestaurantRecipeMarketplaceCart,
  createDirectMarketplaceCart,
  getCommerceErrorMessage,
  optimizeBasket,
} from '../../commerce/services/commerce.service'

import {
  getDefaultDeliveryAddress,
} from '../../deliveryAddresses/services/deliveryAddress.service'

import {
  getRecipeFoodIntelligence,
} from '../../foodIntelligence/services/foodIntelligence.service'

import {
  confirmIHaveThis,
  correctPantryQuantity,
  getPantry,
  getPantryErrorMessage,
  getRecipePantry,
  recordRecipeCooked,
  requestPantrySetupReminder,
  updatePantryStorage,
  updatePantryUseSoon,
} from '../../pantry/services/pantry.service'

import { recordApprovedFoodView, recordRecipeView } from '../utils/recipeEngagement'

import {
  getPublicRecipe,
  getRecipeDiscovery,
  listPublicRecipes,
  scalePublicRecipe,
} from '../services/recipe.service'

function formatQuantity(
  value,
) {
  const numeric =
    Number(
      value,
    )

  if (
    !Number.isFinite(
      numeric,
    )
  ) {
    return value
  }

  return new Intl.NumberFormat(
    undefined,
    {
      maximumFractionDigits:
        3,
    },
  ).format(
    numeric,
  )
}

function formatMoney(
  price,
) {
  const amountMinor =
    Number(
      price?.amountMinor,
    )

  if (
    !Number.isInteger(
      amountMinor,
    ) ||
    amountMinor <
      0
  ) {
    return 'Not available'
  }

  return new Intl.NumberFormat(
    'en-IN',
    {
      style:
        'currency',
      currency:
        price?.currency ||
        'INR',
      maximumFractionDigits:
        2,
    },
  ).format(
    amountMinor /
      100,
  )
}

// Host-declared selling prices are rupee amounts, not minor-unit Market prices.
// The final charge must come from the active, serviceable Marketplace offer.
function hostDeclaredMoney(value) {
  if (value === null || value === undefined || value === '') return 'Not set'
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount < 0) return 'Not set'
  return new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', maximumFractionDigits: 2,
  }).format(amount)
}

function toDateInputValue(
  value,
) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const RECIPE_CART_PENDING_KEY =
  'epantry-pending-recipe-cart'

const PANTRY_STATUS_LABELS =
  Object.freeze({
    available:
      'Available at home',
    partial:
      'Partially available',
    missing:
      'Missing',
    untracked:
      'Not tracking',
  })

function createPantryIdempotencyKey() {
  if (
    typeof crypto !==
      'undefined' &&
    typeof crypto.randomUUID ===
      'function'
  ) {
    return crypto.randomUUID()
  }

  return [
    'recipe-cooked',
    Date.now(),
    Math.random()
      .toString(36)
      .slice(2),
  ].join('-')
}

function getPantryRequirementLines(
  reconciliation,
) {
  if (
    Array.isArray(
      reconciliation?.requirements,
    )
  ) {
    return reconciliation.requirements
  }

  if (
    Array.isArray(
      reconciliation?.ingredients,
    )
  ) {
    return reconciliation.ingredients
  }

  if (
    Array.isArray(
      reconciliation?.lines,
    )
  ) {
    return reconciliation.lines
  }

  return []
}

function getPantryLineIngredientId(
  line,
) {
  return String(
    line?.canonicalIngredientId ||
      line?.ingredientId ||
      line?.requirement?.canonicalIngredientId ||
      line?.requirement?.ingredientId ||
      '',
  ).trim()
}

function getRecipeIngredientCanonicalId(
  ingredient,
) {
  // A scaled recipe's ingredientId identifies the recipe LINE, not the
  // canonical food. Never send that line ID to the Living Pantry API.
  const id = String(
    ingredient?.canonicalIngredientId ||
      ingredient?.ingredient?.id ||
      (ingredient?.scaledQuantity === undefined ? ingredient?.ingredientId : '') ||
      '',
  ).trim()
  return /^[a-f0-9]{24}$/i.test(id) ? id : ''
}

function getRecipeIngredientName(ingredient) {
  return String(
    ingredient?.ingredient?.name ||
    ingredient?.ingredientName ||
    ingredient?.name ||
    '',
  ).trim()
}

function catalogNameKey(value) {
  return String(value || '').toLocaleLowerCase('en').replace(/\s+/g, ' ').trim()
}

function catalogLookupTerms(value) {
  const raw = String(value || '').trim()
  const outer = raw.replace(/\([^)]*\)/g, '').trim()
  const inner = [...raw.matchAll(/\(([^)]+)\)/g)].map((match) => match[1].trim())
  return [...new Set([raw, outer, ...inner].map(catalogNameKey).filter(Boolean))]
}

function ingredientMatchSearchTerm(value) {
  const outer = String(value || '').replace(/\([^)]*\)/g, '').trim()
  const parts = outer.split(/\s+/).filter(Boolean)
  return parts.length > 1 ? parts[parts.length - 1] : outer
}

function getPantryLineStatus(
  line,
) {
  return (
    line?.status ||
    line?.availabilityStatus ||
    line?.pantryStatus ||
    'uncertain'
  )
}

// The discovery endpoint is independent of delivery PIN and never reserves stock.
async function loadIngredientPackAvailability(ids, pincode) {
  const response = await apiClient.get('/recipe-ingredient-packs', {
    params: { ingredientIds: ids.join(','), ...(pincode ? { pincode } : {}) },
  })
  const result = response?.data?.data?.packsByIngredient
  if (!result || typeof result !== 'object' || ids.some(id => !Array.isArray(result[id]))) {
    throw new Error('Unable to verify EPANTRY pack availability.')
  }
  return result
}

function packKey(row) {
  return `${row.offerId}:${row.packId}:${row.productVersionId}`
}

// UI suggestion only; the backend quote is authoritative for conversion and purchase.
function ingredientPackAmount(row, unit) {
  const quantity = Number(row?.packQuantity)
  if (!Number.isFinite(quantity) || quantity <= 0) return null
  const from = row.packUnit
  if (from === unit) return quantity
  const mass = { mg: 0.001, g: 1, kg: 1000 }
  const volume = { ml: 1, l: 1000, tsp: 5, tbsp: 15, cup: 240 }
  for (const scale of [mass, volume]) {
    if (Object.hasOwn(scale, from) && Object.hasOwn(scale, unit)) return quantity * scale[from] / scale[unit]
  }
  return null
}

function isUnmeasuredIngredientPack(row, unit) {
  return ['piece', 'dozen'].includes(row?.packUnit) && ['mg', 'g', 'kg', 'ml', 'l', 'tsp', 'tbsp', 'cup'].includes(unit)
}

function IngredientOfferPhoto({ url, name }) {
  const [stage, setStage] = useState(0)
  useEffect(() => setStage(0), [url])
  return <span className="ep-pack-photo">{url && stage < 2 ? <img key={`${url}:${stage}`} {...(stage === 0 ? publicImageProps(url, { widths: [160, 320], sizes: '88px' }) : { src: url })} alt={name} loading="lazy" onError={()=>setStage(value=>value+1)}/> : <span><ShoppingCart size={20} aria-hidden="true"/>Photo unavailable</span>}</span>
}

function IngredientPackDialog({ request, onFinish }) {
  const ref = useRef(null)
  const [pin, setPin] = useState(() => /^\d{6}$/.test(String(request.savedSelection?.pincode || '')) ? String(request.savedSelection.pincode) : '')
  const [busy, setBusy] = useState(false)
  const addingRef = useRef(false)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const [checkedPin, setCheckedPin] = useState('')
  const [verified, setVerified] = useState({})
  const [deliveryRows, setDeliveryRows] = useState({})
  const candidates = request.packs || []
  const saved = request.savedSelection
  const exact = candidates.find(row => !row.relatedOnly && row.packUnit === request.unit && Number(row.packQuantity) === Number(request.quantity) && row.minimumPackCount <= 1)
  const initial = candidates.find(row => saved && packKey(row) === packKey(saved)) || exact || candidates.find(row => !row.relatedOnly) || candidates[0]
  const [selectedKey, setSelectedKey] = useState(() => initial ? packKey(initial) : '')
  const initialCount = row => {
    const amount = ingredientPackAmount(row, request.unit)
    return Math.min(row.maximumPackCount, Math.max(row.minimumPackCount, amount ? Math.ceil(request.quantity / amount) : 1))
  }
  const [count, setCount] = useState(() => initial ? (saved && packKey(initial) === packKey(saved) && saved.packCount >= initial.minimumPackCount && saved.packCount <= initial.maximumPackCount ? saved.packCount : initialCount(initial)) : 1)
  const sequence = useRef(0)
  const choice = candidates.find(row => packKey(row) === selectedKey)
  const deliveryChoice = checkedPin === pin.trim() ? deliveryRows[selectedKey] : null
  const relatedChoice = Boolean(choice?.relatedOnly || deliveryChoice?.relatedOnly)
  const quoteChoice = checkedPin === pin.trim() && !relatedChoice ? verified[selectedKey] : null
  const amount = choice ? ingredientPackAmount(choice, request.unit) : null
  const suggestedCount = amount ? Math.max(choice.minimumPackCount, Math.ceil(request.quantity / amount)) : null
  const minCount = choice ? Math.max(choice.minimumPackCount, quoteChoice?.packCount || 1) : 1
  const maxCount = choice ? Math.min(choice.maximumPackCount, quoteChoice?.maximumPackCount ?? choice.maximumPackCount, deliveryChoice?.deliveryAvailable ? deliveryChoice.deliveryMaximumPackCount : choice.maximumPackCount) : 0
  const supplied = quoteChoice ? Math.round(quoteChoice.packQuantityInRequirementUnit * count * 1000000) / 1000000 : 0
  const extra = quoteChoice ? Math.round((supplied - quoteChoice.requirementQuantity) * 1000000) / 1000000 : 0
  const valid = Boolean(!busy && !adding && choice && deliveryChoice?.deliveryAvailable && quoteChoice && count >= minCount && count <= maxCount && extra >= 0)
  const checkDelivery = async (postalCode) => {
    const ticket = ++sequence.current
    setVerified({}); setDeliveryRows({}); setCheckedPin(''); setError(''); setBusy(true)
    try {
      if (!/^[1-9]\d{5}$/.test(postalCode)) throw new Error('Enter a valid 6-digit Indian delivery PIN.')
      const availability = await loadIngredientPackAvailability([request.canonicalIngredientId], postalCode)
      if (ticket !== sequence.current) return
      const liveRows = availability[request.canonicalIngredientId] || []
      if (liveRows.some(row => typeof row.deliveryAvailable !== 'boolean')) throw new Error('Delivery service did not return a verified result.')
      setDeliveryRows(Object.fromEntries(liveRows.map(row => [packKey(row), row])))
      setCheckedPin(postalCode)
      // Extra packs are an ordinary grocery purchase, not a recipe shortage.
      if (request.extraPurchase) return
      // Do not mistake a failed quantity conversion for an unavailable PIN.
      if (!liveRows.some(row => row.deliveryAvailable && !row.relatedOnly && !isUnmeasuredIngredientPack(row, request.unit))) return
      const outcome = await createRecipeOutcomePlan(request.slug, {
        targetServings: request.servings, purchaseMode: request.purchaseMode,
        selectedCanonicalIngredientIds: [request.canonicalIngredientId],
        idempotencyKey: createOutcomePlanIdempotencyKey('ingredient-pack-preview'),
      })
      if (!outcome?.plan?.id) throw new Error('Unable to confirm the recipe quantity.')
      const quote = await optimizeBasket({ outcomePlanId: outcome.plan.id, pincode: postalCode,
        objective: 'best_value', fulfillmentType: 'delivery',
        idempotencyKey: createCommerceIdempotencyKey('ingredient-pack-preview') })
      if (ticket !== sequence.current) return
      const rows = Object.values(quote?.candidatesByRequirement || {}).flat().filter(row =>
        String(row.canonicalIngredientId) === request.canonicalIngredientId && row.offerId && row.packId &&
        Number.isSafeInteger(row.packCount) && row.packCount > 0 && row.maximumPackCount >= row.packCount &&
        row.packQuantityInRequirementUnit > 0 && row.requirementQuantity > 0 && Number.isInteger(row.unitPrice?.amountMinor))
      const next = Object.fromEntries(rows.map(row => [packKey(row), row]))
      setVerified(next)
      // Keep the customer-selected offer and count; prompt for changes if needed.
    } catch (err) {
      if (ticket === sequence.current) setError(getCommerceErrorMessage(err, err?.message || 'Unable to verify delivery. Please try again.'))
    } finally { if (ticket === sequence.current) setBusy(false) }
  }
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    let active = true
    // Prefill a saved Indian PIN, but do not hide packs or run the PIN check automatically.
    getDefaultDeliveryAddress().then(result => {
      if (!active) return
      const address = result?.address
      if (address?.country && !['india','in','ind'].includes(String(address.country).trim().toLowerCase())) return
      const postalCode = String(address?.postalCode || '').trim()
      if (/^\d{6}$/.test(postalCode)) setPin(previous => previous || postalCode)
    }).catch(() => {})
    return () => { active = false; sequence.current++; if (dialog?.open) dialog.close() }
  }, [])
  const price = quoteChoice?.unitPrice || deliveryChoice?.unitPrice || choice?.unitPrice
  const selectRow = row => {
    setSelectedKey(packKey(row))
    const checked = checkedPin === pin.trim() && !row.relatedOnly ? verified[packKey(row)] : null
    setCount(checked ? checked.packCount : initialCount(row))
  }
  const pinChecked = Boolean(checkedPin && checkedPin === pin.trim())
  const coverageOk = Boolean(deliveryChoice?.deliveryAvailable)
  // Unknown weight is not a delivery failure. Purchase the real listed pack
  // through the same direct grocery-cart API, without claiming recipe coverage.
  const manualPack = Boolean(choice && !quoteChoice && (relatedChoice || isUnmeasuredIngredientPack(choice, request.unit)))
  const directPack = Boolean(request.extraPurchase || manualPack)
  const manualValid = Boolean(!busy && !adding && directPack && coverageOk && deliveryChoice && Number.isSafeInteger(count) && count >= deliveryChoice.minimumPackCount && count <= maxCount)
  const selectionMessage = !pinChecked ? '' : !coverageOk ? `Delivery unavailable for this offer at ${checkedPin}.`
    : `Delivery available at ${checkedPin}.`
  const quantityMessage = !choice ? '' : request.extraPurchase ? 'Buy extra packs without changing your Living Pantry.' : relatedChoice ? 'Related product. Check the cut or variety before buying; recipe quantity is not confirmed.' : manualPack
    ? `Sold as ${choice.packQuantity} ${choice.packUnit} per pack. Quantity in ${request.unit} is not specified. You can buy the listed packs, but they will not be counted as a confirmed recipe quantity.`
    : quoteChoice ? (count < minCount ? `Select at least ${minCount} packs for this recipe.` : count > maxCount ? `Only ${maxCount} packs can be ordered.` : '')
    : pinChecked && coverageOk ? (suggestedCount > (deliveryChoice?.deliveryMaximumPackCount ?? 0) ? 'Not enough packs for the recipe quantity.' : 'Recipe quantity could not be verified. Check again.') : ''
  async function addManualPack() {
    if (!manualValid || addingRef.current) return
    addingRef.current = true; setAdding(true); setError('')
    try {
      let existing = null
      try { existing = JSON.parse(window.sessionStorage.getItem('epantry-floating-marketplace-cart') || 'null') } catch {}
      const result = await createDirectMarketplaceCart({
        cartId: existing?.fulfillmentType === 'delivery' ? existing.cartId || null : null,
        packId: deliveryChoice.packId, offerId: deliveryChoice.offerId, quantity: count,
        pincode: checkedPin, fulfillmentType: 'delivery',
        idempotencyKey: createCommerceIdempotencyKey('recipe-direct-pack'),
      })
      if (!result?.cart?.id || !Array.isArray(result.items)) throw new Error('The verified grocery basket was not returned.')
      const items = result.items.map(item => {
        const selected = String(item.offerId || '') === String(deliveryChoice.offerId) &&
          String(item.packId || '') === String(deliveryChoice.packId)
        const previous = existing?.cartId === result.cart.id && existing.items?.find(row =>
          row.offerId && row.packId && String(row.offerId) === String(item.offerId) && String(row.packId) === String(item.packId))
        return { id: item.id || item.packId, packId: item.packId || '', offerId: item.offerId || '', organizationId: item.organizationId || '', sellerName: item.sellerName || 'Marketplace Host', name: item.displayName || 'Product', quantity: Number(item.packCount || 1),
          imageUrl: (selected && (deliveryChoice.imageUrl || choice?.imageUrl)) || item.imageUrl || previous?.imageUrl || '' }
      })
      try {
        window.sessionStorage.setItem('epantry-floating-marketplace-cart', JSON.stringify({ cartId: result.cart.id, items, pincode: result.cart.pincode || checkedPin, fulfillmentType: result.cart.fulfillmentType || 'delivery', updatedAt: new Date().toISOString() }))
        window.sessionStorage.removeItem('epantry-floating-cart-hidden')
      } catch {}
      notifyFloatingCartUpdated()
      onFinish({ directPurchase: true })
    } catch (err) {
      setError(getCommerceErrorMessage(err, 'Unable to add this pack. Check delivery and stock again.'))
    } finally { addingRef.current = false; setAdding(false) }
  }
  const closeDialog = () => { if (!addingRef.current) onFinish(null) }
  return <dialog ref={ref} aria-labelledby="ingredient-pack-title" onCancel={event => { event.preventDefault(); closeDialog() }} className="ep-ingredient-pack-dialog"
    style={{position:'fixed',inset:0,margin:'auto',width:'min(940px, calc(100% - 24px))',maxHeight:'94dvh',overflow:'hidden',padding:0,border:'1px solid #D7DDCF',borderRadius:16,background:'#F7F6F2',color:'#202421',boxShadow:'0 20px 70px #20242155'}}>
    <style>{`
      .ep-ingredient-pack-dialog::backdrop{background:#20242199}
      .ep-ingredient-pack-dialog:focus{outline:none}
      .ep-ingredient-pack-dialog .ep-pack-shell{display:flex;flex-direction:column;max-height:calc(94dvh - 2px);min-height:0;font-size:14px;line-height:1.45}
      .ep-ingredient-pack-dialog .ep-pack-head{background:#C56C42;padding:17px 22px;display:flex;align-items:center;gap:18px;flex-shrink:0}
      .ep-ingredient-pack-dialog .ep-pack-head-copy{min-width:0;flex:1}
      .ep-ingredient-pack-dialog .ep-pack-head-copy p{font-size:13px;font-weight:650;margin:0 0 3px;color:#202421!important}
      .ep-ingredient-pack-dialog #ingredient-pack-title{font-size:clamp(19px,2.3vw,27px)!important;font-weight:750;line-height:1.18;overflow-wrap:anywhere;color:#202421!important;margin:0}
      .ep-ingredient-pack-dialog .ep-pack-need{border-left:1px solid #20242140;padding-left:18px;flex-shrink:0;color:#202421!important;display:grid;gap:2px;font-size:13px}
      .ep-ingredient-pack-dialog .ep-pack-need strong{font-size:23px;line-height:1.15;color:#202421!important;white-space:nowrap}
      .ep-ingredient-pack-dialog .ep-pack-close{display:grid;place-items:center;background:#F7F6F2!important;color:#202421!important;width:40px;height:40px;border-radius:9px;flex-shrink:0}
      .ep-ingredient-pack-dialog .ep-pack-body{overflow-y:auto;min-height:0;overscroll-behavior:contain;padding:18px 22px 16px;display:flex;flex-direction:column;gap:18px}
      .ep-ingredient-pack-dialog .ep-pack-section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 0 10px}
      .ep-ingredient-pack-dialog .ep-pack-section-head h3,.ep-ingredient-pack-dialog .ep-pack-lower h3{font-size:17px!important;font-weight:750;line-height:1.25;letter-spacing:-.02em;margin:0;color:#202421!important}
      .ep-ingredient-pack-dialog .ep-pack-section-head>span{font-size:13px;color:#173F35!important;white-space:nowrap}
      .ep-ingredient-pack-dialog .ep-pack-table{border:1px solid #D7DDCF;border-radius:10px;overflow:hidden;background:#F7F6F2}
      .ep-ingredient-pack-dialog .ep-pack-columns,.ep-ingredient-pack-dialog .ep-pack-row{display:grid;grid-template-columns:24px minmax(0,1fr) minmax(94px,.32fr) minmax(105px,.35fr);gap:12px;align-items:center;padding:10px 14px}
      .ep-ingredient-pack-dialog .ep-pack-columns{background:#D7DDCF;color:#173F35!important;font-size:12px;font-weight:700;letter-spacing:.01em}
      .ep-ingredient-pack-dialog .ep-pack-list{max-height:min(32dvh,310px);overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#C56C42 #F7F6F2}
      .ep-ingredient-pack-dialog .ep-pack-row{min-height:85px;border-bottom:1px solid #D7DDCF;cursor:pointer;position:relative;box-shadow:inset 3px 0 transparent;margin:0}
      .ep-ingredient-pack-dialog .ep-pack-row:last-child{border-bottom:0}
      .ep-ingredient-pack-dialog .ep-pack-row[data-selected=true]{background:#F2DFD2;box-shadow:inset 3px 0 #C56C42}
      .ep-ingredient-pack-dialog .ep-pack-row:hover{background:#F2DFD280}
      .ep-ingredient-pack-dialog .ep-pack-row[data-selected=true]:hover{background:#F2DFD2}
      .ep-ingredient-pack-dialog .ep-pack-row:focus-within{outline:2px solid #C56C42;outline-offset:-2px}
      .ep-ingredient-pack-dialog .ep-pack-row p,.ep-ingredient-pack-dialog .ep-pack-row strong{margin:0;color:#202421!important;overflow-wrap:anywhere}
      .ep-ingredient-pack-dialog .ep-pack-product{display:flex;align-items:center;gap:12px;min-width:0}
      .ep-ingredient-pack-dialog .ep-pack-product-copy{min-width:0;display:grid;gap:3px;overflow-wrap:anywhere}
      .ep-ingredient-pack-dialog .ep-pack-product-copy strong{font-size:14px;font-weight:700;line-height:1.3}
      .ep-ingredient-pack-dialog .ep-pack-product-copy p{font-size:13px;color:#173F35!important}
      .ep-ingredient-pack-dialog .ep-pack-photo{width:64px;height:64px;flex-shrink:0;border:1px solid #D7DDCF;border-radius:8px;background:#fff;display:grid;place-items:center;overflow:hidden;color:#173F35;font-size:10px;text-align:center}
      .ep-ingredient-pack-dialog .ep-pack-photo>span{display:grid;justify-items:center;gap:2px;padding:4px}
      .ep-ingredient-pack-dialog .ep-pack-photo img{width:100%;height:100%;object-fit:contain}
      .ep-ingredient-pack-dialog .ep-pack-size,.ep-ingredient-pack-dialog .ep-pack-price{display:grid;gap:3px;min-width:0;align-content:center;overflow-wrap:anywhere}
      .ep-ingredient-pack-dialog .ep-pack-size strong{font-size:17px;color:#173F35!important;font-weight:750}
      .ep-ingredient-pack-dialog .ep-pack-size small,.ep-ingredient-pack-dialog .ep-pack-price small{font-size:12px;color:#173F35!important;line-height:1.3}
      .ep-ingredient-pack-dialog .ep-pack-price{text-align:right}
      .ep-ingredient-pack-dialog .ep-pack-price strong{font-size:17px;font-weight:750;font-variant-numeric:tabular-nums}
      .ep-ingredient-pack-dialog .ep-pack-delivery-state{display:flex;align-items:center;gap:4px;font-size:12px;line-height:1.3;font-weight:650}
      .ep-ingredient-pack-dialog .ep-pack-radio{accent-color:#173F35;width:18px;height:18px;margin:0;justify-self:center}
      .ep-ingredient-pack-dialog .ep-pack-lower{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px;align-items:start}
      .ep-ingredient-pack-dialog .ep-pack-pin-panel{min-width:0;display:grid;gap:8px}
      .ep-ingredient-pack-dialog .ep-pack-pin-form{display:flex;align-items:stretch;gap:8px;flex-wrap:wrap}
      .ep-ingredient-pack-dialog .ep-pack-pin-form input{flex:1 1 100px;min-width:0;min-height:44px;border:1px solid #B9C4B3;border-radius:8px;background:#fff!important;color:#202421!important;padding:9px 12px;font-size:16px}
      .ep-ingredient-pack-dialog .ep-pack-btn{background:#C56C42!important;color:#202421!important;border-radius:8px;padding:10px 16px;font-weight:700;min-height:44px;white-space:normal;font-size:14px;line-height:1.25}
      .ep-ingredient-pack-dialog .ep-pack-btn:disabled{opacity:.45;cursor:not-allowed}
      .ep-ingredient-pack-dialog .ep-pack-step{height:42px;width:42px;border:1px solid #B9C4B3;border-radius:7px;display:grid;place-items:center;color:#173F35!important;background:#F7F6F2!important;flex-shrink:0}
      .ep-ingredient-pack-dialog .ep-pack-step:disabled{opacity:.4;cursor:not-allowed}
      .ep-ingredient-pack-dialog .ep-pack-selection{background:#D7DDCF;border-radius:10px;padding:12px 14px;min-width:0;display:grid;gap:8px}
      .ep-ingredient-pack-dialog .ep-pack-selection-top{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}
      .ep-ingredient-pack-dialog .ep-pack-count{display:flex;align-items:center;gap:9px}
      .ep-ingredient-pack-dialog .ep-pack-count output{font-size:18px;font-weight:750;text-align:center;min-width:24px;color:#202421!important}
      .ep-ingredient-pack-dialog .ep-pack-selection p{margin:0;color:#173F35!important;font-size:13px;overflow-wrap:anywhere}
      .ep-ingredient-pack-dialog .ep-pack-note{font-size:13px!important;line-height:1.4;border-left:2px solid #C56C42;padding-left:8px;color:#202421!important}
      .ep-ingredient-pack-dialog .ep-pack-status{font-size:13px;font-weight:650;display:flex;align-items:center;gap:5px;margin:0;overflow-wrap:anywhere}
      .ep-ingredient-pack-dialog .ep-pack-footer{display:flex;align-items:center;gap:14px;padding:12px 22px;background:#D7DDCF;flex-shrink:0;border-top:1px solid #B9C4B3}
      .ep-ingredient-pack-dialog .ep-pack-cancel{font-weight:650;color:#173F35!important;min-height:44px;padding:4px 2px}
      .ep-ingredient-pack-dialog .ep-pack-total{margin-left:auto;display:grid;gap:1px;text-align:right;min-width:0;color:#173F35!important;font-size:12px}
      .ep-ingredient-pack-dialog .ep-pack-total strong{font-size:23px;line-height:1.15;font-weight:750;color:#173F35!important;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
      .ep-ingredient-pack-dialog button:focus-visible,.ep-ingredient-pack-dialog input:focus-visible{outline:2px solid #173F35;outline-offset:2px}
      @media(max-width:640px){
        .ep-ingredient-pack-dialog .ep-pack-head{padding:13px 14px;gap:9px;flex-wrap:wrap}
        .ep-ingredient-pack-dialog .ep-pack-head-copy{flex:1 1 calc(100% - 55px);order:0}
        .ep-ingredient-pack-dialog .ep-pack-close{order:1;width:38px;height:38px}
        .ep-ingredient-pack-dialog .ep-pack-need{order:2;border:0;padding:0;display:flex;align-items:baseline;gap:8px;font-size:13px;flex-basis:100%}
        .ep-ingredient-pack-dialog .ep-pack-need strong{font-size:18px}
        .ep-ingredient-pack-dialog .ep-pack-body{padding:13px 12px;gap:13px}
        .ep-ingredient-pack-dialog .ep-pack-columns{display:none}
        .ep-ingredient-pack-dialog .ep-pack-row{grid-template-columns:20px minmax(0,1fr) minmax(70px,auto);gap:7px 10px;padding:10px;align-items:center}
        .ep-ingredient-pack-dialog .ep-pack-radio{grid-column:1;grid-row:1 / span 2}
        .ep-ingredient-pack-dialog .ep-pack-product{grid-column:2 / -1;grid-row:1;gap:8px}
        .ep-ingredient-pack-dialog .ep-pack-photo{width:54px;height:54px}
        .ep-ingredient-pack-dialog .ep-pack-size{grid-column:2;grid-row:2}
        .ep-ingredient-pack-dialog .ep-pack-price{grid-column:3;grid-row:2}
        .ep-ingredient-pack-dialog .ep-pack-size strong,.ep-ingredient-pack-dialog .ep-pack-price strong{font-size:15px}
        .ep-ingredient-pack-dialog .ep-pack-list{max-height:min(42dvh,290px)}
        .ep-ingredient-pack-dialog .ep-pack-lower{grid-template-columns:minmax(0,1fr);gap:12px}
        .ep-ingredient-pack-dialog .ep-pack-footer{padding:9px 12px;gap:8px;display:grid;grid-template-columns:auto minmax(0,1fr) minmax(0,1.2fr)}
        .ep-ingredient-pack-dialog .ep-pack-footer .ep-pack-btn{padding:9px;font-size:13px}
        .ep-ingredient-pack-dialog .ep-pack-total{margin:0}
        .ep-ingredient-pack-dialog .ep-pack-total strong{font-size:19px}
      }
      @media(max-width:360px){.ep-ingredient-pack-dialog .ep-pack-footer{grid-template-columns:auto minmax(0,1fr)}.ep-ingredient-pack-dialog .ep-pack-footer .ep-pack-btn{grid-column:1 / -1}.ep-ingredient-pack-dialog .ep-pack-total{justify-self:end}}
    `}</style>
    <div className="ep-pack-shell">
      <header className="ep-pack-head">
        <div className="ep-pack-head-copy"><p>Choose packs</p><h2 id="ingredient-pack-title">{request.name}</h2></div>
        <div className="ep-pack-need"><span>{request.extraPurchase ? 'Recipe quantity' : 'Recipe needs'}</span><strong>{quoteChoice?.requirementQuantity??request.quantity} {quoteChoice?.requirementUnit||request.unit}</strong></div>
        <button className="ep-pack-close" type="button" aria-label="Close pack selection" disabled={adding} onClick={closeDialog}><X size={20}/></button>
      </header>
      <div className="ep-pack-body">
        <section style={{minWidth:0}}>
          <div className="ep-pack-section-head"><h3>Available packs</h3><span>{candidates.length} {candidates.length===1?'option':'options'}</span></div>
          <div className="ep-pack-table">
            <div className="ep-pack-columns" aria-hidden="true"><span/><span>Product / Host</span><span>Pack size</span><span style={{textAlign:'right'}}>Price / pack</span></div>
            <div className="ep-pack-list" role="group" aria-label="Available seller packs">
              {candidates.map(row=>{
                const key=packKey(row), active=selectedKey===key, checked=pinChecked?verified[key]:null, delivery=pinChecked?deliveryRows[key]:null
                const livePrice=(!row.relatedOnly && checked?.unitPrice)||delivery?.unitPrice||row.unitPrice
                return <label className="ep-pack-row" key={key} data-selected={active}>
                  <input className="ep-pack-radio" type="radio" name="ingredient-pack" checked={active} disabled={busy||adding} onChange={()=>selectRow(row)}/>
                  <div className="ep-pack-product">
                    <IngredientOfferPhoto url={delivery?.imageUrl || row.imageUrl} name={row.productDisplayName || request.name}/>
                    <div className="ep-pack-product-copy"><strong>{row.productDisplayName || request.name}</strong><p>{row.sellerName}</p>
                      {row.relatedOnly && <small style={{color:'#173F35',fontSize:12}}>Related option</small>}
                      {pinChecked && <span className="ep-pack-delivery-state" style={{color:delivery?.deliveryAvailable?'#173F35':'#8F3226'}}>{delivery?.deliveryAvailable&&<Check size={13} aria-hidden="true"/>}{delivery?.deliveryAvailable?'Delivery available':'Unavailable at PIN'}</span>}
                    </div>
                  </div>
                  <div className="ep-pack-size"><strong>{formatQuantity(row.packQuantity)} {row.packUnit}</strong><small>Up to {delivery?.deliveryAvailable?delivery.deliveryMaximumPackCount:row.maximumPackCount} packs</small></div>
                  <div className="ep-pack-price"><strong>{formatMoney(livePrice)}</strong><small>per pack</small></div>
                </label>
              })}
            </div>
          </div>
        </section>
        <div className="ep-pack-lower">
          <section className="ep-pack-pin-panel">
            <h3>Delivery PIN</h3>
            <form onSubmit={event=>{event.preventDefault();void checkDelivery(pin.trim())}} className="ep-pack-pin-form"><input aria-label="Delivery PIN" inputMode="numeric" maxLength={6} value={pin} placeholder="6-digit PIN" disabled={busy||adding} onChange={event=>{setPin(event.target.value.replace(/\D/g,''));setVerified({});setDeliveryRows({});setCheckedPin('');setError('')}}/><button className="ep-pack-btn" disabled={busy||adding||! /^[1-9]\d{5}$/.test(pin)} type="submit">{busy?'Checking...':'Check delivery'}</button></form>
            {busy && <p role="status" className="ep-pack-status" style={{color:'#173F35'}}>Checking delivery and stock...</p>}
            {!busy && pinChecked && <p role="status" className="ep-pack-status" style={{color:coverageOk?'#173F35':'#8F3226'}}>{coverageOk&&<Check size={17}/>} {selectionMessage}</p>}
            {!busy && pinChecked && !coverageOk && <button type="button" onClick={()=>{closeDialog();openAvailabilityNotifyModal({query:request.name,displayName:request.name,canonicalIngredientId:request.canonicalIngredientId,source:'recipe'})}} style={{color:'#173F35',fontWeight:700,textDecoration:'underline',justifySelf:'start',fontSize:13}}>Notify me when available</button>}
          </section>
          <section className="ep-pack-selection" aria-label="Selected pack quantity">
            <div className="ep-pack-selection-top"><h3>Pack quantity</h3>
              {choice && <div className="ep-pack-count"><button className="ep-pack-step" type="button" aria-label="Decrease packs" disabled={busy||adding||count<=choice.minimumPackCount} onClick={()=>setCount(v=>v-1)}><Minus size={17}/></button><output aria-live="polite">{count}</output><button className="ep-pack-step" type="button" aria-label="Increase packs" disabled={busy||adding||count>=maxCount} onClick={()=>setCount(v=>v+1)}><Plus size={17}/></button></div>}
            </div>
            {choice && <p aria-live="polite">Selected: <strong>{formatQuantity(choice.packQuantity*count)} {choice.packUnit}</strong>{quoteChoice ? ` · ${extra===0?'Exact quantity':extra>0?`${extra} ${quoteChoice.requirementUnit} extra`:`${-extra} ${quoteChoice.requirementUnit} still needed`}` : !request.extraPurchase && suggestedCount ? ` · ${suggestedCount} packs needed` : ''}</p>}
            {quantityMessage && <p role="status" className="ep-pack-note">{request.extraPurchase || relatedChoice ? quantityMessage : manualPack?`Pack weight/volume not specified in ${request.unit}. Adds to grocery basket only; recipe quantity remains unconfirmed.`:quantityMessage}</p>}
          </section>
        </div>
        {error && <p role="alert" style={{color:'#8F3226',padding:10,background:'#F7E6DD',borderRadius:8,margin:0,fontSize:14}}>{error}</p>}
      </div>
      <footer className="ep-pack-footer"><button className="ep-pack-cancel" type="button" disabled={adding} onClick={closeDialog}>Cancel</button>
        {choice && <div className="ep-pack-total" aria-live="polite"><span>Items total</span><strong>{formatMoney({...price,amountMinor:price.amountMinor*count})}</strong></div>}
        <button type="button" className="ep-pack-btn" disabled={directPack?!manualValid:!valid} onClick={()=>{if(directPack){void addManualPack();return}if(valid) onFinish({offerId:quoteChoice.offerId,packId:quoteChoice.packId,productVersionId:quoteChoice.productVersionId,packCount:count,packQuantity:quoteChoice.packQuantity,packUnit:quoteChoice.packUnit,requirementQuantity:quoteChoice.requirementQuantity,requirementUnit:quoteChoice.requirementUnit,unitPrice:quoteChoice.unitPrice,sellerName:quoteChoice.sellerName,productDisplayName:quoteChoice.productDisplayName,imageUrl:deliveryChoice?.imageUrl||choice.imageUrl||'',pincode:checkedPin,suppliedQuantity:supplied})}}>{adding?'Adding...':directPack?'Add to grocery basket':'Add selected packs'}</button>
      </footer>
    </div>
  </dialog>
}

function RecipeTrolleyItem({ item, ingredient }) {
  const photo = item.imageUrl || ingredient?.imageUrl || ingredient?.ingredient?.imageUrl || ''
  const [failed, setFailed] = useState(false)
  useEffect(()=>setFailed(false),[photo])
  return <div className="ep-trolley-item" title={item.name}>
    {photo && !failed ? <img src={photo} alt={item.name} onError={()=>setFailed(true)} loading="lazy"/> : <span>{item.name}</span>}
    {item.packSelection && <small>{item.packSelection.packCount}x</small>}
  </div>
}

function savePendingRecipeCart(
  value,
) {
  try {
    window.sessionStorage.setItem(
      RECIPE_CART_PENDING_KEY,
      JSON.stringify(value),
    )
  } catch {
    // Session persistence is best-effort UX state only.
  }
}


function notifyFloatingCartUpdated() {
  window.dispatchEvent(
    new CustomEvent(
      'epantry-cart-updated',
      {
        detail: {
          show: true,
        },
      },
    ),
  )
}

function notifyFloatingCartFly({
  name,
  sourceElement,
}) {
  const rect =
    sourceElement
      ?.getBoundingClientRect?.()

  window.dispatchEvent(
    new CustomEvent(
      'epantry-cart-fly',
      {
        detail: {
          name,
          startRect:
            rect
              ? {
                  left:
                    rect.left +
                    rect.width /
                      2,
                  top:
                    rect.top +
                    rect.height /
                      2,
                }
              : null,
        },
      },
    ),
  )
}

function readPendingRecipeCart() {
  try {
    const raw =
      window.sessionStorage.getItem(
        RECIPE_CART_PENDING_KEY,
      )

    return raw
      ? JSON.parse(raw)
      : null
  } catch {
    return null
  }
}

function recipeDetailLabel(
  value,
) {
  return String(
    value ||
      '',
  )
    .replace(
      /_/g,
      ' ',
    )
    .replace(
      /\b\w/g,
      (
        character,
      ) =>
        character.toUpperCase(),
    )
}

// The published RecipeVersion API returns preparationTimeMinutes and
// cookingTimeMinutes separately. Never turn an absent/zero default into a
// guessed time, or advertise the development seed's placeholder timings.
function getPublishedRecipeTimeLabels(recipe) {
  if (/\bdevelopment seed\b/i.test(String(recipe?.source?.name || ''))) {
    return { prep: 'Not verified', cook: 'Not verified', total: 'Not verified' }
  }
  const positive = (value) => {
    if (value === null || value === undefined || String(value).trim() === '') return null
    const minutes = Number(value)
    return Number.isSafeInteger(minutes) && minutes > 0 ? minutes : null
  }
  const prep = positive(recipe?.preparationTimeMinutes)
  const cook = positive(recipe?.cookingTimeMinutes)
  return {
    prep: prep === null ? 'Not provided' : `${prep} min`,
    cook: cook === null ? 'Not provided' : `${cook} min`,
    total: prep !== null && cook !== null ? `${prep + cook} min` : 'Not provided',
  }
}

function resolveRecipeDietaryBadge(foodIntelligence) {
  const dietaryRows = Array.isArray(foodIntelligence?.dietary)
    ? foodIntelligence.dietary
    : []

  const eligible = dietaryRows.find((item) =>
    String(item?.outcome || item?.status || '')
      .trim()
      .toLowerCase() === 'eligible',
  )

  const key = String(
    eligible?.ruleKey ||
      eligible?.key ||
      eligible?.label ||
      '',
  )
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/-/g, '_')

  if (key === 'vegetarian' || key === 'vegan') {
    return { label: 'Veg', kind: 'veg' }
  }

  if (key === 'eggitarian' || key === 'non_vegetarian') {
    return { label: 'Non-veg', kind: 'nonveg' }
  }

  return null
}

// Keep Host declarations separate from governed Food Intelligence evidence.
function getRecipeSheetFacts(foodIntelligence, hostSubmission, hostListingMode) {
  if (hostListingMode) {
    const nutrition = hostSubmission?.nutrition || {}
    const nutritionRows = [
      ['Energy', 'energyKcal', 'kcal'], ['Protein', 'proteinG', 'g'],
      ['Carbohydrates', 'carbohydrateG', 'g'], ['Fat', 'fatG', 'g'],
      ['Fibre', 'fiberG', 'g'], ['Sugar', 'sugarG', 'g'], ['Sodium', 'sodiumMg', 'mg'],
    ].filter(([, key]) => nutrition[key] !== null && nutrition[key] !== undefined &&
      String(nutrition[key]).trim() !== '' && Number.isFinite(Number(nutrition[key])) &&
      Number(nutrition[key]) >= 0)
      .map(([name, key, unit]) => ({ name, key, amount: nutrition[key], unit }))
    const allergenRows = (Array.isArray(hostSubmission?.allergens) ? hostSubmission.allergens : [])
      .map(row => ({
        name: recipeDetailLabel(typeof row === 'string' ? row : (row?.key || row?.name || row?.allergenKey || '')),
        status: recipeDetailLabel(typeof row === 'string' ? 'Not declared' :
          (row?.relationship || row?.status || row?.relationType || row?.value || 'Not declared')).replace(/\bhost[-_\s]+declared\b/gi, 'Declared'),
      })).filter(row => row.name)
    const declaredDiet = String(hostSubmission?.dietary || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
    const dietMap = {
      vegetarian: { label: 'Vegetarian', kind: 'veg' },
      veg: { label: 'Vegetarian', kind: 'veg' },
      vegan: { label: 'Vegan', kind: 'veg' },
      non_vegetarian: { label: 'Non-vegetarian', kind: 'nonveg' },
      nonveg: { label: 'Non-vegetarian', kind: 'nonveg' },
      non_veg: { label: 'Non-vegetarian', kind: 'nonveg' },
      eggitarian: { label: 'Eggitarian', kind: 'nonveg' },
      eggetarian: { label: 'Eggetarian', kind: 'nonveg' },
    }
    const dietaryBadge = Object.prototype.hasOwnProperty.call(dietMap, declaredDiet) ? dietMap[declaredDiet] : null
    return {
      nutritionRows, allergenRows, dietaryBadge,
      nutritionBasis: typeof nutrition.basis === 'string' ? nutrition.basis.trim() : '',
      allergenStatement: '',
      dietaryRows: [],
      dietaryLabel: dietaryBadge?.label || (declaredDiet && declaredDiet !== 'not_declared' ? recipeDetailLabel(declaredDiet) : ''),
    }
  }
  return {
    nutritionRows: Array.isArray(foodIntelligence?.nutrition) ? foodIntelligence.nutrition : [],
    allergenRows: (Array.isArray(foodIntelligence?.allergens) ? foodIntelligence.allergens : []).map(row => ({
      name: row?.name || recipeDetailLabel(row?.key) || 'Allergen',
      status: recipeDetailLabel(row?.relationship || row?.relationType || row?.outcome || row?.evidenceState || 'Not declared'),
    })),
    nutritionBasis: typeof foodIntelligence?.basis === 'string' ? foodIntelligence.basis.trim() : '',
    allergenStatement: foodIntelligence?.allergenStatement || '',
    dietaryRows: Array.isArray(foodIntelligence?.dietary) ? foodIntelligence.dietary : [],
    dietaryBadge: resolveRecipeDietaryBadge(foodIntelligence),
    dietaryLabel: '',
  }
}

function RecipeHeroFoodFacts({ description, foodIntelligence, hostSubmission, hostListingMode }) {
  const { nutritionRows, allergenRows, dietaryRows, nutritionBasis, allergenStatement, dietaryLabel, dietaryBadge } =
    getRecipeSheetFacts(foodIntelligence, hostSubmission, hostListingMode)

  const panels = [
    {
      label: 'About the dish',
      content: <p>{description}</p>,
    },
    {
      label: 'Nutrition',
      content: <>
        {nutritionBasis ? <p className="ep-hero-facts-note">{nutritionBasis}</p> : null}
        {nutritionRows.length ? (
          <dl>{nutritionRows.map((item, index) => (
            <div key={`${item?.key || item?.name || 'nutrient'}-${index}`}>
              <dt>{item?.name || recipeDetailLabel(item?.key) || 'Nutrient'}</dt>
              <dd>{item?.amount ?? '—'} {item?.unit || ''}</dd>
            </div>
          ))}</dl>
        ) : <p>Nutrition details are not available.</p>}
      </>,
    },
    {
      label: 'Allergens',
      content: <>
        {allergenStatement ? <p>{allergenStatement}</p> : null}
        {hostListingMode && <CustomerIngredientReview review={hostSubmission?.ingredientReview} />}
        {allergenRows.length ? (
          <dl>{allergenRows.map((item, index) => (
            <div key={`${item.name}-${index}`}><dt>{item.name}</dt><dd>{item.status}</dd></div>
          ))}</dl>
        ) : !allergenStatement ? <p>Allergen information not declared. This does not mean allergen-free.</p> : null}
      </>,
    },
    {
      label: 'Dietary',
      content: dietaryLabel ? <div className="flex items-center gap-2.5 text-[#173F35]">
        {dietaryBadge && <span role="img" aria-label={dietaryBadge.kind === 'veg' ? 'Vegetarian symbol' : 'Non-vegetarian symbol'} className={`grid h-6 w-6 shrink-0 place-items-center rounded-[3px] border-2 ${dietaryBadge.kind === 'veg' ? 'border-[#16803D]' : 'border-[#8B3F27]'}`}>
          {dietaryBadge.kind === 'veg' ? <span className="h-3 w-3 rounded-full bg-[#16803D]" /> : <span className="h-0 w-0 border-x-[6px] border-b-[11px] border-x-transparent border-b-[#8B3F27]" />}
        </span>}{dietaryLabel}
      </div> : dietaryRows.length ? (
        <dl>{dietaryRows.map((item, index) => (
          <div key={`${item?.ruleKey || item?.key || 'dietary'}-${index}`}>
            <dt className="flex items-center gap-2">
              {String(item?.outcome || item?.status || '').toLowerCase() === 'eligible' && resolveRecipeDietaryBadge({ dietary: [item] })?.kind === 'nonveg' && <span role="img" aria-label="Non-vegetarian symbol" className="grid h-5 w-5 shrink-0 place-items-center rounded-[2px] border-2 border-[#8B3F27]"><span className="h-0 w-0 border-x-[5px] border-b-[9px] border-x-transparent border-b-[#8B3F27]" /></span>}
              {recipeDetailLabel(item?.label || item?.ruleKey || item?.key) || 'Dietary suitability'}
            </dt>
            <dd>{recipeDetailLabel(item?.status || item?.outcome || 'Not declared')}</dd>
          </div>
        ))}</dl>
      ) : <p>Dietary suitability is not declared.</p>,
    },
  ]

  return (
    <div className="ep-hero-food-facts" aria-label="Recipe food information">
      {panels.map(({ label, content }) => (
        <details key={label}>
          <summary><span>{label}</span><ChevronDown size={18} aria-hidden="true" /></summary>
          <div className="ep-hero-facts-content">
            {content}
          </div>
        </details>
      ))}
    </div>
  )
}

function RecipeEvidenceFallback({ kind, evidence }) {
  const nutrition = Array.isArray(evidence?.nutrition) ? evidence.nutrition : []
  const allergens = Array.isArray(evidence?.allergens) ? evidence.allergens : []
  const dietaryBadge = resolveRecipeDietaryBadge(evidence)
  const title = {
    nutrition: 'Nutrition',
    allergens: 'Allergens',
    dietary: 'Dietary',
    lineage: 'Calculation source & rule lineage',
  }[kind]
  return (
    <div className="epantry-inline-evidence" aria-live="polite">
      <details className="epantry-intelligence-fallback group">
        <summary className="focus-ring flex cursor-pointer list-none items-center justify-between gap-3">
          <span>{title}</span>
          <span className="epantry-unified-chevron grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[#B9ACDE] bg-white text-[#173F35] transition-transform group-open:rotate-180"><ChevronDown size={16} aria-hidden="true" /></span>
        </summary>
        <div className="epantry-intelligence-fallback-content">
      {kind === 'nutrition' && (
        nutrition.length > 0 ? (
          <dl className="mt-3 grid gap-x-6 sm:grid-cols-2">
            {nutrition.map((row, index) => (
              <div key={row?.key || row?.nutrientId || index} className="flex justify-between gap-4 border-b border-[#DCE0CF] py-2 text-[14px]">
                <dt>{row?.name || recipeDetailLabel(row?.key) || 'Nutrient'}</dt>
                <dd className="font-semibold">{row?.amount ?? '—'} {row?.unit || ''}</dd>
              </div>
            ))}
          </dl>
        ) : <p className="mt-2 text-[14px]">Approved nutrition values cannot currently be verified.</p>
      )}
      {kind === 'allergens' && (
        <div className="mt-2 text-[14px]">
          {evidence?.allergenStatement ? <p className="mb-2 font-medium">{evidence.allergenStatement}</p> : null}
          {allergens.length ? (
            <ul className="space-y-2">
              {allergens.map((row, index) => (
                <li key={row?.key || row?.allergenId || index} className="flex flex-wrap justify-between gap-3 border-b border-[#DCE0CF] py-2">
                  <span>{row?.name || recipeDetailLabel(row?.key) || 'Allergen'}</span>
                  <span className="font-semibold">{recipeDetailLabel(row?.relationship || row?.evidenceState || 'Recorded')}</span>
                </li>
              ))}
            </ul>
          ) : <p>{evidence?.allergenStatement ? 'No further governed allergen relationships are published.' : 'Allergen information cannot currently be verified. This is not an allergen-free claim.'}</p>}
        </div>
      )}
      {kind === 'dietary' && (
        dietaryBadge ? (
          <div className="mt-3 flex items-center gap-3 text-[15px] font-semibold text-[#173F35]">
            <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-[7px] border-2 ${dietaryBadge.kind === 'veg' ? 'border-[#278C49]' : 'border-[#9E583B]'}`} aria-hidden="true">
              {dietaryBadge.kind === 'veg' ? <span className="h-3 w-3 rounded-full bg-[#278C49]" /> : <span className="h-0 w-0 border-x-[7px] border-b-[13px] border-x-transparent border-b-[#9E583B]" />}
            </span>
            {dietaryBadge.label}
          </div>
        ) : <p className="mt-2 text-[14px]">Dietary suitability cannot currently be verified.</p>
      )}
      {kind === 'lineage' && (
        <p className="mt-2 text-[14px]">{evidence?.calculation?.version
          ? `Calculation version: ${evidence.calculation.version}. Evidence: ${recipeDetailLabel(evidence?.evidenceState || 'Unknown')}.`
          : 'Calculation source and rule lineage are not currently available.'}</p>
      )}
        </div>
      </details>
    </div>
  )
}

const RECIPE_RECOMMENDATION_LIMIT = 5

function getRecipeRecommendationKey(item) {
  return String(
    item?.dish?.id ||
      item?.recipe?.id ||
      item?.dish?.slug ||
      '',
  ).trim()
}

function getRecipeRecommendationName(item) {
  return (
    item?.dish?.name ||
    item?.recipe?.title ||
    'Recipe'
  )
}

function getRecipeRecommendationPath(item) {
  return (
    item?.path ||
    `/recipes/${encodeURIComponent(
      item?.dish?.slug || '',
    )}`
  )
}

function RecommendedRecipeCard({
  item,
}) {
  const dish = item?.dish || {}
  const recipe = item?.recipe || {}
  const totalMinutes =
    Number(recipe.preparationTimeMinutes || 0) +
    Number(recipe.cookingTimeMinutes || 0)

  return (
    <div className="relative h-full min-w-0">
    <Link
      to={getRecipeRecommendationPath(item)}
      className="focus-ring group flex h-full min-w-0 flex-col overflow-hidden rounded-[12px] border border-[#DCE0CF] bg-[#F7F6F2] transition-transform duration-300 hover:-translate-y-1 motion-reduce:transform-none motion-reduce:transition-none"
      aria-label={`Open ${getRecipeRecommendationName(item)}`}
    >
      <div className="relative aspect-[4/3] overflow-hidden bg-[#DCE0CF]">
        {dish.heroImageUrl ? (
          <img
            src={dish.heroImageUrl}
            {...publicImageProps(dish.heroImageUrl, { widths: [320, 480, 720], sizes: "(max-width: 640px) 92vw, 28vw" })}
            alt={dish.name || getRecipeRecommendationName(item)}
            className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
          />
        ) : (
          <div className="grid h-full place-items-center text-[#173F35]/45">
            <ChefHat
              size={44}
              strokeWidth={1.45}
              aria-hidden="true"
            />
          </div>
        )}

        <div className="absolute inset-x-2 top-2 flex flex-wrap gap-1.5 sm:inset-x-3 sm:top-3 sm:gap-2">
          {dish.cuisine ? (
            <span className="rounded-full border border-white/65 bg-white/90 px-2 py-0.5 text-[13px] font-semibold uppercase tracking-[0.1em] text-[#173F35] shadow-sm backdrop-blur sm:px-2.5 sm:py-1 sm:text-[13px] sm:font-semibold sm:tracking-[0.12em]">
              {dish.cuisine}
            </span>
          ) : null}
          {dish.course ? (
            <span className="rounded-full border border-amber-100/80 bg-[#F7F6F2]/92 px-2 py-0.5 text-[13px] font-semibold uppercase tracking-[0.1em] text-amber-800 shadow-sm backdrop-blur sm:px-2.5 sm:py-1 sm:text-[13px] sm:font-semibold sm:tracking-[0.12em]">
              {dish.course}
            </span>
          ) : null}
        </div>
      </div>

      <div className="flex flex-1 flex-col p-3 sm:p-4">
        <h3 className="line-clamp-2 min-h-[2.7em] text-[15px] font-semibold leading-[1.35] tracking-normal text-[#173F35] sm:text-[17px] sm:font-semibold sm:tracking-[-0.02em]">
          {getRecipeRecommendationName(item)}
        </h3>

        <div className="mt-1.5 flex min-h-4 items-center gap-1.5 text-[13px] font-medium text-[#202421]/70 sm:mt-2 sm:min-h-5 sm:gap-2 sm:text-[14px] sm:font-semibold">
          {totalMinutes > 0 ? (
            <span>{totalMinutes} min</span>
          ) : null}
          {recipe.difficulty ? (
            <>
              {totalMinutes > 0 ? (
                <span className="text-stone-300">|</span>
              ) : null}
              <span>{recipe.difficulty}</span>
            </>
          ) : null}
        </div>

        <span data-recipe-recommendation-cta className="mt-auto inline-flex items-center justify-between gap-2 rounded-lg bg-[#173F35] px-3 py-2.5 text-sm font-semibold text-[#F7F6F2] transition-colors group-hover:bg-[#202421] sm:mt-4">
          Open recipe
          <ArrowRight
            size={15}
            aria-hidden="true"
          />
        </span>
      </div>
    </Link>
    <BookmarkButton kind="recipe" slug={getRecipeRecommendationPath(item).split('/').pop()} title={getRecipeRecommendationName(item)} className="absolute! right-2 top-2" />
    </div>
  )
}

function RecipeRecommendationShelf({
  eyebrow,
  title,
  description,
  items,
  loading,
  showViewAll = true,
}) {
  if (!loading && items.length === 0) {
    return null
  }

  return (
    <section>
      <div className="mb-3 flex flex-col gap-2 sm:mb-5 sm:gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[13px] font-semibold uppercase tracking-[0.12em] text-[#C86C42] sm:text-[13px] sm:font-semibold sm:tracking-[0.18em]">
            {eyebrow}
          </p>
          <h2 className="mt-1 text-[24px] font-semibold leading-[1.25] text-[#173F35] sm:text-[32px] sm:font-semibold sm:tracking-[-0.035em]">
            {title}
          </h2>
          {description ? (
            <p className="mt-1 hidden max-w-2xl text-[13px] font-medium leading-4 text-[#202421]/70 sm:mt-1.5 sm:block sm:text-sm sm:leading-6">
              {description}
            </p>
          ) : null}
        </div>

        {showViewAll ? (
        <Link
          to="/recipes"
          className="focus-ring inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full border border-[#DCE0CF] bg-[#F7F6F2] px-3 py-1.5 text-[13px] font-semibold text-[#173F35] shadow-sm transition hover:border-emerald-700 hover:bg-[#173F35] hover:text-white sm:gap-2 sm:px-4 sm:py-2.5 sm:text-sm sm:font-semibold"
        >
          View all
          <ArrowRight
            size={16}
            aria-hidden="true"
          />
        </Link>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-5">
        {loading
          ? Array.from({ length: RECIPE_RECOMMENDATION_LIMIT }).map((_, index) => (
              <div
                key={index}
                className={[
                  'aspect-[0.76/1] animate-pulse rounded-[18px] border border-[#DCE0CF] bg-[#F7F6F2] sm:rounded-[24px]',
                  index >= 4 ? 'hidden sm:block' : '',
                ].join(' ')}
              />
            ))
          : items.map((item, index) => (
              <div
                key={getRecipeRecommendationKey(item)}
                className={index >= 4 ? 'hidden h-full sm:block' : 'h-full'}
              >
                <RecommendedRecipeCard
                  item={item}
                />
              </div>
            ))}
      </div>
    </section>
  )
}


function HostDeclaredRecipeFacts({ submission, section }) {
  const nutrition = submission?.nutrition || {}
  const facts = [
    ['Energy', 'energyKcal', 'kcal'], ['Protein', 'proteinG', 'g'],
    ['Carbohydrates', 'carbohydrateG', 'g'], ['Fat', 'fatG', 'g'],
    ['Fibre', 'fiberG', 'g'], ['Sugar', 'sugarG', 'g'], ['Sodium', 'sodiumMg', 'mg'],
  ].filter(([, key]) => nutrition[key] !== null && nutrition[key] !== undefined && nutrition[key] !== '')
  const allergenRows = (submission?.allergens || []).map(row => ({
    name: typeof row === 'string' ? row : (row.key || row.name || row.allergenKey || ''),
    status: typeof row === 'string' ? 'Not specified' : String(row.status || row.relationType || row.value || 'Not specified').replace(/host[- ]declared/gi, 'Declared').replace(/_/g, ' ').replace(/^\w/, letter => letter.toUpperCase()),
  })).filter(row => row.name)
  const name = section === 'nutrition' ? 'Nutrition' : section === 'allergens' ? 'Allergens' : 'Dietary'
  return (
    <details className="epantry-guide-accordion group border-b border-[#DCE0CF]">
      <summary className="focus-ring flex cursor-pointer list-none items-center justify-between px-3 py-2.5 text-[15px] font-semibold text-[#173F35] sm:px-5 sm:py-4 sm:text-xl">
        <span className="flex-1">{name}</span>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[#B9ACDE] bg-white text-[#173F35] transition-transform group-open:rotate-180"><ChevronDown size={16} aria-hidden="true" /></span>
      </summary>
      <div className="border-t border-[#DCE0CF] bg-[#F7F6F2] p-4 sm:p-5">
        
        {section === 'nutrition' ? (facts.length ? (
          <dl className="grid gap-x-6 sm:grid-cols-2">
            {facts.map(([label, key, unit]) => <div key={key} className="flex justify-between border-b border-[#DCE0CF] py-2 text-sm"><dt>{label}</dt><dd className="font-semibold">{nutrition[key]} {unit}</dd></div>)}
          </dl>
        ) : <p className="text-sm">Nutrition not declared.</p>) : null}
        {section === 'allergens' ? (allergenRows.length ? (
          <dl className="space-y-2">{allergenRows.map((row, i) => <div key={i} className="flex flex-wrap justify-between gap-2 border-b border-[#DCE0CF] pb-2 text-sm"><dt>{row.name}</dt><dd className="font-semibold">{row.status}</dd></div>)}</dl>
        ) : <p className="text-sm">Allergen status not declared.</p>) : null}
        {section === 'dietary' ? (() => {
          const value = String(submission?.dietary || '').toLowerCase().trim().replace(/[_-]/g, ' ')
          const nonVeg = /non.?veg|non vegetarian|meat|eggetarian/i.test(value)
          const veg = !nonVeg && /vegetarian|^veg$|vegan/i.test(value)
          const label = nonVeg ? 'Non-vegetarian' : veg ? (value === 'vegan' ? 'Vegan' : 'Vegetarian') : (submission?.dietary || 'Not declared')
          return <div className="inline-flex items-center gap-2.5 text-[15px] font-semibold text-[#173F35]">
            {(nonVeg || veg) && <span aria-label={nonVeg ? 'Non-vegetarian symbol' : 'Vegetarian symbol'} className={`grid h-[23px] w-[23px] place-items-center rounded-[3px] border-2 ${nonVeg ? 'border-[#9A4836]' : 'border-[#16803D]'}`}>{nonVeg ? <span className="h-0 w-0 border-x-[6px] border-b-[11px] border-x-transparent border-b-[#9A4836]"/> : <span className="h-[10px] w-[10px] rounded-full bg-[#16803D]"/>}</span>}
            {label}
          </div>
        })() : null}
      </div>
    </details>
  )
}

// Host recipes have no canonical RecipeVersion ID, but matched ingredients
// still use the customer's SAME canonical Pantry identity and purchase checks.
// Read the existing inventory rather than calling /recipes/host-slug/pantry.
async function reconcileHostRecipeIngredientsWithPantry(ingredients) {
  const relevantIds = [...new Set((ingredients || [])
    .map(getRecipeIngredientCanonicalId).filter(Boolean))]
  if (!relevantIds.length) return { ingredients: [] }
  const first = await getPantry({ page: 1, limit: 50 })
  const pantryItems = [...(first.items || [])]
  const pages = Math.min(100, Math.max(1, Number(first.pagination?.pages) || 1))
  for (let page = 2; page <= pages; page += 1) {
    const result = await getPantry({ page, limit: 50 })
    pantryItems.push(...(result.items || []))
  }
  const matching = new Map()
  for (const item of pantryItems) {
    const id = String(item?.canonicalIngredientId || item?.canonicalIngredient?._id ||
      item?.canonicalIngredient?.id || item?.ingredient?.id || '').trim()
    if (!id || !relevantIds.includes(id)) continue
    const state = String(item?.state || item?.currentState || item?.projectedState ||
      item?.projection?.state || 'uncertain')
    const mapped = ['confirmed_available', 'replenished_elsewhere', 'inferred_available'].includes(state)
      ? 'available' : state === 'running_low' ? 'partial' : state === 'out' ? 'missing' : 'uncertain'
    matching.set(id, { canonicalIngredientId: id, status: mapped })
  }
  return { ingredients: relevantIds.map(id => matching.get(id) ||
    { canonicalIngredientId: id, status: 'uncertain' }) }
}

// Keep customer ratings separate from recipe food facts, pantry and SEO.
function RecipeEngagementStrip({ ratingSlug, bookmarkSlug, title }) {
  const { isAuthenticated, isBootstrapping, customerEnabled, superAdminEnabled, activeMode, currentUser } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const canInteract = !isBootstrapping && (!isAuthenticated || (customerEnabled && !superAdminEnabled && activeMode !== 'host'))
  const userId = String(currentUser?._id || currentUser?.id || currentUser?.uid || currentUser?.firebaseUid || '')
  const endpoint = `/recipes/${encodeURIComponent(ratingSlug)}/ratings`
  const [summary, setSummary] = useState(null)
  const [myRating, setMyRating] = useState(null)
  const [choice, setChoice] = useState(0)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [canRate, setCanRate] = useState(true)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const mounted = useRef(false)
  const version = useRef(0)
  const unpack = response => response?.data?.data ?? response?.data ?? {}

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; version.current += 1 }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const requestVersion = version.current
    apiClient.get(endpoint, { signal: controller.signal }).then(response => {
      if (!controller.signal.aborted && version.current === requestVersion) setSummary(unpack(response))
    }).catch(() => { if (!controller.signal.aborted && version.current === requestVersion) setSummary(null) })
    return () => controller.abort()
  }, [endpoint])

  useEffect(() => {
    if (!canInteract || !isAuthenticated) return undefined
    const controller = new AbortController()
    const requestVersion = version.current
    apiClient.get(`${endpoint}/me`, { signal: controller.signal }).then(response => {
      if (controller.signal.aborted || version.current !== requestVersion) return
      const result = unpack(response)
      setMyRating(result.myRating ?? null)
      setCanRate(result.canRate !== false)
      if (result.canRate === false) setOpen(false)
      setChoice(previous => previous || result.myRating || 0)
    }).catch(() => {})
    return () => controller.abort()
  }, [endpoint, canInteract, isAuthenticated, userId])

  const submit = async event => {
    event.preventDefault()
    if (busy || !canInteract || !isAuthenticated || !canRate || !Number.isInteger(choice) || choice < 1 || choice > 5) return
    const requestVersion = ++version.current
    setBusy(true); setError(''); setMessage('')
    try {
      const token = unpack(await apiClient.get('/auth/csrf'))?.csrfToken
      if (!token) throw new Error('Unable to verify your session. Please retry.')
      if (!mounted.current || version.current !== requestVersion) return
      const result = unpack(await apiClient.put(`${endpoint}/me`, { rating: choice }, { headers: { 'x-csrf-token': token } }))
      if (!mounted.current || version.current !== requestVersion) return
      setSummary(result); setMyRating(result.myRating); setOpen(false); setMessage('Your rating has been saved.')
    } catch (err) {
      if (mounted.current && version.current === requestVersion) setError(err?.response?.data?.message || err?.message || 'Unable to save your rating. Please try again.')
    } finally { if (mounted.current && version.current === requestVersion) setBusy(false) }
  }

  const average = summary?.average
  const showScore = typeof average === 'number' && Number.isFinite(average) && average > 3.5 && average <= 5 && summary.count > 0
  const scoreText = showScore ? (Number(average.toFixed(1)) > 3.5 ? average.toFixed(1) : Number(average.toFixed(2)) > 3.5 ? average.toFixed(2) : '>3.5') : ''
  if (!showScore && !canInteract) return null
  return (
    <section className="order-3 pt-5 pb-1 sm:pt-7 sm:pb-2" aria-label="Recipe rating and saved items">
      <div className="flex flex-wrap items-center justify-center gap-x-7 gap-y-4 sm:gap-x-10">
        {showScore && <div className="flex items-center justify-center gap-3" aria-label={`${average.toFixed(3)} out of 5 from ${summary.count} ratings`}>
          <span className="text-[32px] font-semibold leading-none tabular-nums text-[#173F35]">{scoreText}</span>
          <span className="relative inline-flex gap-1 text-[#D7DDCF]" aria-hidden="true">
            {[1, 2, 3, 4, 5].map(n => <span key={n} className="relative inline-block size-5">
              <Star size={20} fill="currentColor" strokeWidth={1.5}/>
              <span className="absolute inset-y-0 left-0 overflow-hidden text-[#C56C42]" style={{ width: `${Math.min(1, Math.max(0, average - n + 1)) * 100}%` }}><Star size={20} fill="currentColor" strokeWidth={1.5}/></span>
            </span>)}
          </span>
        </div>}
        {canInteract && <div className="flex flex-wrap items-center justify-center gap-3">
          <button type="button" aria-expanded={open && canRate} onClick={() => {
            if (!isAuthenticated) { navigate(`/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`); return }
            if (!canRate) { setOpen(false); setError(''); setMessage('You cannot rate your own recipe.'); return }
            setOpen(previous => !previous); setMessage(''); setError(''); setChoice(previous => previous || myRating || 0)
          }} className="focus-ring inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-[#C9D5CA] px-4 py-2 text-[15px] font-semibold text-[#173F35] transition hover:border-[#C86C42] hover:bg-[#F8EEE8]">
            <Check size={19} aria-hidden="true" />{myRating ? 'Edit your rating' : 'Ate it? Rate it'}
          </button>
          <div className="relative flex flex-col items-center"><BookmarkButton kind="recipe" slug={bookmarkSlug} title={title} variant="try" /></div>
        </div>}
      </div>
      {open && canInteract && isAuthenticated && canRate && <form onSubmit={submit} className="mx-auto mt-4 w-full max-w-md border-t border-[#D7DDCF] bg-[#F8EEE8] p-4 text-center sm:p-5">
        <fieldset disabled={busy}>
          <legend className="mx-auto text-[16px] font-semibold text-[#173F35]">How was this recipe?</legend>
          <div className="my-3 flex flex-wrap justify-center gap-1" role="group" aria-label="Choose your rating">
            {[1, 2, 3, 4, 5].map(n => <button key={n} type="button" aria-label={`${n} ${n === 1 ? 'star' : 'stars'}`} aria-pressed={choice === n} onClick={() => setChoice(n)} className="focus-ring inline-flex size-11 items-center justify-center rounded-md hover:bg-white/60"><Star size={26} color={n <= choice ? '#C56C42' : '#66746A'} fill={n <= choice ? '#C56C42' : 'none'} /></button>)}
          </div>
        </fieldset>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" disabled={busy} onClick={() => { setOpen(false); setError(''); setChoice(myRating || 0) }} className="focus-ring min-h-11 rounded-md border border-[#C9D5CA] px-4 text-sm font-semibold text-[#173F35]">Cancel</button>
          <button type="submit" disabled={busy || !choice} className="focus-ring min-h-11 rounded-md bg-[#173F35] px-4 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save rating'}</button>
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-[#A34B32]">{error}</p>}
      </form>}
      {message && <p role="status" className="mt-3 text-center text-sm font-medium text-[#173F35]">{message}</p>}
    </section>
  )
}

export default function RecipeDetailPage() {
  const {
    slug,
  } =
    useParams()

  const hostListingMode = /(?:^host--[a-f0-9]{24}$|-[a-f0-9]{10}$)/i.test(String(slug || ''))

  const location =
    useLocation()

  const navigate =
    useNavigate()

  const {
    isAuthenticated,
    isBootstrapping,
    user,
    customerEnabled,
    superAdminEnabled,
    activeMode,
  } =
    useAuth()

  const [
    data,
    setData,
  ] =
    useState(
      null,
    )

  const [
    cookNextRecipes,
    setCookNextRecipes,
  ] =
    useState(
      [],
    )

  const [
    similarRecipes,
    setSimilarRecipes,
  ] =
    useState(
      [],
    )

  const [
    recipeRecommendationsLoading,
    setRecipeRecommendationsLoading,
  ] =
    useState(
      false,
    )

  const [recipeDiscovery, setRecipeDiscovery] = useState(null)
  const [recipeDiscoveryLoading, setRecipeDiscoveryLoading] = useState(false)
  const [
    scaledData,
    setScaledData,
  ] =
    useState(
      null,
    )

  const [
    servings,
    setServings,
  ] =
    useState(
      1,
    )

  const [cookingOpen, setCookingOpen] = useState(false)
  const [creatingCookingPlan, setCreatingCookingPlan] = useState(false)
  const cookingPlanLockRef = useRef(false)
  const [cookingPlanError, setCookingPlanError] = useState('')

  const [
    loading,
    setLoading,
  ] =
    useState(
      true,
    )

  const [
    scaling,
    setScaling,
  ] =
    useState(
      false,
    )

  const [
    error,
    setError,
  ] =
    useState(
      '',
    )

  const [
    recipeHeroView,
    setRecipeHeroView,
  ] =
    useState(
      'photo',
    )

  const ingredientsSectionRef = useRef(null)

  function scrollToRecipeIngredients() {
    const section = ingredientsSectionRef.current
    if (!section) return

    const disclosure = section.closest('details.epantry-prep-disclosure')
    if (disclosure) disclosure.open = true
    const target = disclosure || section
    const navbar = document.querySelector('.ep-nav-root')
    const navbarHeight = navbar?.getBoundingClientRect().height || 0
    target.style.scrollMarginTop = `${Math.ceil(navbarHeight) + 12}px`
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const focusTarget = disclosure?.querySelector('summary') || section
    focusTarget.focus({ preventScroll: true })
    target.scrollIntoView({ behavior: reduceMotion ? 'instant' : 'smooth', block: 'start', inline: 'nearest' })
  }

  const [
    detailsFoodIntelligenceRecord,
    setDetailsFoodIntelligence,
  ] =
    useState(
      null,
    )

  const detailsFoodIntelligence = detailsFoodIntelligenceRecord?.value ?? null

  const [
    pantryReconciliation,
    setPantryReconciliation,
  ] =
    useState(
      null,
    )

  const [
    pantryLoading,
    setPantryLoading,
  ] =
    useState(
      false,
    )

  const [
    pantryActionKey,
    setPantryActionKey,
  ] =
    useState(
      '',
    )

  const [
    pantryError,
    setPantryError,
  ] =
    useState(
      '',
    )

  const [
    pantrySuccess,
    setPantrySuccess,
  ] =
    useState(
      '',
    )

  // Recover an existing canonical ID when older recipe rows omit the linkage.
  // No catalog item is created and no approximate/fuzzy match is accepted.
  const [catalogRecoveredIds, setCatalogRecoveredIds] = useState({})
  const ingredientLookupCacheRef = useRef(new Map())
  const [confirmedIngredientIds, setConfirmedIngredientIds] = useState({})
  const [matchingIngredient, setMatchingIngredient] = useState(null)
  const [matchSearch, setMatchSearch] = useState('')
  const [matchOptions, setMatchOptions] = useState([])
  const [matchLoading, setMatchLoading] = useState(false)
  const [matchError, setMatchError] = useState('')
  // Customer-confirmed name-to-catalog choices survive a refresh without
  // altering the published recipe or assigning IDs to unrelated ingredients.
  const ingredientMatchStorageKey = `epantry:recipe-ingredient-match:${String(user?.id || user?._id || user?.uid || 'guest')}:${slug}`
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(ingredientMatchStorageKey) || '{}')
      setConfirmedIngredientIds(
        saved && typeof saved === 'object' && !Array.isArray(saved)
          ? Object.fromEntries(Object.entries(saved).filter(([, id]) => /^[a-f0-9]{24}$/i.test(String(id))))
          : {},
      )
    } catch {
      setConfirmedIngredientIds({})
    }
  }, [ingredientMatchStorageKey])
  const [resolvedIngredientIds, setResolvedIngredientIds] = useState(() => new Set())
  // Presentation only: an explicit I-have decision is not a confirmed stock quantity.
  const [markedHave, setMarkedHave] = useState(() => ({ scope: '', ids: new Set() }))
  const [pantryGroupScope, setPantryGroupScope] = useState('')
  const [ingredientPackRequest, setIngredientPackRequest] = useState(null)
  const ingredientPackResolve = useRef(null)
  const finishIngredientPack = useCallback((selection) => {
    const resolve = ingredientPackResolve.current
    ingredientPackResolve.current = null
    setIngredientPackRequest(null)
    resolve?.(selection)
  }, [])
  useEffect(() => () => {
    ingredientPackResolve.current?.(null)
    ingredientPackResolve.current = null
  }, [slug])

  const [pantrySetupItem, setPantrySetupItem] = useState(null)
  const [setupQuantity, setSetupQuantity] = useState('')
  const [setupUnit, setSetupUnit] = useState('g')
  const [setupStorage, setSetupStorage] = useState('pantry')
  const [setupUseSoon, setSetupUseSoon] = useState('')
  const [setupSaving, setSetupSaving] = useState(false)
  const [setupError, setSetupError] = useState('')

  const [
    shoppingTray,
    setShoppingTray,
  ] =
    useState(
      [],
    )

  const [
    cartError,
    setCartError,
  ] =
    useState(
      '',
    )

  const [
    restaurantOrderSubmitting,
    setRestaurantOrderSubmitting,
  ] =
    useState(
      false,
    )
  const [readyPinDraft, setReadyPinDraft] = useState('')
  const [readyQuote, setReadyQuote] = useState(null)
  const [readyQuoteBusy, setReadyQuoteBusy] = useState(false)
  const [readyQuoteError, setReadyQuoteError] = useState('')
  const readyQuoteRequestIdRef = useRef(0)
  const [readyPin, setReadyPin] = useState('')
  const [readyOffers, setReadyOffers] = useState([])
  const [readyOrderBusy, setReadyOrderBusy] = useState('')
  const [readyOrderError, setReadyOrderError] = useState('')
  const [readyQuantity, setReadyQuantity] = useState(1)

  const [
    restaurantOrderError,
    setRestaurantOrderError,
  ] =
    useState(
      '',
    )

  const restaurantOrderResumeRef =
    useRef(
      false,
    )

  const ingredientDecisionLockRef =
    useRef(
      new Set(),
    )

  const loadRecipe =
    useCallback(
      async () => {
        setLoading(
          true,
        )

        setError(
          '',
        )

        try {
          const nextData =
            await getPublicRecipe(
              slug,
            )

          setData(
            nextData,
          )

          const baseServings =
            Number(
              nextData?.recipe
                ?.baseServings ||
              1,
            )

          setServings(
            getCookingJourney(slug)?.servings || Math.max(1, baseServings),
          )
        } catch (loadError) {
          setError(
            loadError?.message ||
            'Unable to load recipe.',
          )
        } finally {
          setLoading(
            false,
          )
        }
      },
      [
        slug,
      ],
    )

  useEffect(
    () => {
      loadRecipe()
    },
    [
      loadRecipe,
    ],
  )

  useEffect(() => { setRecipeHeroView('photo') }, [slug])

  useEffect(
    () => {
      const currentSlug =
        String(
          data?.dish?.slug ||
          slug ||
          '',
        ).trim()

      if (!currentSlug || !data?.dish) {
        setCookNextRecipes([])
        setSimilarRecipes([])
        return undefined
      }

      let active = true

      async function loadRecipeRecommendations() {
        setRecipeRecommendationsLoading(true)

        const cuisine =
          String(
            data?.dish?.cuisine ||
            '',
          ).trim()

        const course =
          String(
            data?.dish?.course ||
            '',
          ).trim()

        try {
          const [generalResult, courseResult, cuisineResult] =
            await Promise.all([
              listPublicRecipes({
                page: 1,
                limit: 24,
              }),
              course
                ? listPublicRecipes({
                    page: 1,
                    limit: 18,
                    course,
                  })
                : Promise.resolve({ recipes: [] }),
              cuisine
                ? listPublicRecipes({
                    page: 1,
                    limit: 18,
                    cuisine,
                  })
                : Promise.resolve({ recipes: [] }),
            ])

          if (!active) {
            return
          }

          const withoutCurrent =
            (items) =>
              (items || []).filter(
                (item) =>
                  String(
                    item?.dish?.slug ||
                    '',
                  ).trim() !== currentSlug,
              )

          const generalRecipes =
            withoutCurrent(
              generalResult?.recipes,
            )

          const courseRecipes =
            withoutCurrent(
              courseResult?.recipes,
            )

          const cuisineRecipes =
            withoutCurrent(
              cuisineResult?.recipes,
            )

          const makeUnique =
            (items) => {
              const seen = new Set()

              return items.filter(
                (item) => {
                  const key =
                    getRecipeRecommendationKey(item)

                  if (!key || seen.has(key)) {
                    return false
                  }

                  seen.add(key)
                  return true
                },
              )
            }

          const nextCook =
            makeUnique([
              ...courseRecipes,
              ...generalRecipes,
            ]).slice(0, RECIPE_RECOMMENDATION_LIMIT)

          const cookKeys =
            new Set(
              nextCook.map(
                getRecipeRecommendationKey,
              ),
            )

          const nextSimilar =
            makeUnique([
              ...cuisineRecipes,
              ...courseRecipes,
              ...generalRecipes,
            ])
              .filter(
                (item) =>
                  !cookKeys.has(
                    getRecipeRecommendationKey(item),
                  ),
              )
              .slice(0, RECIPE_RECOMMENDATION_LIMIT)

          setCookNextRecipes(nextCook)
          setSimilarRecipes(nextSimilar)
        } catch {
          if (active) {
            setCookNextRecipes([])
            setSimilarRecipes([])
          }
        } finally {
          if (active) {
            setRecipeRecommendationsLoading(false)
          }
        }
      }

      loadRecipeRecommendations()

      return () => {
        active = false
      }
    },
    [
      data?.dish,
      slug,
      hostListingMode,
    ],
  )

  useEffect(() => {
    if (!slug || (!data?.recipe?.id && !data?.hostSubmission?.id)) {
      setRecipeDiscovery(null)
      setRecipeDiscoveryLoading(false)
      return undefined
    }
    let active = true
    setRecipeDiscovery(null)
    setRecipeDiscoveryLoading(true)
    getRecipeDiscovery(slug)
      .then(result => { if (active) setRecipeDiscovery(result || null) })
      .catch(() => { if (active) setRecipeDiscovery(null) })
      .finally(() => { if (active) setRecipeDiscoveryLoading(false) })
    return () => { active = false }
  }, [slug, data?.recipe?.id, data?.hostSubmission?.id])

  useEffect(
    () => {
      const recipeVersionId =
        data?.recipe?.id

      if (!recipeVersionId || hostListingMode) {
        setDetailsFoodIntelligence(
          null,
        )
        return undefined
      }

      let active =
        true

      async function loadDetailsFoodIntelligence() {
        try {
          const result =
            await getRecipeFoodIntelligence(
              recipeVersionId,
            )

          if (active) {
            setDetailsFoodIntelligence(
              { recipeVersionId, value: result },
            )
          }
        } catch {
          if (active) {
            setDetailsFoodIntelligence(
              null,
            )
          }
        }
      }

      loadDetailsFoodIntelligence()

      return () => {
        active =
          false
      }
    },
    [
      data?.recipe?.id,
      hostListingMode,
    ],
  )

  const customerContextBlocked =
    isAuthenticated === true &&
    (
      superAdminEnabled === true ||
      activeMode === 'host' ||
      customerEnabled !== true
    )

  const canUseCustomerFeatures =
    isAuthenticated &&
    customerEnabled ===
      true &&
    superAdminEnabled !==
      true &&
    activeMode !==
      'host'

  const haveScope = JSON.stringify([String(user?.id || user?._id || user?.uid || ''), slug])
  const pantryAvailabilityScope = JSON.stringify([haveScope, servings])

  const showCustomerActionControls =
    canUseCustomerFeatures ||
    customerContextBlocked

  function changeRecipeServings(delta) {
    const next = Math.max(1, Math.min(1000, Number(servings) + delta))
    if (next === Number(servings)) return
    const saved = readPendingRecipeCart()
    if (saved?.slug === slug && Array.isArray(saved.items) && saved.items.length > 0) {
      savePendingRecipeCart({ slug, servings: next, items: [] })
      setShoppingTray([])
      notifyFloatingCartUpdated()
    }
    setServings(next)
  }

  function openCustomerAccessRequired() {
    const returnTo =
      `${location.pathname}${location.search}${location.hash}`

    navigate(
      `/customer-access-required?returnTo=${encodeURIComponent(
        returnTo,
      )}`,
    )
  }


  // Preserve the selected serving size when a customer returns from the
  // authoritative Outcome Plan, Cart or Checkout. Never persist Pantry stock.
  useEffect(() => {
    if (!data?.recipe?.id || !slug) return
    const current = getCookingJourney(slug)
    if (current && current.servings !== Number(servings)) {
      saveCookingJourney({
        slug, servings,
        stepIndex: current.stepIndex,
        planId: null, cartId: null, orderId: null,
      })
    }
  }, [data?.recipe?.id, servings, slug])

  useEffect(() => {
    if (new URLSearchParams(location.search).get('cook') !== '1') return
    if (Array.isArray(data?.steps) && data.steps.length > 0) setCookingOpen(true)
  }, [data?.steps, location.search])

  function closeGuidedCooking() {
    setCookingOpen(false)
    const params = new URLSearchParams(location.search)
    if (params.get('cook') === '1') {
      params.delete('cook')
      const remaining = params.toString()
      navigate(`${location.pathname}${remaining ? `?${remaining}` : ''}${location.hash}`, { replace: true })
    }
  }

  function openGuidedCooking() {
    if (!Array.isArray(data?.steps) || data.steps.length === 0) return
    const current = getCookingJourney(slug)
    saveCookingJourney({ slug, servings, stepIndex: current?.stepIndex || 0 })
    setCookingOpen(true)
  }

  async function createMissingOnlyCookingPlan() {
    if (cookingPlanLockRef.current || hostListingMode || !data?.recipe?.id) return
    if (!canUseCustomerFeatures) {
      // Preserve the recipe and servings through the existing access flow.
      saveCookingJourney({ slug, servings, stepIndex: getCookingJourney(slug)?.stepIndex || 0 })
      openCustomerAccessRequired()
      return
    }
    cookingPlanLockRef.current = true
    setCreatingCookingPlan(true)
    setCookingPlanError('')
    try {
      saveCookingJourney({ slug, servings, stepIndex: getCookingJourney(slug)?.stepIndex || 0,
        planId: null, cartId: null, orderId: null })
      const result = await createRecipeOutcomePlan(slug, {
        targetServings: Number(servings),
        purchaseMode: 'missing_only',
        idempotencyKey: createOutcomePlanIdempotencyKey('cooking-missing'),
      })
      const planId = result?.plan?.id
      if (!planId) throw new Error('The Pantry plan did not return an ID.')
      saveCookingJourney({ slug, servings, planId, cartId: null, orderId: null })
      setCookingOpen(false)
      navigate(`/outcome-plans/${encodeURIComponent(planId)}`)
    } catch (err) {
      setCookingPlanError(getOutcomePlanErrorMessage(err, 'Unable to compare your Pantry for this recipe.'))
    } finally {
      cookingPlanLockRef.current = false
      setCreatingCookingPlan(false)
    }
  }


  useEffect(
    () => {
      if (
        !data?.recipe ||
        !slug
      ) {
        return
      }

      let active =
        true

      async function loadScaling() {
        setScaling(
          true,
        )

        try {
          const nextScaledData =
            await scalePublicRecipe(
              slug,
              servings,
            )

          if (active) {
            setScaledData(
              nextScaledData,
            )
          }
        } catch (scaleError) {
          if (active) {
            setError(
              scaleError?.message ||
              'Unable to scale recipe.',
            )
          }
        } finally {
          if (active) {
            setScaling(
              false,
            )
          }
        }
      }

      loadScaling()

      return () => {
        active =
          false
      }
    },
    [
      data?.recipe,
      servings,
      slug,
    ],
  )

  const rawIngredientRows =
    useMemo(
      () => {
        const scaled =
          scaledData?.scaling
            ?.ingredients

        if (
          Array.isArray(
            scaled,
          ) &&
          scaled.length >
            0
        ) {
          return scaled
        }

        return (
          data?.ingredients ||
          []
        ).map(
          (
            ingredient,
          ) => ({
            ...ingredient,

            displayQuantity:
              ingredient.quantity,

            displayUnit:
              ingredient.unit,
          }),
        )
      },
      [
        data?.ingredients,
        scaledData,
      ],
    )

  // Recover missing canonical IDs using the existing customer catalog lookup.
  // No fuzzy guess is automatically accepted; only one unique exact name/alias
  // match (including an explicitly written parenthetical ingredient name).
  useEffect(() => {
    if (!canUseCustomerFeatures || hostListingMode) return undefined
    let active = true
    const names = [...new Set(rawIngredientRows
      .filter((ingredient) => !getRecipeIngredientCanonicalId(ingredient))
      .map(getRecipeIngredientName)
      .filter((name) => name.length >= 2 && name.length <= 100))]
    if (!names.length) return undefined

    Promise.all(names.map(async (name) => {
      const key = catalogNameKey(name)
      let request = ingredientLookupCacheRef.current.get(key)
      if (!request) {
        request = (async () => {
          const terms = catalogLookupTerms(name)
          const matches = new Map()
          for (const term of terms) {
            try {
              const response = await apiClient.get('/community/ingredients', {
                params: { search: term, limit: 30 },
              })
              for (const item of response?.data?.data?.ingredients || []) {
                const names = [item.canonicalName, ...(item.aliases || [])]
                  .map(catalogNameKey)
                const id = String(item.id || '')
                if (/^[a-f0-9]{24}$/i.test(id) && names.includes(term)) {
                  matches.set(id, item)
                }
              }
            } catch {
              // Customer catalog search can be temporarily unavailable.
            }
          }
          return matches.size === 1 ? [...matches.keys()][0] : ''
        })()
        ingredientLookupCacheRef.current.set(key, request)
      }
      return [key, await request]
    })).then((matches) => {
      if (!active) return
      const recovered = Object.fromEntries(matches.filter(([, id]) => Boolean(id)))
      if (Object.keys(recovered).length) {
        setCatalogRecoveredIds((previous) => ({ ...previous, ...recovered }))
      }
    })
    return () => { active = false }
  }, [rawIngredientRows, canUseCustomerFeatures, hostListingMode])

  const ingredientRows = useMemo(() => rawIngredientRows.map((ingredient) => {
    if (getRecipeIngredientCanonicalId(ingredient)) return ingredient
    const key = catalogNameKey(getRecipeIngredientName(ingredient))
    const canonicalIngredientId = confirmedIngredientIds[key] || (!hostListingMode ? catalogRecoveredIds[key] : '')
    return canonicalIngredientId ? { ...ingredient, canonicalIngredientId } : ingredient
  }), [rawIngredientRows, confirmedIngredientIds, catalogRecoveredIds, hostListingMode])

  const [ingredientAvailability, setIngredientAvailability] = useState({ key: '', rows: {}, error: '' })
  const [ingredientAvailabilityRetry, setIngredientAvailabilityRetry] = useState(0)
  const ingredientAvailabilityIds = useMemo(() => [...new Set(ingredientRows.map(getRecipeIngredientCanonicalId).filter(Boolean))].sort().join(','), [ingredientRows])
  const ingredientAvailabilityKey = `${slug}:${String(user?.id || user?._id || user?.uid || '')}:${ingredientAvailabilityIds}:${ingredientAvailabilityRetry}`
  const availableIngredientPacks = ingredientAvailability.key === ingredientAvailabilityKey ? ingredientAvailability.rows : {}
  const ingredientAvailabilityError = ingredientAvailability.key === ingredientAvailabilityKey ? ingredientAvailability.error : ''
  useEffect(() => {
    if (!canUseCustomerFeatures || !ingredientAvailabilityIds) return undefined
    let active = true
    const ids = ingredientAvailabilityIds.split(',')
    const load = async () => {
      const rows = {}
      // Bounded requests; no per-ingredient request storm.
      for (let i = 0; i < ids.length; i += 15) {
        const result = await loadIngredientPackAvailability(ids.slice(i, i+15))
        Object.assign(rows, result)
        if (!active) return
        setIngredientAvailability({ key: ingredientAvailabilityKey, rows: { ...rows }, error: '' })
      }
    }
    load().catch(() => { if (active) setIngredientAvailability({ key: ingredientAvailabilityKey, rows: {}, error: 'Could not check product availability.' }) })
    return () => { active = false }
  }, [canUseCustomerFeatures, ingredientAvailabilityIds, ingredientAvailabilityKey])

  // Recover photos for existing cart rows saved before the trolley stored images.
  // Use only the exact approved offer + pack, never another seller's photo.
  useEffect(() => {
    if (!canUseCustomerFeatures || ingredientAvailability.key !== ingredientAvailabilityKey) return
    const offers = Object.values(ingredientAvailability.rows).flat()
    if (!offers.length) return
    try {
      const key = 'epantry-floating-marketplace-cart'
      const cart = JSON.parse(window.sessionStorage.getItem(key) || 'null')
      if (!cart?.cartId || !Array.isArray(cart.items)) return
      let changed = false
      const items = cart.items.map(item => {
        if (item.imageUrl || !item.offerId || !item.packId) return item
        const match = offers.find(offer => String(offer.offerId) === String(item.offerId) &&
          String(offer.packId) === String(item.packId) && offer.imageUrl)
        if (!match) return item
        changed = true
        return { ...item, imageUrl: match.imageUrl }
      })
      if (changed) {
        window.sessionStorage.setItem(key, JSON.stringify({ ...cart, items }))
        window.dispatchEvent(new CustomEvent('epantry-cart-updated', { detail: { show: false } }))
      }
    } catch {
      // Photo enrichment is display-only; never block a purchase.
    }
  }, [canUseCustomerFeatures, ingredientAvailability, ingredientAvailabilityKey])

  // For names that have no unambiguous automatic match, the customer can
  // choose the correct EXISTING catalog ingredient once, directly from I have.
  useEffect(() => {
    if (!matchingIngredient || !canUseCustomerFeatures) return undefined
    const term = matchSearch.trim()
    if (term.length < 2) {
      setMatchOptions([])
      setMatchLoading(false)
      return undefined
    }
    let active = true
    setMatchLoading(true)
    setMatchError('')
    const timer = setTimeout(async () => {
      try {
        const response = await apiClient.get('/community/ingredients', {
          params: { search: term, limit: 20 },
        })
        if (active) setMatchOptions(response?.data?.data?.ingredients || [])
      } catch {
        if (active) {
          setMatchOptions([])
          setMatchError('Ingredient catalog is unavailable. Try again.')
        }
      } finally {
        if (active) setMatchLoading(false)
      }
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  }, [matchingIngredient, matchSearch, canUseCustomerFeatures])

  function openIngredientMatcher(ingredient) {
    const name = getRecipeIngredientName(ingredient)
    setMatchingIngredient(ingredient)
    setMatchSearch(ingredientMatchSearchTerm(name))
    setMatchOptions([])
    setMatchError('')
  }

  function confirmIngredientMatch(item) {
    if (!matchingIngredient || !/^[a-f0-9]{24}$/i.test(String(item?.id || ''))) return
    const key = catalogNameKey(getRecipeIngredientName(matchingIngredient))
    if (!key) return
    const next = { ...confirmedIngredientIds, [key]: String(item.id) }
    setConfirmedIngredientIds(next)
    try { window.localStorage.setItem(ingredientMatchStorageKey, JSON.stringify(next)) } catch {}
    const selected = { ...matchingIngredient, canonicalIngredientId: String(item.id) }
    setMatchingIngredient(null)
    setMatchOptions([])
    handleIHaveIngredient(selected)
  }

  const loadPantryReconciliation =
    useCallback(
      async () => {
        if (
          !canUseCustomerFeatures ||
          !slug
        ) {
          setPantryReconciliation(
            null,
          )
          return
        }

        setPantryLoading(
          true,
        )
        setPantryError(
          '',
        )

        try {
          const result = hostListingMode
            ? await reconcileHostRecipeIngredientsWithPantry(ingredientRows)
            : await getRecipePantry(
                slug,
                { targetServings: servings },
              )

          // The recipe reconciliation API cannot know about recovered IDs
          // that are missing from a legacy RecipeIngredient record. Merge
          // their REAL saved Pantry states without changing the recipe data.
          const recovered = ingredientRows.filter((ingredient) => {
            const key = catalogNameKey(getRecipeIngredientName(ingredient))
            return Boolean(catalogRecoveredIds[key] || confirmedIngredientIds[key])
          })
          const supplemented = !hostListingMode && recovered.length
            ? await reconcileHostRecipeIngredientsWithPantry(recovered)
            : null
          setPantryGroupScope(pantryAvailabilityScope)
          setPantryReconciliation(supplemented
            ? {
                ...result,
                requirements: [
                  ...getPantryRequirementLines(result),
                  ...(supplemented.ingredients || []),
                ],
              }
            : result)

        } catch (
          pantryLoadError
        ) {
          setPantryError(
            getPantryErrorMessage(
              pantryLoadError,
              'Unable to compare this Recipe with your Pantry.',
            ),
          )
        } finally {
          setPantryLoading(
            false,
          )
        }
      },
      [
        canUseCustomerFeatures,
        servings,
        slug,
        hostListingMode,
        ingredientRows,
        catalogRecoveredIds,
        confirmedIngredientIds,
        pantryAvailabilityScope,
      ],
    )

  useEffect(
    () => {
      loadPantryReconciliation()
    },
    [
      loadPantryReconciliation,
    ],
  )

  const pantryLines =
    useMemo(
      () =>
        getPantryRequirementLines(
          pantryReconciliation,
        ),
      [
        pantryReconciliation,
      ],
    )

  const pantryByIngredientId =
    useMemo(
      () => {
        const map =
          new Map()

        pantryLines.forEach(
          (line) => {
            const ingredientId =
              getPantryLineIngredientId(
                line,
              )

            if (ingredientId) {
              map.set(
                ingredientId,
                line,
              )
            }
          },
        )

        return map
      },
      [
        pantryLines,
      ],
    )


  function isIngredientHave(ingredient) {
    if (!canUseCustomerFeatures) return false
    const id = getRecipeIngredientCanonicalId(ingredient)
    if (!id) return false
    return (markedHave.scope === haveScope && markedHave.ids.has(id)) ||
      (pantryGroupScope === pantryAvailabilityScope &&
        getPantryLineStatus(pantryByIngredientId.get(id)) === 'available')
  }

  const haveIngredientRows = ingredientRows.filter(isIngredientHave)
  const remainingIngredientRows = ingredientRows.filter(ingredient => !isIngredientHave(ingredient))
  const orderedIngredientRows = [...haveIngredientRows, ...remainingIngredientRows]

  const dish =
    data?.dish ||
    {}

  // Approved ready-made listings may intentionally withhold their recipe.
  // Never infer missing published ingredients/steps from private Host data.
  const hostRecipeNotShared = Boolean(
    hostListingMode && data?.hostSubmission && data.hostSubmission.shareRecipe !== true,
  )

  useEffect(() => {
    if (hostListingMode) {
      if (!isBootstrapping && data?.hostSubmission?.id) {
        recordApprovedFoodView(data.hostSubmission, isAuthenticated ? (user?.id || user?._id || user?.uid) : '')
      }
      return
    }
    if (isBootstrapping || !dish?.slug || !dish?.name || !data?.recipe?.id) return
    recordRecipeView({
      slug: dish.slug,
      name: dish.name,
      image: dish.heroImageUrl || '',
      cuisine: dish.cuisine || '',
    }, isAuthenticated ? (user?.id || user?._id || user?.uid) : '')
  }, [dish?.slug, dish?.name, dish?.heroImageUrl, dish?.cuisine, data?.recipe?.id, data?.hostSubmission, hostListingMode, isBootstrapping, isAuthenticated, user?.id, user?._id, user?.uid])

  const recipe =
    data?.recipe ||
    {}
  const recipeTimeLabels = getPublishedRecipeTimeLabels(recipe)
  const seoRecipeMatches = String(dish.slug || '').toLowerCase() === String(slug || '').toLowerCase() || (hostListingMode && `host--${data?.hostSubmission?.id}` === slug)
  // The M1 sitemap uses the stored public slug; ID fallback remains a valid alias.
  const seoRecipePath = seoPath('/recipes', dish.slug)
  useDetailSeo({
    title: dish.name ? (/\brecipe$/i.test(dish.name) ? dish.name : `${dish.name} Recipe`) : '',
    description: seoDescription(recipe.description || dish.description, `Discover ${dish.name || 'this recipe'}, ingredients and cooking instructions on EPANTRY.`),
    canonical: seoRecipePath,
    structuredData: buildRecipeSchema({ data, canonical: seoRecipePath, hostListingMode,
      facts: getRecipeSheetFacts(
        detailsFoodIntelligenceRecord?.recipeVersionId === recipe.id ? detailsFoodIntelligence : null,
        data?.hostSubmission, hostListingMode,
      ),
    }),
    status: loading || (data && !seoRecipeMatches && !error) ? 'pending' : error || !dish.name || !seoRecipePath || hostRecipeNotShared || (!hostListingMode && recipe.seoIndexable !== true) ? 'unavailable' : 'ready',
  })


  const restaurant =
    data?.restaurant ||
    null

  const restaurantOrder =
    scaledData?.restaurantOrder ||
    data?.restaurantOrder ||
    null

  const isRestaurantRecipe =
    recipe?.source?.type ===
      'chef' &&
    Boolean(
      restaurant,
    )

  const restaurantOrderPriceCurrent =
    Number(
      restaurantOrder?.servings,
    ) ===
      Number(
        servings,
      )

  // Use the same current-recipe evidence / public Host declaration as the hero food facts.
  const heroDietaryBadge = getRecipeSheetFacts(
    recipe.id && detailsFoodIntelligenceRecord?.recipeVersionId === recipe.id ? detailsFoodIntelligence : null,
    hostListingMode ? data?.hostSubmission : null,
    hostListingMode,
  ).dietaryBadge
  const readyListing = data?.hostSubmission || null
  const isReadyMade = Boolean(readyListing?.sellReadyMade)
  const readyPackId = String(readyListing?.canonicalPackId || '').trim()
  const declaredReadyPrice = readyListing?.offer?.declaredPrice ?? null
  const ingredientBaseServings = Math.max(1, Number(recipe.baseServings) || 1)
  // Cost of the approved recipe quantities, NOT an offer to sell ingredients.
  // Missing source prices remain unknown; never treat them as zero.
  const pricedIngredients = Array.isArray(readyListing?.ingredients) && readyListing?.shareRecipe === true
    ? readyListing.ingredients : []
  const readyIngredientPriceRows = pricedIngredients.map((line, index) => {
    const original = line?.estimatedIngredientCost
    const valid = original !== null && original !== undefined && original !== '' &&
      Number.isFinite(Number(original)) && Number(original) >= 0
    const estimatedCost = valid ? Math.round(Number(original) * servings / ingredientBaseServings * 100) / 100 : null
    return { index, name: String(line?.name || 'Ingredient'), estimatedCost }
  })

  // Use the same address source and strictly verified active offers as Grocery.
  useEffect(() => {
    if (!isReadyMade || !canUseCustomerFeatures) return undefined
    let mounted = true
    getDefaultDeliveryAddress()
      .then(result => {
        const pin = String(result?.address?.postalCode || '').replace(/\s+/g, '')
        if (mounted && /^[1-9][0-9]{5}$/.test(pin)) {
          // Prefill only. A delivery check must run when the customer clicks the button.
          setReadyPinDraft(current => current || pin)
        }
      })
      .catch(() => {})
    return () => { mounted = false }
  }, [isReadyMade, canUseCustomerFeatures])

  // Run an explicit request for EVERY Check delivery click, even when the
  // entered PIN equals the saved address or was checked previously. Updating
  // readyPin alone did nothing when the value stayed unchanged.
  async function checkReadyDelivery(event) {
    event.preventDefault()
    const pin = readyPinDraft.replace(/\D/g, '').trim()
    if (!/^[1-9][0-9]{5}$/.test(pin)) {
      setReadyQuoteError('Enter a valid six-digit delivery PIN.')
      setReadyQuote(null)
      return
    }
    if (!readyListing?.id) {
      setReadyQuoteError('Delivery details are unavailable for this listing right now.')
      setReadyQuote(null)
      return
    }

    const requestId = ++readyQuoteRequestIdRef.current
    setReadyQuote(null)
    setReadyQuoteError('')
    setReadyOrderError('')
    setReadyOffers([])
    setReadyQuoteBusy(true)
    setReadyPin('') // Unselect old PIN and its seller offers while checking.
    try {
      const response = await apiClient.get(
        `/public/host-listings/${encodeURIComponent(readyListing.id)}/pincode-quote`,
        { params: { pincode: pin } },
      )
      if (readyQuoteRequestIdRef.current !== requestId) return
      const result = response?.data?.data ?? response?.data
      if (!result || typeof result.declaredCoverage !== 'boolean' || result.pincode !== pin) {
        throw new Error('Delivery information could not be confirmed. Please try again.')
      }
      setReadyQuote(result)
      setReadyOffers(Array.isArray(result.offers) ? result.offers : [])
      setReadyPin(pin)
    } catch (err) {
      if (readyQuoteRequestIdRef.current !== requestId) return
      const message = err?.response?.data?.message || err?.message || ''
      setReadyQuoteError(
        /this approved (?:grocery|sellable) listing is unavailable/i.test(message)
          ? 'Delivery information for this dish is temporarily unavailable. Please try again.'
          : message || 'Unable to check delivery right now. Please try again.',
      )
    } finally {
      if (readyQuoteRequestIdRef.current === requestId) setReadyQuoteBusy(false)
    }
  }

  // The PIN quote returns only this approved Host's eligible Marketplace offers.
  // Never offer a different seller's pack for a Host-submitted ready-made dish.
  const readyCheckoutOffer = readyOffers[0] || null
  const readyCheckoutPackId = String(readyQuote?.packId || readyPackId || '').trim()

  async function orderVerifiedReadyFood(offer) {
    if (readyOrderBusy) return
    if (!canUseCustomerFeatures) { openCustomerAccessRequired(); return }
    if (!readyQuote?.declaredCoverage || readyQuote?.purchasable !== true || !readyCheckoutPackId || !offer?.id) {
      setReadyOrderError('This dish is not ready for online ordering. The Host must activate a verified offer with stock and delivery for this dish.')
      return
    }
    if (!/^[1-9][0-9]{5}$/.test(readyPin)) return
    const min = Math.max(1, Number(offer.minimumOrderQuantity) || 1)
    const max = offer.maximumOrderQuantity == null ? 10000 : Math.max(min, Number(offer.maximumOrderQuantity) || min)
    if (readyQuantity < min || readyQuantity > max) {
      setReadyOrderError(`Choose ${min} to ${max} prepared pack${max === 1 ? '' : 's'}.`)
      return
    }
    setReadyOrderBusy(String(offer.id))
    setReadyOrderError('')
    try {
      const result = await createDirectMarketplaceCart({
        packId: readyCheckoutPackId, offerId: offer.id, quantity: readyQuantity,
        pincode: readyPin, fulfillmentType: 'delivery',
        idempotencyKey: createCommerceIdempotencyKey('ready-made-food'),
      })
      const cartId = result?.cart?.id
      if (!cartId) throw new Error('The verified cart was not returned.')
      navigate(`/cart/${cartId}`)
    } catch (err) {
      setReadyOrderError(getCommerceErrorMessage(err, 'Unable to add this prepared food to cart.'))
    } finally {
      setReadyOrderBusy('')
    }
  }

  useEffect(() => {
    // Invalidate an in-flight check before switching between recipe pages.
    readyQuoteRequestIdRef.current += 1
    setReadyPinDraft('')
    setReadyQuote(null)
    setReadyQuoteError('')
    setReadyQuoteBusy(false)
    setReadyPin('')
    setReadyQuantity(1)
    setReadyOffers([])
    setReadyOrderError('')
  }, [slug])

  useEffect(() => {
    if (!data?.recipe?.id || typeof MutationObserver === 'undefined') return undefined
    const ids = [
      'recipe-nutrition-intelligence-slot',
      'recipe-allergen-intelligence-slot',
      'recipe-dietary-intelligence-slot',
    ]
    const targets = ids.map((id) => document.getElementById(id)).filter(Boolean)
    const exposeBridgePanels = () => {
      targets.forEach((target) => {
        const panel = target.querySelector(':scope > details')
        if (panel && panel.dataset.epantryInitiallyOpened !== 'true') {
          panel.open = true
          panel.dataset.epantryInitiallyOpened = 'true'
        }
      })
    }
    exposeBridgePanels()
    const observer = new MutationObserver(exposeBridgePanels)
    targets.forEach((target) => observer.observe(target, { childList: true }))
    return () => observer.disconnect()
  }, [data?.recipe?.id])


  useEffect(() => {
    ingredientDecisionLockRef.current.clear()
    finishIngredientPack(null)
    restaurantOrderResumeRef.current = false
    setResolvedIngredientIds(new Set())
    setPantrySetupItem(null)
    setSetupError('')
    setRestaurantOrderError('')
  }, [slug])

  useEffect(
    () => {
      // A prior ingredient basket must never be carried into a different
      // serving size. Server reconciliation is the source for new amounts.
      if (!data?.recipe?.id) return
      const savedCart = readPendingRecipeCart()
      if (savedCart?.slug === slug && Array.isArray(savedCart.items) &&
        Number(savedCart.servings) === Number(servings)) {
        setShoppingTray(savedCart.items)
      } else {
        setShoppingTray([])
        if (savedCart?.slug === slug && Array.isArray(savedCart.items) &&
          savedCart.items.length > 0) {
          savePendingRecipeCart({ slug, servings, items: [] })
          notifyFloatingCartUpdated()
        }
      }
    },
    [slug, servings, data?.recipe?.id],
  )


  function setIngredientResolved(canonicalIngredientId, resolved = true) {
    setResolvedIngredientIds((current) => {
      const next = new Set(current)
      if (resolved) next.add(canonicalIngredientId)
      else next.delete(canonicalIngredientId)
      return next
    })
  }

  function preparePantrySetupDrawer({ item, ingredient, name }) {
    if (!item?.id) return

    const suggestedUnit = String(ingredient?.displayUnit || '').trim().toLowerCase()
    const allowedUnits = new Set(['g', 'kg', 'ml', 'l', 'pcs'])

    setPantrySetupItem({
      id: item.id,
      name: name || item.displayName || 'Pantry item',
    })
    setSetupQuantity(
      item?.quantity?.mode === 'exact'
        ? String(item.quantity.value ?? '')
        : '',
    )
    setSetupUnit(
      item?.quantity?.unit ||
        (allowedUnits.has(suggestedUnit) ? suggestedUnit : 'g'),
    )
    setSetupStorage(item?.storageZone || 'pantry')
    setSetupUseSoon(toDateInputValue(item?.useSoonAt))
    setSetupError('')
  }

  async function handleIHaveIngredient(ingredient) {
    if (customerContextBlocked) {
      openCustomerAccessRequired()
      return
    }

    if (pantryActionKey || !canUseCustomerFeatures) return

    const canonicalIngredientId = getRecipeIngredientCanonicalId(ingredient)

    if (!canonicalIngredientId) {
      openIngredientMatcher(ingredient)
      return
    }
    if (ingredientDecisionLockRef.current.has(canonicalIngredientId)) return

    const identity = ingredient?.ingredient || {}

    ingredientDecisionLockRef.current.add(canonicalIngredientId)
    setIngredientResolved(canonicalIngredientId, true)
    setPantryActionKey(`have-${canonicalIngredientId}`)
    setPantryError('')
    setPantrySuccess('')

    try {
      const result = await confirmIHaveThis({ canonicalIngredientId })
      // Move only after the existing Pantry confirmation succeeds.
      setMarkedHave(current => ({
        scope: haveScope,
        ids: new Set([...(current.scope === haveScope ? current.ids : []), canonicalIngredientId]),
      }))

      setPantrySuccess(
        `${identity.name || 'Ingredient'} confirmed in your Living Pantry. Add a few details now for better planning.`,
      )

      setShoppingTray((current) => {
        const next = current.filter(
          (item) => item.canonicalIngredientId !== canonicalIngredientId,
        )
        savePendingRecipeCart({ slug, servings, items: next, ...(hostListingMode ? { purchaseMode: 'full_recipe' } : {}) })
        notifyFloatingCartUpdated()
        return next
      })

      preparePantrySetupDrawer({
        item: result?.item || null,
        ingredient,
        name: identity.name || 'Ingredient',
      })

      await loadPantryReconciliation()
    } catch (confirmationError) {
      ingredientDecisionLockRef.current.delete(canonicalIngredientId)
      setIngredientResolved(canonicalIngredientId, false)
      setPantryError(
        getPantryErrorMessage(
          confirmationError,
          'Unable to confirm this Pantry item.',
        ),
      )
    } finally {
      ingredientDecisionLockRef.current.delete(canonicalIngredientId)
      setPantryActionKey('')
    }
  }

  async function savePantrySetupDetails() {
    if (!pantrySetupItem?.id || setupSaving) return

    const numericQuantity = Number(setupQuantity)
    if (!Number.isFinite(numericQuantity) || numericQuantity < 0) {
      setSetupError('Enter a valid quantity before saving.')
      return
    }
    if (!setupUnit) {
      setSetupError('Choose a quantity unit before saving.')
      return
    }

    setSetupSaving(true)
    setSetupError('')

    try {
      await correctPantryQuantity(pantrySetupItem.id, {
        value: numericQuantity,
        unit: setupUnit,
      })

      if (setupStorage) {
        await updatePantryStorage(pantrySetupItem.id, setupStorage)
      }
      if (setupUseSoon) {
        await updatePantryUseSoon(pantrySetupItem.id, setupUseSoon)
      }

      setPantrySuccess(`${pantrySetupItem.name} details saved in your Pantry.`)
      setPantrySetupItem(null)
      await loadPantryReconciliation()
    } catch (saveError) {
      setSetupError(
        getPantryErrorMessage(saveError, 'Unable to save these Pantry details.'),
      )
    } finally {
      setSetupSaving(false)
    }
  }

  async function deferPantrySetupDetails() {
    const itemId = pantrySetupItem?.id
    setPantrySetupItem(null)
    setSetupError('')
    if (!itemId) return

    try {
      await requestPantrySetupReminder(itemId)
    } catch {
      // Best-effort reminder; the Pantry item itself is already saved.
    }
  }

  async function handleCookedRecipe() {
    if (customerContextBlocked) {
      openCustomerAccessRequired()
      return
    }

    if (
      pantryActionKey ||
      !canUseCustomerFeatures
    ) {
      return
    }

    setPantryActionKey(
      'cooked',
    )
    setPantryError('')
    setPantrySuccess('')

    try {
      await recordRecipeCooked(
        slug,
        {
          targetServings:
            servings,
          idempotencyKey:
            createPantryIdempotencyKey(),
        },
      )

      setPantrySuccess(
        'Cooked Recipe recorded. Pantry consumption observations have been updated.',
      )

      await loadPantryReconciliation()
    } catch (
      cookedError
    ) {
      setPantryError(
        getPantryErrorMessage(
          cookedError,
          'Unable to record this cooked Recipe.',
        ),
      )
    } finally {
      setPantryActionKey('')
    }
  }

  async function addIngredientToRecipeCart(ingredient, sourceElement) {
    if (customerContextBlocked) {
      openCustomerAccessRequired()
      return false
    }
    if (!isAuthenticated || customerEnabled !== true) {
      setCartError('Sign in with Customer access to shop missing Recipe ingredients.')
      return false
    }

    const identity = ingredient?.ingredient || {}
    const name = identity.name || 'Ingredient'
    const canonicalIngredientId = getRecipeIngredientCanonicalId(ingredient)

    if (!canonicalIngredientId || !availableIngredientPacks[canonicalIngredientId]?.length) return false

    const extraPurchase = !hostListingMode && isIngredientHave(ingredient)
    const reconciliationLine = pantryByIngredientId.get(canonicalIngredientId)
    const state = getPantryLineStatus(reconciliationLine)
    const required = Number(reconciliationLine?.requiredQuantity)
    const confirmed = reconciliationLine?.confirmedAvailableQuantity
    const available = confirmed == null ? NaN : Number(confirmed)
    let quantity = Math.round((required - available) * 1000000) / 1000000
    let unit = reconciliationLine?.requiredUnit
    const sameCanonicalIdCount = ingredientRows.filter(
      item => getRecipeIngredientCanonicalId(item) === canonicalIngredientId,
    ).length
    if (hostListingMode) {
      // I want is an explicit request for the recipe amount, not an estimate
      // of Pantry shortage. Recompute from the published base and servings.
      const baseRow = (data?.ingredients || []).find(row => String(row.id) === String(ingredient.id))
      const base = Number(data?.recipe?.baseServings)
      const raw = baseRow?.quantity == null || baseRow.quantity === '' ? NaN : Number(baseRow.quantity)
      quantity = Math.round(raw * (baseRow?.scalingRule === 'fixed' ? 1 : Number(servings) / base) * 1000) / 1000
      unit = baseRow?.unit
      if (sameCanonicalIdCount !== 1 || !Number.isFinite(base) || base <= 0 ||
          !Number.isFinite(quantity) || quantity <= 0 || !String(unit || '').trim()) {
        setCartError('This ingredient needs a unique, confirmed recipe quantity before it can be bought.')
        return false
      }
    } else if (extraPurchase) {
      // The displayed recipe quantity is only a starting suggestion for extra packs.
      // The direct marketplace API remains authoritative for stock, delivery and price.
      quantity = Number(ingredient.displayQuantity)
      unit = ingredient.displayUnit
      if (!Number.isFinite(quantity) || quantity <= 0 || !String(unit || '').trim()) {
        setCartError('The recipe quantity is unavailable for this ingredient.')
        return false
      }
    } else if (sameCanonicalIdCount !== 1 || !['missing', 'partial'].includes(state) ||
        !Number.isFinite(required) || !Number.isFinite(available) ||
        !Number.isFinite(quantity) || quantity <= 0 || !String(unit || '').trim()) {
      setCartError('Your Pantry quantity is not confirmed. Use Check missing & shop to review this ingredient.')
      return false
    }
    setCartError('')

    if (ingredientPackResolve.current) return false
    const packSelection = await new Promise(resolve => {
      ingredientPackResolve.current = resolve
      setIngredientPackRequest({ slug, servings, canonicalIngredientId, name, quantity, unit, packs: availableIngredientPacks[canonicalIngredientId],
        savedSelection: shoppingTray.find(item => item.canonicalIngredientId === canonicalIngredientId)?.packSelection,
        extraPurchase,
        purchaseMode: hostListingMode ? 'full_recipe' : 'missing_only' })
    })
    if (!packSelection) return false
    if (packSelection.directPurchase) { notifyFloatingCartFly({ name, sourceElement }); return false }
    setShoppingTray((current) => {
      const existingIndex = current.findIndex(
        (item) => item.canonicalIngredientId === canonicalIngredientId,
      )
      const nextItem = {
        canonicalIngredientId,
        name,
        quantity: packSelection.requirementQuantity,
        unit: packSelection.requirementUnit,
        imageUrl: packSelection.imageUrl || ingredient.imageUrl || identity.imageUrl || '',
        packSelection,
      }
      const next = existingIndex >= 0
        ? current.map((item, index) => (index === existingIndex ? nextItem : item))
        : [...current, nextItem]

      savePendingRecipeCart({ slug, servings, items: next, ...(hostListingMode ? { purchaseMode: 'full_recipe' } : {}) })
      notifyFloatingCartUpdated()
      return next
    })

    notifyFloatingCartFly({ name, sourceElement })
    return true
  }

  async function handleMissingIngredient(ingredient, sourceElement) {
    const canonicalIngredientId = getRecipeIngredientCanonicalId(ingredient)
    if (ingredientPackResolve.current) return
    if (!canonicalIngredientId) {
      await addIngredientToRecipeCart(ingredient, sourceElement)
      return
    }
    if (ingredientDecisionLockRef.current.has(canonicalIngredientId)) return
    ingredientDecisionLockRef.current.add(canonicalIngredientId)
    try {
      const added =
        await addIngredientToRecipeCart(
          ingredient,
          sourceElement,
        )

      if (added) {
        setIngredientResolved(canonicalIngredientId, true)
      }
    } finally {
      ingredientDecisionLockRef.current.delete(canonicalIngredientId)
    }
  }


  async function handleDirectRestaurantOrder({
    resumeAfterAddress =
      false,
  } = {}) {
    if (
      restaurantOrderSubmitting
    ) {
      return
    }

    if (
      !canUseCustomerFeatures
    ) {
      openCustomerAccessRequired()
      return
    }

    if (
      !isRestaurantRecipe ||
      restaurantOrder?.available !==
        true ||
      !restaurantOrderPriceCurrent
    ) {
      setRestaurantOrderError(
        'This prepared dish is not currently available to order at the selected servings.',
      )
      return
    }

    setRestaurantOrderSubmitting(
      true,
    )
    setRestaurantOrderError(
      '',
    )

    try {
      const addressResult =
        await getDefaultDeliveryAddress()

      const address =
        addressResult?.address ||
        null

      const pincode =
        String(
          address?.postalCode ||
            '',
        )
          .trim()
          .replace(
            /\s+/g,
            '',
          )

      if (
        !/^\d{6}$/.test(
          pincode,
        )
      ) {
        if (
          resumeAfterAddress
        ) {
          throw new Error(
            'Choose a delivery address with a valid 6-digit pincode before ordering this Restaurant dish.',
          )
        }

        const returnTo =
          `${location.pathname}${location.search}${location.hash}`

        navigate(
          `/delivery-addresses?returnTo=${encodeURIComponent(
            returnTo,
          )}`,
          {
            state: {
              restaurantRecipeOrderResume:
                true,
              restaurantRecipeOrderServings:
                servings,
            },
          },
        )
        return
      }

      const result =
        await createRestaurantRecipeMarketplaceCart({
          slug,
          servings,
          pincode,
          fulfillmentType:
            'delivery',
          idempotencyKey:
            createCommerceIdempotencyKey(
              'restaurant-recipe-order',
            ),
        })

      const cartId =
        result?.cart?.id

      if (!cartId) {
        throw new Error(
          'Restaurant order Cart identity was not returned.',
        )
      }

      navigate(
        `/cart/${cartId}`,
        {
          state: {
            restaurantRecipeOrder:
              true,
          },
        },
      )
    } catch (orderError) {
      setRestaurantOrderError(
        getCommerceErrorMessage(
          orderError,
          'Unable to start this Restaurant order.',
        ),
      )
    } finally {
      setRestaurantOrderSubmitting(
        false,
      )
    }
  }

  useEffect(
    () => {
      if (
        location.state
          ?.restaurantRecipeOrderResume !==
          true ||
        location.state
          ?.deliveryAddressSaved !==
          true ||
        restaurantOrderResumeRef.current
      ) {
        return
      }

      const requestedServings =
        Number(
          location.state
            ?.restaurantRecipeOrderServings ||
            servings,
        )

      if (
        Number.isInteger(
          requestedServings,
        ) &&
        requestedServings >
          0 &&
        requestedServings !==
          servings
      ) {
        setServings(
          requestedServings,
        )
        return
      }

      if (
        loading ||
        scaling ||
        !isRestaurantRecipe ||
        !restaurantOrderPriceCurrent
      ) {
        return
      }

      restaurantOrderResumeRef.current =
        true

      navigate(
        `${location.pathname}${location.search}${location.hash}`,
        {
          replace:
            true,
          state:
            null,
        },
      )

      handleDirectRestaurantOrder({
        resumeAfterAddress:
          true,
      })
    },
    [
      isRestaurantRecipe,
      loading,
      location.hash,
      location.pathname,
      location.search,
      location.state,
      navigate,
      restaurantOrderPriceCurrent,
      scaling,
      servings,
    ],
  )


  if (loading) {
    return (
      <main className="page-shell min-h-screen py-10">

        <div className="h-[620px] animate-pulse rounded-[30px] border border-[#DCE0CF] bg-white" />

      </main>
    )
  }

  if (
    error &&
    !data
  ) {
    return (
      <main className="page-shell min-h-screen py-10">

        <div className="rounded-[28px] border border-red-200 bg-red-50 p-8">

          <h1 className="text-xl font-semibold text-red-950">
            Recipe unavailable
          </h1>

          <p className="mt-2 text-sm text-red-800">
            {
              error
            }
          </p>

          <Link
            to="/recipes"
            className="mt-5 inline-flex font-semibold text-red-900 underline"
          >
            Back to recipes
          </Link>

        </div>

      </main>
    )
  }

  return (
    <main className="epantry-recipe-detail min-h-screen bg-[#F7F6F2]">
      {ingredientPackRequest && <IngredientPackDialog request={ingredientPackRequest} onFinish={finishIngredientPack}/>}
      <style>{`
        .epantry-recipe-detail .ep-trolley-stage{position:relative;width:min(100%,430px);max-height:100%;flex-shrink:1;min-height:0;}
        .epantry-recipe-detail .ep-trolley-stage > img{display:block;width:100%;height:auto;max-height:none;object-fit:contain;}
        .epantry-recipe-detail .ep-trolley-contents{position:absolute;left:4%;top:56%;width:40%;height:27%;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-content:start;gap:3px;overflow:auto;overscroll-behavior:contain;padding:3px;}
        .epantry-recipe-detail .ep-trolley-item{position:relative;min-width:0;min-height:28px;display:grid;place-items:center;overflow:hidden;border:1px solid #D7DDCF;border-radius:5px;background:#F7F6F2;color:#202421!important;font-size:11px;line-height:1.15;font-weight:650;text-align:center;overflow-wrap:anywhere;padding:3px;}
        .epantry-recipe-detail .ep-trolley-item img{width:100%!important;height:38px!important;object-fit:contain!important;}
        .epantry-recipe-detail .ep-trolley-item small{background:#173F35;color:#F7F6F2!important;border-radius:3px;padding:1px 4px;font-size:10px;}
        .epantry-recipe-detail .ep-trolley-count{font-size:14px;font-weight:700;color:#173F35!important;text-align:center;margin-top:6px;}
      `}</style>
      <style>{`
        /* EPANTRY Recipe Editorial: same five-color Japandi tokens as the public pages. */
        .epantry-recipe-detail {
          --rd-paper: #F7F6F2;
          --rd-forest: #173F35;
          --rd-ink: #202421;
          --rd-sage: #DCE0CF;
          --rd-clay: #C86C42;
          background: var(--rd-paper);
          color: var(--rd-ink);
          font-family: "Plus Jakarta Sans", Inter, ui-sans-serif, system-ui, sans-serif;
        }
        .epantry-recipe-detail h1,
        .epantry-recipe-detail h2,
        .epantry-recipe-detail h3 {
          font-family: inherit;
          letter-spacing: -.035em;
          overflow-wrap: anywhere;
        }
        /* One editorial spread: story left, photograph right, rather than two cards. */
        .epantry-recipe-detail .epantry-recipe-hero {
          position: relative;
          isolation: isolate;
          background: var(--rd-paper) !important;
          border: 1px solid rgba(23,63,53,.19) !important;
          box-shadow: 0 17px 44px rgba(32,36,33,.055);
        }
        .epantry-recipe-detail .epantry-recipe-desktop-info,
        .epantry-recipe-detail .epantry-recipe-mobile-info {
          background: var(--rd-paper) !important;
          color: var(--rd-ink) !important;
        }
        .epantry-recipe-detail .recipe-edition-eyebrow {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 12px;
          color: var(--rd-forest);
          font-size: 13px;
          line-height: 1.5;
          font-weight: 700;
          letter-spacing: .12em;
          text-transform: uppercase;
        }
        .epantry-recipe-detail .recipe-edition-eyebrow::before {
          content: '';
          display: block;
          width: 28px;
          height: 3px;
          background: var(--rd-clay);
          flex: none;
        }
        .epantry-recipe-detail .epantry-recipe-desktop-info h1,
        .epantry-recipe-detail .epantry-recipe-mobile-info h1 {
          color: var(--rd-ink) !important;
          font-weight: 600 !important;
          line-height: 1.1 !important;
          letter-spacing: -.05em !important;
          text-wrap: balance;
        }
        .epantry-recipe-detail .epantry-recipe-desktop-info > p:not(.recipe-edition-eyebrow),
        .epantry-recipe-detail .epantry-recipe-mobile-info > p:not(.recipe-edition-eyebrow) {
          color: var(--rd-ink) !important;
          line-height: 1.65 !important;
        }
        .epantry-recipe-detail .epantry-recipe-photo {
          background: var(--rd-sage) !important;
          isolation: isolate;
        }
        .epantry-recipe-detail .epantry-recipe-photo > img {
          display: block;
          width: 100%;
          height: 100%;
          object-fit: cover;
          object-position: center;
        }
        .epantry-recipe-detail .epantry-recipe-metric {
          min-width: 0;
          background: none !important;
          border: 0 !important;
          border-top: 1px solid rgba(23,63,53,.22) !important;
          border-radius: 0 !important;
          box-shadow: none !important;
          padding: 12px 0 !important;
        }
        .epantry-recipe-detail .epantry-recipe-metric p:first-child {
          color: var(--rd-forest) !important;
          font-size: 13px !important;
          font-weight: 600;
          line-height: 1.45;
          white-space: normal;
          letter-spacing: .065em;
        }
        .epantry-recipe-detail .epantry-recipe-metric p:last-child {
          color: var(--rd-ink) !important;
          font-size: 15px !important;
          font-weight: 700;
          line-height: 1.5;
          white-space: normal;
          overflow-wrap: anywhere;
        }
        .epantry-recipe-detail .epantry-recipe-workspace {
          display: flex;
          flex-direction: column;
          gap: 0 !important;
        }
        /* Prep chapter: spacious rows, no internal scroller, genuine pantry actions. */
        .epantry-recipe-detail .epantry-recipe-ingredients {
          width: 100%;
          background: var(--rd-sage) !important;
          border: 0 !important;
          border-radius: 16px !important;
          box-shadow: none !important;
          padding: clamp(18px, 3.1vw, 40px) !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients h2 {
          color: var(--rd-ink) !important;
          font-size: clamp(24px, 2.75vw, 36px) !important;
          font-weight: 600 !important;
          line-height: 1.2 !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients > div:first-child {
          padding-bottom: 22px !important;
          border-color: rgba(23,63,53,.22) !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list {
          background: var(--rd-paper) !important;
          overflow: visible !important;
          border: 1px solid rgba(23,63,53,.17) !important;
          border-radius: 12px !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div {
          min-width: 0;
          align-items: center;
          gap: 10px;
          padding: 13px 16px !important;
          border-color: rgba(23,63,53,.10) !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div:nth-child(even) {
          background: rgba(220,224,207,.25) !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list h3 {
          color: var(--rd-ink) !important;
          font-size: 15px !important;
          line-height: 1.45;
          font-weight: 600;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list button {
          min-height: 40px;
          font-size: 13px;
        }
        /* Cooking chapter follows the prep chapter in the natural document flow. */
        .epantry-recipe-detail .epantry-recipe-guide {
          width: 100%;
          margin-top: clamp(22px, 3vw, 36px);
          border: 1px solid rgba(23,63,53,.18) !important;
          border-radius: 16px !important;
          background: var(--rd-paper) !important;
          box-shadow: none !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide > div:first-child {
          color: var(--rd-paper) !important;
          background: var(--rd-forest) !important;
          padding: clamp(20px, 2.8vw, 34px) clamp(20px, 3.3vw, 42px) !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide > div:first-child h2 {
          color: var(--rd-paper) !important;
          font-size: clamp(24px, 2.7vw, 34px) !important;
          font-weight: 600;
          line-height: 1.2;
        }
        .epantry-recipe-detail .epantry-recipe-guide > div:first-child p {
          color: var(--rd-sage) !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] {
          overflow: visible !important;
          max-height: none !important;
          scroll-behavior: auto;
        }
        .epantry-recipe-detail .epantry-recipe-guide details {
          border-color: rgba(23,63,53,.17) !important;
          background: var(--rd-paper) !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide summary {
          min-height: 60px;
          padding: 18px clamp(18px, 2.5vw, 34px) !important;
          color: var(--rd-forest) !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide summary span:first-child {
          color: var(--rd-ink) !important;
          font-size: 18px !important;
          font-weight: 600;
          line-height: 1.4;
        }
        .epantry-recipe-detail .epantry-recipe-guide details[open] > summary {
          background: rgba(220,224,207,.55) !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide details > div {
          border-color: rgba(23,63,53,.15) !important;
          background: var(--rd-paper) !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide ol li p {
          color: var(--rd-ink) !important;
          font-size: 16px !important;
          line-height: 1.65 !important;
          font-weight: 500;
        }
        .epantry-recipe-detail .epantry-recipe-guide ol li > div:first-child {
          border-radius: 50%;
        }
        /* Preserve existing published Food Intelligence slots and portal contents. */
        .epantry-recipe-detail .epantry-recipe-intelligence-slot:has(> details) > .epantry-inline-evidence {
          display: none;
        }
        .epantry-recipe-detail .epantry-inline-evidence {
          padding: 20px clamp(18px, 2.5vw, 34px);
          color: var(--rd-ink);
          background: var(--rd-paper);
          border-bottom: 1px solid rgba(23,63,53,.17);
        }
        .epantry-recipe-detail .epantry-inline-evidence h3 {
          color: var(--rd-forest);
          font-size: 18px;
          font-weight: 600;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details {
          border-bottom: 1px solid rgba(23,63,53,.17) !important;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > div {
          background: var(--rd-paper) !important;
          border-color: var(--rd-sage) !important;
          box-shadow: none !important;
          padding: 20px clamp(18px, 2.5vw, 34px);
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary {
          background: var(--rd-paper) !important;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details[open] > summary {
          background: var(--rd-sage) !important;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary span:first-child {
          color: var(--rd-ink) !important;
          font-family: inherit !important;
          font-size: 18px !important;
          font-weight: 600 !important;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot p,
        .epantry-recipe-detail .epantry-recipe-intelligence-slot select {
          font-family: inherit !important;
          font-size: 15px;
          line-height: 1.6;
        }
        /* Final chapter: related recipes as an editorial shelf, not a card jungle. */
        .epantry-recipe-detail .epantry-recipe-related {
          border: 0 !important;
          border-top: 3px solid var(--rd-clay) !important;
          border-radius: 0 !important;
          background: var(--rd-forest) !important;
          padding: clamp(22px, 3.2vw, 42px) !important;
        }
        .epantry-recipe-detail .epantry-recipe-related > section > div:first-child h2 {
          color: var(--rd-paper) !important;
          font-size: clamp(24px, 2.7vw, 34px) !important;
          line-height: 1.25;
        }
        .epantry-recipe-detail .epantry-recipe-related > section > div:first-child p {
          color: var(--rd-sage) !important;
          font-size: 14px !important;
          line-height: 1.6;
        }
        .epantry-recipe-detail .epantry-recipe-related [data-recipe-recommendation-cta] {
          background: var(--rd-ink) !important;
          color: var(--rd-paper) !important;
        }
        /* 100svh photograph on desktop, tablet and mobile; information stays in natural flow. */
        @media (min-width: 1024px) {
          .epantry-recipe-detail .epantry-recipe-hero-grid {
            min-height: 100svh !important;
          }
          .epantry-recipe-detail .epantry-recipe-photo {
            height: 100% !important;
            min-height: 100svh !important;
          }
        }
        @media (min-width: 640px) and (max-width: 1023px) {
          .epantry-recipe-detail .epantry-recipe-photo {
            height: 100svh !important;
            min-height: 100svh !important;
            margin: 0 !important;
            border-radius: 0 !important;
          }
        }
        @media (max-width: 639px) {
          .epantry-recipe-detail .epantry-recipe-photo {
            height: 100svh !important;
            min-height: 100svh !important;
            max-height: none !important;
          }
        }
        /* Ingredients / Living Pantry: editorial preparation workspace, not nested cards. */
        .epantry-recipe-detail .epantry-recipe-ingredients {
          background: var(--rd-paper) !important;
          border: 1px solid rgba(23,63,53,.18) !important;
          border-left: 4px solid var(--rd-clay) !important;
          border-radius: 14px !important;
          padding: clamp(18px, 2.8vw, 34px) !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients > div:first-child {
          padding-bottom: 24px !important;
          margin-bottom: 4px;
          border-bottom: 1px solid rgba(23,63,53,.24) !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients > div:first-child > div:first-child > div:first-child {
          background: var(--rd-sage) !important;
          border: 0 !important;
          border-radius: 4px !important;
          padding: 6px 12px !important;
          color: var(--rd-forest) !important;
          letter-spacing: .045em !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients h2 {
          color: var(--rd-ink) !important;
          font-size: clamp(24px, 2.8vw, 32px) !important;
          letter-spacing: -.035em;
          line-height: 1.2 !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients .epantry-recipe-servings {
          border: 0 !important;
          border-radius: 10px !important;
          background: var(--rd-sage) !important;
          padding: 12px 18px !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list {
          border: 0 !important;
          border-top: 1px solid rgba(23,63,53,.2) !important;
          border-bottom: 1px solid rgba(23,63,53,.2) !important;
          border-radius: 0 !important;
          background: var(--rd-paper) !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div {
          background: transparent !important;
          border-bottom: 1px solid rgba(23,63,53,.12) !important;
          padding: 14px 12px !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div:nth-child(even) {
          background: rgba(220,224,207,.3) !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div:hover {
          background: rgba(220,224,207,.58) !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list h3 {
          font-size: 15px !important;
        }
        /* Food intelligence: light Sage dropdown headers, warm Porcelain expanded body. */
        .epantry-recipe-detail .epantry-recipe-intelligence {
          display: grid;
          gap: 10px;
          background: var(--rd-paper);
          padding: 18px clamp(14px, 2.5vw, 32px) 26px;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot {
          overflow: hidden;
          border: 1px solid rgba(23,63,53,.19);
          border-radius: 10px;
          background: var(--rd-paper);
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details,
        .epantry-recipe-detail .epantry-intelligence-fallback {
          background: var(--rd-paper) !important;
          border: 0 !important;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary,
        .epantry-recipe-detail .epantry-intelligence-fallback > summary {
          display: flex;
          align-items: center;
          justify-content: space-between;
          min-height: 58px;
          padding: 16px 20px !important;
          background: var(--rd-sage) !important;
          color: var(--rd-forest) !important;
          transition: background-color .2s ease;
          cursor: pointer;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary:hover,
        .epantry-recipe-detail .epantry-intelligence-fallback > summary:hover {
          background: var(--rd-paper) !important;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary span:first-child,
        .epantry-recipe-detail .epantry-intelligence-fallback > summary span:first-child {
          color: var(--rd-forest) !important;
          font-family: inherit !important;
          font-size: 16px !important;
          font-weight: 700 !important;
          line-height: 1.45;
          letter-spacing: -.015em;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > div,
        .epantry-recipe-detail .epantry-intelligence-fallback-content {
          background: var(--rd-paper) !important;
          border-top: 1px solid rgba(23,63,53,.15) !important;
          box-shadow: none !important;
          padding: 18px clamp(16px, 2.5vw, 28px) !important;
          color: var(--rd-ink) !important;
          font-size: 15px;
          line-height: 1.6;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot .epantry-inline-evidence {
          padding: 0 !important;
          border: 0 !important;
          background: var(--rd-paper) !important;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot:has(> details) > .epantry-inline-evidence {
          display: none;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot p,
        .epantry-recipe-detail .epantry-recipe-intelligence-slot select {
          font-family: inherit !important;
          line-height: 1.6 !important;
        }
        /* Related recipes are a soft-sage editorial collection, not a dark green block. */
        .epantry-recipe-detail .epantry-recipe-related {
          border: 0 !important;
          border-top: 3px solid var(--rd-clay) !important;
          border-radius: 14px !important;
          background: var(--rd-sage) !important;
          padding: clamp(20px, 3vw, 38px) !important;
        }
        .epantry-recipe-detail .epantry-recipe-related > section + section {
          padding-top: clamp(24px, 3.2vw, 40px);
          border-top: 1px solid rgba(23,63,53,.23);
        }
        .epantry-recipe-detail .epantry-recipe-related > section > div:first-child h2 {
          color: var(--rd-ink) !important;
        }
        .epantry-recipe-detail .epantry-recipe-related > section > div:first-child p {
          color: var(--rd-forest) !important;
          font-size: 15px !important;
        }
        .epantry-recipe-detail .epantry-recipe-related [data-recipe-recommendation-cta] {
          background: var(--rd-forest) !important;
          color: var(--rd-paper) !important;
        }
        .epantry-recipe-detail button:focus-visible,
        .epantry-recipe-detail a:focus-visible,
        .epantry-recipe-detail summary:focus-visible {
          outline: 2px solid var(--rd-clay) !important;
          outline-offset: 3px;
        }
        @media (min-width: 1024px) {
          .epantry-recipe-detail .epantry-recipe-hero-grid {
            display: grid;
            grid-template-columns: minmax(0, .93fr) minmax(0, 1.07fr) !important;
            min-height: 570px;
            align-items: stretch;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info {
            order: 1;
            display: flex !important;
            flex-direction: column;
            align-items: flex-start;
            justify-content: flex-start !important;
            padding: clamp(30px, 4.5vw, 70px) !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info h1 {
            font-size: clamp(38px, 4.2vw, 56px) !important;
            margin-top: 16px;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info > p:not(.recipe-edition-eyebrow) {
            font-size: 16px !important;
            margin-top: 24px !important;
            max-width: 46ch;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info .epantry-recipe-metrics {
            width: 100%;
            margin-top: auto !important;
            padding-top: 34px;
            gap: 10px 24px;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info > a:last-child {
            margin-top: 20px !important;
          }
          .epantry-recipe-detail .epantry-recipe-photo {
            order: 2;
            margin: 0 !important;
            height: 100% !important;
            min-height: 570px;
            border-radius: 0 !important;
          }
          .epantry-recipe-detail .epantry-recipe-photo::after {
            content: '';
            position: absolute;
            z-index: 2;
            top: 0;
            right: 0;
            bottom: 0;
            width: 5px;
            background: var(--rd-clay);
            pointer-events: none;
          }
          .epantry-recipe-detail .epantry-recipe-ingredient-list {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div {
            border-bottom: 1px solid rgba(23,63,53,.11);
          }
        }
        @media (min-width: 640px) and (max-width: 1023px) {
          .epantry-recipe-detail .epantry-recipe-photo {
            margin: 16px 16px 0 !important;
            height: 410px !important;
            border-radius: 12px !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info {
            padding: 24px 30px 32px !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info h1 {
            font-size: 38px !important;
          }
        }
        @media (max-width: 639px) {
          .epantry-recipe-detail .epantry-recipe-hero {
            border-radius: 12px !important;
          }
          .epantry-recipe-detail .epantry-recipe-photo {
            height: 43svh !important;
            min-height: 260px;
            max-height: 460px;
            margin: 0 !important;
            border-radius: 0 !important;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info {
            padding: 22px !important;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info h1 {
            font-size: 36px !important;
          }
          .epantry-recipe-detail .epantry-recipe-metric p:last-child {
            font-size: 14px !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div {
            padding: 12px !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredient-list button {
            min-height: 38px;
          }
          .epantry-recipe-detail .epantry-recipe-workspace {
            gap: 0 !important;
          }
          .epantry-recipe-detail .epantry-recipe-guide {
            margin-top: 22px;
          }
          .epantry-recipe-detail .epantry-recipe-guide summary span:first-child,
          .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary span:first-child {
            font-size: 16px !important;
          }
        }
        @media (max-width: 639px) {
          .epantry-recipe-detail .epantry-recipe-ingredients {
            padding: 18px !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients > div:first-child {
            gap: 16px !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div {
            padding: 12px 8px !important;
          }
          .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary,
          .epantry-recipe-detail .epantry-intelligence-fallback > summary {
            min-height: 54px;
            padding: 14px 16px !important;
          }
          .epantry-recipe-detail .epantry-recipe-related {
            padding: 18px !important;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .epantry-recipe-detail * {
            scroll-behavior: auto !important;
            transition-duration: .01ms !important;
          }
        }
        /* Final viewport override after legacy responsive rules. */
        @media (min-width: 1024px) {
          .epantry-recipe-detail .epantry-recipe-hero-grid { min-height: 100svh !important; }
          .epantry-recipe-detail .epantry-recipe-photo { height: 100% !important; min-height: 100svh !important; }
        }
        @media (min-width: 640px) and (max-width: 1023px) {
          .epantry-recipe-detail .epantry-recipe-photo {
            height: 100svh !important; min-height: 100svh !important;
            max-height: none !important; margin: 0 !important; border-radius: 0 !important;
          }
        }
        @media (max-width: 639px) {
          .epantry-recipe-detail .epantry-recipe-photo {
            height: 100svh !important; min-height: 100svh !important; max-height: none !important;
          }
        }
        /* Phase 3: page-scoped, full-width editorial layout. Keep the 100svh image
           and all existing cooking, Pantry and Food Intelligence interactions. */
        .epantry-recipe-detail > .page-shell {
          width: 100% !important;
          max-width: none !important;
          margin-inline: 0 !important;
          padding-top: 0 !important;
          padding-bottom: 0 !important;
        }
        .epantry-recipe-detail > .page-shell > a:first-child {
          margin: 4px 0 6px clamp(16px, 3.2vw, 48px) !important;
          font-size: 14px;
        }
        .epantry-recipe-detail .epantry-recipe-hero {
          margin-top: 0 !important;
          border: 0 !important;
          border-radius: 0 !important;
          box-shadow: none !important;
        }
        .epantry-recipe-detail .epantry-recipe-desktop-info,
        .epantry-recipe-detail .epantry-recipe-mobile-info {
          border: 0 !important;
          border-radius: 0 !important;
        }
        .epantry-recipe-detail .epantry-recipe-workspace {
          margin-top: 0 !important;
          gap: 0 !important;
        }
        @media (min-width: 1024px) {
          .epantry-recipe-detail .epantry-recipe-desktop-info {
            justify-content: center !important;
            padding: clamp(32px, 4vw, 72px) !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info .epantry-recipe-metrics {
            margin-top: clamp(32px, 5vh, 56px) !important;
            padding-top: 0 !important;
          }
        }

        /* 01 / Ingredients + Living Pantry: one full-width preparation section,
           not a rounded card containing multiple other cards. */
        .epantry-recipe-detail .epantry-recipe-ingredients {
          --rd-chapter-padding: clamp(16px, 3.2vw, 44px);
          margin: 0 !important;
          padding: 0 0 clamp(24px, 3vw, 36px) !important;
          border: 0 !important;
          border-top: 1px solid rgba(23,63,53,.17) !important;
          border-radius: 0 !important;
          background: var(--rd-paper) !important;
          box-shadow: none !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients > div:first-child {
          margin: 0 !important;
          padding: clamp(22px, 3vw, 34px) var(--rd-chapter-padding) !important;
          border: 0 !important;
          border-bottom: 2px solid rgba(23,63,53,.30) !important;
          background: var(--rd-sage) !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients > div:first-child > div:first-child > div:first-child {
          padding: 0 !important;
          border: 0 !important;
          border-radius: 0 !important;
          background: none !important;
          color: var(--rd-forest) !important;
          font-size: 14px !important;
          letter-spacing: .055em !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients h2 {
          max-width: 26ch;
          margin-top: 12px !important;
          color: var(--rd-ink) !important;
          font-size: clamp(26px, 3vw, 36px) !important;
          font-weight: 600 !important;
          line-height: 1.2 !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients > :not(:first-child) {
          margin-right: var(--rd-chapter-padding) !important;
          margin-left: var(--rd-chapter-padding) !important;
        }
        .epantry-recipe-detail .epantry-recipe-servings {
          margin-top: 20px !important;
          padding: 16px 20px !important;
          border: 0 !important;
          border-left: 3px solid var(--rd-clay) !important;
          border-radius: 0 !important;
          background: rgba(220,224,207,.70) !important;
        }
        .epantry-recipe-detail .epantry-recipe-servings > div:first-child p:first-child {
          font-size: 14px !important;
        }
        .epantry-recipe-detail .epantry-recipe-servings > div:first-child p:last-child {
          font-size: 14px !important;
          line-height: 1.5;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list {
          margin-top: 18px !important;
          border: 0 !important;
          border-top: 1px solid rgba(23,63,53,.22) !important;
          border-bottom: 1px solid rgba(23,63,53,.22) !important;
          border-radius: 0 !important;
          background: transparent !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div {
          border-radius: 0 !important;
          padding: 15px 12px !important;
          background: transparent !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div:nth-child(even) {
          background: rgba(220,224,207,.21) !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list h3 {
          font-size: 16px !important;
          line-height: 1.4 !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list button {
          min-height: 42px;
          font-size: 14px !important;
        }
        .epantry-recipe-detail .epantry-recipe-access-note,
        .epantry-recipe-detail .epantry-recipe-checkout-note {
          border: 0 !important;
          border-bottom: 1px solid rgba(23,63,53,.18) !important;
          border-radius: 0 !important;
          background: transparent !important;
          font-size: 14px !important;
          line-height: 1.55 !important;
        }
        .epantry-recipe-detail .epantry-recipe-checkout-note {
          margin-top: 18px !important;
          padding: 12px 0 !important;
        }

        /* 02 / Recipe guide: editorial section with one consistent accordion
           treatment for Steps, Ingredients and all four governed data sources. */
        .epantry-recipe-detail .epantry-recipe-guide {
          margin-top: 0 !important;
          border: 0 !important;
          border-radius: 0 !important;
          background: #FFFFFF !important;
          box-shadow: none !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide > div:first-child {
          padding: clamp(24px, 3.2vw, 38px) clamp(16px, 3.2vw, 44px) !important;
          border-bottom: 0 !important;
          background: var(--rd-forest) !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide > div:first-child h2 {
          font-size: clamp(26px, 3vw, 36px) !important;
          line-height: 1.2 !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > div:first-child {
          padding: 20px clamp(16px, 3.2vw, 44px) !important;
          border-color: rgba(23,63,53,.14) !important;
          background: var(--rd-paper) !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details,
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details,
        .epantry-recipe-detail .epantry-intelligence-fallback {
          margin: 0 !important;
          border: 0 !important;
          border-bottom: 1px solid rgba(23,63,53,.16) !important;
          border-radius: 0 !important;
          background: #FFFFFF !important;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence {
          display: block !important;
          padding: 0 !important;
          background: #FFFFFF !important;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot {
          margin: 0 !important;
          border: 0 !important;
          border-radius: 0 !important;
          background: transparent !important;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot .epantry-inline-evidence {
          padding: 0 !important;
          border: 0 !important;
          background: transparent !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details > summary,
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary,
        .epantry-recipe-detail .epantry-intelligence-fallback > summary {
          display: flex;
          align-items: center;
          min-height: 62px;
          margin: 0 !important;
          padding: 18px clamp(16px, 3.2vw, 44px) !important;
          border: 0 !important;
          border-radius: 0 !important;
          background: rgba(220,224,207,.46) !important;
          color: var(--rd-ink) !important;
          cursor: pointer;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details[open] > summary,
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details[open] > summary,
        .epantry-recipe-detail .epantry-intelligence-fallback[open] > summary {
          background: var(--rd-sage) !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details > summary span:first-child,
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary span:first-child,
        .epantry-recipe-detail .epantry-intelligence-fallback > summary span:first-child {
          font-family: inherit !important;
          font-size: 18px !important;
          font-weight: 600 !important;
          line-height: 1.4 !important;
          letter-spacing: -.015em !important;
          color: var(--rd-forest) !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details > div,
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > div,
        .epantry-recipe-detail .epantry-intelligence-fallback-content {
          padding: 20px clamp(16px, 3.2vw, 44px) !important;
          border-top: 1px solid rgba(23,63,53,.14) !important;
          border-radius: 0 !important;
          background: #FFFFFF !important;
          background-image: none !important;
          box-shadow: none !important;
          color: var(--rd-ink) !important;
          font-size: 15px;
          line-height: 1.6;
        }

        /* Bridge-provided evidence includes legacy tiny print. Keep all published
           values, but make the expanded rows readable on this page only. */
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > div :is(p, span, dt, dd, li, button),
        .epantry-recipe-detail .epantry-intelligence-fallback-content :is(p, span, dt, dd, li, button) {
          font-size: 14px !important;
          line-height: 1.55 !important;
        }
        /* Related chapters have no giant enclosing card; ONLY recipe entries
           stay cards, and keep their existing routes and hover interactions. */
        .epantry-recipe-detail .epantry-recipe-related {
          margin-top: 0 !important;
          padding: clamp(26px, 3.5vw, 48px) clamp(16px, 3.2vw, 44px) !important;
          border: 0 !important;
          border-top: 1px solid rgba(23,63,53,.20) !important;
          border-radius: 0 !important;
          background: var(--rd-paper) !important;
          box-shadow: none !important;
        }
        .epantry-recipe-detail .epantry-recipe-related > section + section {
          margin-top: clamp(28px, 3.5vw, 42px) !important;
          padding-top: clamp(24px, 3vw, 36px) !important;
          border-top: 1px solid rgba(23,63,53,.20) !important;
        }
        .epantry-recipe-detail .epantry-recipe-related > section > div:first-child h2 {
          color: var(--rd-ink) !important;
          font-size: clamp(24px, 2.8vw, 34px) !important;
        }
        .epantry-recipe-detail .epantry-recipe-related > section > div:first-child p {
          color: var(--rd-forest) !important;
          font-size: 15px !important;
        }
        @media (max-width: 639px) {
          .epantry-recipe-detail .epantry-recipe-ingredients {
            --rd-chapter-padding: 16px;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients > div:first-child {
            padding: 22px 16px !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients h2,
          .epantry-recipe-detail .epantry-recipe-guide > div:first-child h2 {
            font-size: 26px !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div {
            padding: 12px 6px !important;
          }
          .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details > summary span:first-child,
          .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary span:first-child,
          .epantry-recipe-detail .epantry-intelligence-fallback > summary span:first-child {
            font-size: 17px !important;
          }
          .epantry-recipe-detail .epantry-recipe-related {
            padding: 24px 16px !important;
          }
        }
      `}</style>

      <style>{`
        /* PHASE 3 / Recipe Detail — second editorial direction.
           Only this page is restyled; business handlers, navigation and the
           four approved Food Intelligence accordion slots stay unchanged. */
        .epantry-recipe-detail {
          --rd-fog: #E7EBE3;
          --rd-parchment: #F0EFE8;
          --rd-ivory: #FBFAF6;
          --rd-divider: rgba(23,63,53,.2);
          overflow: clip;
        }
        .epantry-recipe-detail > .page-shell {
          width: 100% !important;
          max-width: none !important;
          padding: 0 !important;
          margin: 0 !important;
        }
        .epantry-recipe-detail > .page-shell > a:first-child {
          display: inline-flex;
          margin: 0 !important;
          padding: 12px clamp(18px,3.5vw,64px) !important;
          min-height: 48px;
          background: var(--rd-ivory);
          color: var(--rd-forest);
          font-size: 14px;
          border-bottom: 1px solid var(--rd-divider);
        }
        /* HERO: image-led, photo on left, editorial story on the right.
           The photo keeps the previously approved 100svh size. */
        .epantry-recipe-detail .epantry-recipe-hero {
          margin: 0 !important;
          border: 0 !important;
          border-radius: 0 !important;
          background: var(--rd-ivory) !important;
          box-shadow: none !important;
        }
        .epantry-recipe-detail .epantry-recipe-hero-grid {
          gap: 0 !important;
          background: var(--rd-ivory);
        }
        .epantry-recipe-detail .epantry-recipe-photo {
          background: #B9BCAE !important;
          isolation: isolate;
          padding: 0 !important;
          margin: 0 !important;
          border: 0 !important;
          border-radius: 0 !important;
          box-shadow: none !important;
        }
        .epantry-recipe-detail .epantry-recipe-photo::after {
          display: none !important;
        }
        .epantry-recipe-detail .epantry-recipe-photo > img {
          width: 100%;
          height: 100%;
          object-fit: cover;
          object-position: center;
          filter: saturate(.96);
        }
        .epantry-recipe-detail .epantry-recipe-photo-caption {
          position: absolute;
          left: clamp(16px,3vw,48px);
          bottom: clamp(18px,3vw,42px);
          z-index: 4;
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
          pointer-events: none;
        }
        .epantry-recipe-detail .epantry-recipe-photo-caption span {
          padding: 8px 13px;
          border: 1px solid rgba(255,255,255,.7);
          background: rgba(251,250,246,.91);
          color: var(--rd-forest);
          font-size: 13px;
          font-weight: 700;
          text-transform: capitalize;
          letter-spacing: .01em;
          backdrop-filter: blur(8px);
        }
        .epantry-recipe-detail .epantry-recipe-photo > div:first-child {
          top: clamp(16px,2.3vw,32px) !important;
          right: clamp(16px,2.3vw,32px) !important;
          border-radius: 7px !important;
          border: 1px solid rgba(255,255,255,.8) !important;
          box-shadow: 0 6px 24px rgba(0,0,0,.09) !important;
        }
        .epantry-recipe-detail .epantry-recipe-desktop-info,
        .epantry-recipe-detail .epantry-recipe-mobile-info {
          position: relative;
          background: var(--rd-ivory) !important;
          color: var(--rd-ink);
          border: 0 !important;
          border-radius: 0 !important;
        }
        .epantry-recipe-detail .recipe-edition-eyebrow {
          color: var(--rd-clay) !important;
          font-size: 14px !important;
          font-weight: 700;
          letter-spacing: .09em;
          text-transform: uppercase;
        }
        .epantry-recipe-detail .recipe-edition-eyebrow::before {
          width: 33px;
          height: 2px;
          background: var(--rd-clay);
        }
        .epantry-recipe-detail .epantry-recipe-desktop-info h1,
        .epantry-recipe-detail .epantry-recipe-mobile-info h1 {
          font-size: clamp(38px,4.7vw,74px) !important;
          font-weight: 600 !important;
          line-height: 1.06 !important;
          letter-spacing: -.06em !important;
          color: var(--rd-forest) !important;
          text-wrap: balance;
        }
        .epantry-recipe-detail .epantry-recipe-desktop-info > p:not(.recipe-edition-eyebrow) {
          color: var(--rd-ink) !important;
          max-width: 46ch;
          font-size: clamp(16px,1.15vw,19px) !important;
          line-height: 1.75 !important;
        }
        .epantry-recipe-detail .epantry-recipe-metrics {
          width: 100%;
          gap: 0 !important;
          border-top: 1px solid var(--rd-divider);
        }
        .epantry-recipe-detail .epantry-recipe-metric {
          min-width: 0;
          border: 0 !important;
          border-bottom: 1px solid var(--rd-divider) !important;
          padding: 16px 7px 15px 0 !important;
        }
        .epantry-recipe-detail .epantry-recipe-metric p:first-child {
          font-size: 13px !important;
          font-weight: 600 !important;
          letter-spacing: .025em !important;
          text-transform: none !important;
          color: rgba(23,63,53,.7) !important;
        }
        .epantry-recipe-detail .epantry-recipe-metric p:last-child {
          font-size: 16px !important;
          font-weight: 700 !important;
          color: var(--rd-forest) !important;
          white-space: normal;
          overflow-wrap: anywhere;
        }
        .epantry-recipe-detail .epantry-recipe-desktop-info > a:last-child,
        .epantry-recipe-detail .epantry-recipe-mobile-info > a:last-child {
          align-self: flex-start;
          min-height: 42px;
          padding: 10px 0 !important;
          border: 0 !important;
          border-bottom: 1px solid var(--rd-clay) !important;
          border-radius: 0 !important;
          background: transparent !important;
          font-size: 14px !important;
          color: var(--rd-forest) !important;
        }
        /* RESTAURANT: read as a service strip; no nested stack of cards. */
        .epantry-recipe-detail .epantry-recipe-restaurant {
          margin: 0 !important;
          border: 0 !important;
          border-top: 1px solid var(--rd-divider) !important;
          border-bottom: 1px solid var(--rd-divider) !important;
          border-radius: 0 !important;
          background: var(--rd-fog) !important;
        }
        .epantry-recipe-detail .epantry-recipe-restaurant > div {
          padding: clamp(24px,3vw,42px) clamp(18px,4.2vw,70px) !important;
          gap: clamp(20px,3vw,50px) !important;
        }
        .epantry-recipe-detail .epantry-recipe-restaurant > div > div:last-child {
          border-radius: 0 !important;
          border: 0 !important;
          border-left: 2px solid var(--rd-clay) !important;
          box-shadow: none !important;
          background: rgba(255,255,255,.56) !important;
        }
        .epantry-recipe-detail .epantry-recipe-restaurant > div > div:last-child > div:first-child > div {
          border-radius: 0 !important;
          background: transparent !important;
        }
        /* PREP WORKSPACE: Sage left editorial rail, spacious ingredient rows right. */
        .epantry-recipe-detail .epantry-recipe-workspace {
          gap: 0 !important;
          margin: 0 !important;
          display: flex !important;
          flex-direction: column !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients {
          --rd-prep-pad: clamp(18px,3.2vw,52px);
          position: relative;
          display: grid !important;
          grid-template-columns: minmax(0, 1fr);
          grid-template-rows: auto minmax(0, 1fr);
          height: 100svh;
          min-height: 0;
          max-height: 100svh;
          margin: 0 !important;
          padding: 0 !important;
          border: 0 !important;
          border-radius: 0 !important;
          background: var(--rd-parchment) !important;
          box-shadow: none !important;
          overflow: hidden !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-intro {
          display: flex !important;
          flex-direction: column !important;
          justify-content: flex-start !important;
          align-items: flex-start !important;
          gap: clamp(16px,2vw,26px) !important;
          margin: 0 !important;
          padding: clamp(30px,4vw,64px) var(--rd-prep-pad) !important;
          border: 0 !important;
          background: #DDE7DC !important;
          min-height: 0;
          max-height: 42svh;
          overflow-y: auto;
          overscroll-behavior-y: auto;
          scrollbar-width: thin;
          scrollbar-color: #95AA9B #DDE7DC;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients-intro > div:first-child {
          width: 100%;
          max-width: none;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-intro > div:first-child > div:first-child {
          padding: 0 !important;
          border: 0 !important;
          border-radius: 0 !important;
          background: transparent !important;
          color: var(--rd-clay) !important;
          font-size: 13px !important;
          font-weight: 700;
          letter-spacing: .09em !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients h2 {
          max-width: 17ch !important;
          margin-top: 18px !important;
          font-size: clamp(31px,3.4vw,48px) !important;
          color: var(--rd-forest) !important;
          line-height: 1.13 !important;
          font-weight: 600 !important;
          letter-spacing: -.045em !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients-intro > div:last-child {
          flex-direction: column !important;
          align-items: stretch !important;
          width: 100%;
          gap: 10px !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients-intro > div:last-child > :is(button,a) {
          display: inline-flex;
          min-height: 46px;
          width: 100%;
          justify-content: center;
          border-radius: 5px !important;
          font-size: 14px !important;
          white-space: normal;
          line-height: 1.35;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients-intro > div:last-child > span {
          order: -1;
          width: fit-content;
          padding: 8px 0 !important;
          border-radius: 0 !important;
          background: transparent !important;
          color: var(--rd-forest) !important;
          font-size: 14px !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-body {
          min-width: 0;
          min-height: 0;
          height: 100%;
          margin: 0 !important;
          padding: clamp(18px,2.8vw,38px) var(--rd-prep-pad) clamp(24px,3vw,42px) !important;
          background: var(--rd-ivory);
          overflow-x: hidden;
          overflow-y: auto;
          overscroll-behavior-y: auto;
          scrollbar-width: thin;
          scrollbar-color: #95AA9B #F1F4ED;
          scroll-padding-block: 16px;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients-body > :not(:first-child) {
          margin-left: 0 !important;
          margin-right: 0 !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients-body .epantry-recipe-servings {
          margin-top: 0 !important;
          min-height: 72px;
          padding: 12px 0 21px !important;
          border: 0 !important;
          border-bottom: 2px solid var(--rd-forest) !important;
          border-radius: 0 !important;
          background: transparent !important;
        }
        .epantry-recipe-detail .epantry-recipe-servings > div:first-child p:first-child {
          font-size: 16px !important;
          text-transform: none !important;
          letter-spacing: -.01em !important;
          color: var(--rd-forest) !important;
        }
        .epantry-recipe-detail .epantry-recipe-servings > div:first-child p:last-child {
          margin-top: 3px;
          font-size: 14px !important;
          font-weight: 400 !important;
          line-height: 1.4 !important;
        }
        .epantry-recipe-detail .epantry-recipe-servings > div:last-child {
          background: var(--rd-forest) !important;
          border: 0 !important;
          border-radius: 5px !important;
          padding: 5px !important;
        }
        .epantry-recipe-detail .epantry-recipe-servings > div:last-child button {
          width: 38px !important;
          height: 38px !important;
          color: white !important;
          border-radius: 4px !important;
        }
        .epantry-recipe-detail .epantry-recipe-servings > div:last-child button:hover {
          background: rgba(255,255,255,.18) !important;
        }
        .epantry-recipe-detail .epantry-recipe-servings > div:last-child p {
          color: white !important;
          font-size: 17px !important;
          font-weight: 700;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list {
          display: block !important;
          margin-top: 12px !important;
          border: 0 !important;
          border-radius: 0 !important;
          background: transparent !important;
          overflow: visible !important;
          height: auto;
          max-height: none;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div {
          display: grid !important;
          grid-template-columns: 32px minmax(0,1fr) minmax(0,auto);
          gap: clamp(10px,1.3vw,18px) !important;
          align-items: center !important;
          padding: 16px 0 !important;
          border: 0 !important;
          border-bottom: 1px solid var(--rd-divider) !important;
          border-radius: 0 !important;
          background: transparent !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div:nth-child(even) {
          background: transparent !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div:hover {
          background: rgba(220,224,207,.17) !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div > div:first-child {
          width: 30px;
          height: 30px;
          border: 0 !important;
          border-radius: 5px !important;
          background: var(--rd-fog) !important;
          font-size: 13px !important;
          font-weight: 700;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list h3 {
          color: var(--rd-ink) !important;
          font-size: 16px !important;
          font-weight: 600;
          line-height: 1.4;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div > div:last-child {
          grid-column: auto !important;
          justify-self: end;
          justify-content: flex-end;
          gap: 7px !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div > div:last-child > span {
          padding: 6px 10px !important;
          border-radius: 4px !important;
          background: var(--rd-parchment) !important;
          color: var(--rd-forest);
          font-size: 14px !important;
          font-weight: 700;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list button {
          min-height: 38px !important;
          padding: 8px 10px !important;
          border-radius: 4px !important;
          font-size: 13px !important;
          font-weight: 700 !important;
          line-height: 1.3;
        }
        .epantry-recipe-detail .epantry-recipe-checkout-note,
        .epantry-recipe-detail .epantry-recipe-access-note {
          margin-top: 16px !important;
          padding: 15px 0 !important;
          border: 0 !important;
          border-radius: 0 !important;
          border-top: 1px solid var(--rd-divider) !important;
          background: transparent !important;
          color: rgba(32,36,33,.72);
          font-size: 14px !important;
          line-height: 1.6 !important;
        }
        /* GUIDE: charcoal chapter rail and off-white reading canvas.
           Approved Food Intelligence accordion markup and styles are untouched. */
        .epantry-recipe-detail .epantry-recipe-guide {
          display: grid !important;
          grid-template-columns: minmax(0, 1fr);
          margin: 0 !important;
          border: 0 !important;
          border-radius: 0 !important;
          background: #F3F5F0 !important;
          overflow: visible !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide > .epantry-recipe-guide-intro {
          position: relative;
          margin: 0 !important;
          padding: clamp(30px,4vw,64px) clamp(18px,3.2vw,52px) !important;
          border: 0 !important;
          border-top: 3px solid var(--rd-clay) !important;
          background: #E6EBDD !important;
          color: var(--rd-forest);
        }
        .epantry-recipe-detail .epantry-recipe-guide > .epantry-recipe-guide-intro p {
          color: #995A3D !important;
          font-size: 14px !important;
          letter-spacing: .08em !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide > .epantry-recipe-guide-intro h2 {
          max-width: 13ch;
          margin-top: 17px !important;
          color: var(--rd-forest) !important;
          font-size: clamp(31px,3.4vw,48px) !important;
          font-weight: 600 !important;
          line-height: 1.13 !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] {
          min-width: 0;
          max-height: none !important;
          overflow: visible !important;
          background: #F3F5F0;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > div:first-child {
          padding: 22px clamp(18px,3.2vw,52px) !important;
          border: 0 !important;
          border-bottom: 2px solid var(--rd-forest) !important;
          background: #EBEFE7 !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > div:first-child > div {
          border-left: 0 !important;
          border-top: 2px solid var(--rd-clay);
          padding: 9px 4px 2px 0 !important;
        }
        /* Only the two cooking accordions are redesigned. Do not target the
           four Nutrition/Allergens/Dietary/Lineage slots below them. */
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details {
          border: 0 !important;
          border-bottom: 1px solid var(--rd-divider) !important;
          background: #F9FAF7 !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details > summary {
          min-height: 70px;
          padding: 18px clamp(18px,3.2vw,52px) !important;
          background: #F9FAF7 !important;
          border-left: 4px solid transparent;
          transition: background-color .2s ease, border-color .2s ease;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details > summary:hover,
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details[open] > summary {
          background: #E4EBDD !important;
          border-left-color: var(--rd-clay);
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details > summary span:first-child {
          font-size: 19px !important;
          font-weight: 600 !important;
          color: var(--rd-forest) !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details > div {
          padding: 20px clamp(18px,3.2vw,52px) !important;
          background: #FFFFFF !important;
          border-top: 1px solid var(--rd-divider) !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details ol li {
          padding: 15px 0 !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details ol li > div:first-child {
          background: #E6EBDD;
          border: 1px solid rgba(23,63,53,.15);
          border-radius: 4px !important;
          box-shadow: none !important;
        }
        /* RECIPES: two editorial chapters, only individual tiles remain cards. */
        .epantry-recipe-detail .epantry-recipe-related {
          margin: 0 !important;
          padding: 0 !important;
          border: 0 !important;
          border-radius: 0 !important;
          background: var(--rd-parchment) !important;
          box-shadow: none !important;
        }
        .epantry-recipe-detail .epantry-recipe-related > section {
          margin: 0 !important;
          padding: clamp(32px,4vw,64px) clamp(18px,4vw,64px) !important;
          border: 0 !important;
        }
        .epantry-recipe-detail .epantry-recipe-related > section:nth-child(2) {
          border-top: 1px solid var(--rd-divider) !important;
          background: var(--rd-fog) !important;
        }
        .epantry-recipe-detail .epantry-recipe-related > section > div:first-child {
          margin-bottom: clamp(20px,2vw,28px) !important;
        }
        .epantry-recipe-detail .epantry-recipe-related > section > div:first-child h2 {
          color: var(--rd-forest) !important;
          font-size: clamp(28px,3vw,42px) !important;
          font-weight: 600;
          letter-spacing: -.04em;
        }
        .epantry-recipe-detail .epantry-recipe-related > section > div:first-child p {
          color: rgba(32,36,33,.77) !important;
          font-size: 15px !important;
          line-height: 1.6 !important;
        }
        .epantry-recipe-detail .epantry-recipe-related > section > div:first-child p:first-child {
          color: var(--rd-clay) !important;
          font-weight: 700;
        }
        .epantry-recipe-detail .epantry-recipe-related > section > div:last-child > div > a {
          border: 0 !important;
          border-radius: 9px !important;
          background: var(--rd-ivory) !important;
          box-shadow: 0 5px 22px rgba(23,63,53,.045);
          transition: transform .25s ease, box-shadow .25s ease !important;
        }
        .epantry-recipe-detail .epantry-recipe-related > section > div:last-child > div > a:hover {
          transform: translateY(-3px);
          box-shadow: 0 10px 28px rgba(23,63,53,.09);
        }
        .epantry-recipe-detail .epantry-recipe-related > section > div:last-child > div > a > div:first-child {
          aspect-ratio: 5 / 4;
          border-radius: 9px 9px 0 0;
          background: #CFD5C9;
        }
        .epantry-recipe-detail .epantry-recipe-related > section > div:last-child > div > a > div:last-child {
          padding: 17px 16px 18px !important;
        }
        .epantry-recipe-detail .epantry-recipe-related > section > div:last-child > div > a h3 {
          color: var(--rd-forest) !important;
          font-size: 17px !important;
          line-height: 1.4 !important;
          min-height: 2.8em;
        }
        .epantry-recipe-detail .epantry-recipe-related [data-recipe-recommendation-cta] {
          margin-top: auto;
          padding: 14px 0 0 !important;
          border-top: 1px solid var(--rd-divider);
          border-radius: 0 !important;
          background: transparent !important;
          color: var(--rd-forest) !important;
          font-weight: 700;
          font-size: 14px;
        }
        /* Visible native scrollbars: wheel/touch/keyboard can scroll the panel,
           then native scroll chaining continues to the next page section. */
        .epantry-recipe-detail .recipe-details-sheet-body,
        .epantry-recipe-detail .epantry-recipe-ingredients-body,
        .epantry-recipe-detail .epantry-recipe-ingredients-intro {
          -webkit-overflow-scrolling: touch;
          overscroll-behavior-y: auto !important;
          scrollbar-gutter: stable;
        }
        .epantry-recipe-detail .recipe-details-sheet-body {
          scrollbar-width: thin;
          scrollbar-color: #AA8974 #F1F4ED;
        }
        .epantry-recipe-detail .recipe-details-sheet-body::-webkit-scrollbar,
        .epantry-recipe-detail .epantry-recipe-ingredients-body::-webkit-scrollbar,
        .epantry-recipe-detail .epantry-recipe-ingredients-intro::-webkit-scrollbar {
          width: 9px;
        }
        .epantry-recipe-detail .recipe-details-sheet-body::-webkit-scrollbar-track {
          background: #F1F4ED;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients-body::-webkit-scrollbar-track,
        .epantry-recipe-detail .epantry-recipe-ingredients-intro::-webkit-scrollbar-track {
          background: #E8EFE7;
        }
        .epantry-recipe-detail .recipe-details-sheet-body::-webkit-scrollbar-thumb {
          background: #AA8974;
          border: 2px solid #F1F4ED;
          border-radius: 999px;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients-body::-webkit-scrollbar-thumb,
        .epantry-recipe-detail .epantry-recipe-ingredients-intro::-webkit-scrollbar-thumb {
          background: #95AA9B;
          border: 2px solid #E8EFE7;
          border-radius: 999px;
        }
        .epantry-recipe-detail .recipe-details-sheet-body:focus-visible,
        .epantry-recipe-detail .epantry-recipe-ingredients-body:focus-visible {
          outline: 2px solid var(--rd-clay);
          outline-offset: -3px;
        }
        .epantry-recipe-detail :is(button,a,summary):focus-visible {
          outline: 2px solid var(--rd-clay) !important;
          outline-offset: 3px;
        }
        @media (min-width: 1440px) {
          .epantry-recipe-detail .epantry-recipe-ingredient-list {
            display: grid !important;
            grid-template-columns: repeat(2, minmax(0,1fr)) !important;
            column-gap: clamp(16px,2vw,32px);
          }
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div {
            grid-template-columns: 30px minmax(0,1fr) !important;
            align-content: start;
            min-height: 122px;
          }
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div > div:last-child {
            grid-column: 2 !important;
            justify-self: start !important;
            justify-content: flex-start !important;
            flex-wrap: wrap;
          }
        }
        @media (min-width: 1024px) {
          .epantry-recipe-detail .epantry-recipe-hero-grid {
            display: grid !important;
            grid-template-columns: minmax(0,1.15fr) minmax(0,.85fr) !important;
            min-height: 100svh !important;
          }
          .epantry-recipe-detail .epantry-recipe-photo {
            order: 1 !important;
            height: 100svh !important;
            min-height: 100svh !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info {
            order: 2 !important;
            display: flex !important;
            flex-direction: column;
            align-items: flex-start;
            justify-content: center !important;
            gap: 0;
            min-height: 100svh;
            padding: clamp(36px,5vw,90px) clamp(28px,4vw,70px) !important;
            border-left: 1px solid var(--rd-divider) !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info h1 {
            margin-top: clamp(20px,3vw,42px) !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info > p:not(.recipe-edition-eyebrow) {
            margin-top: clamp(20px,2vw,30px) !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info .epantry-recipe-metrics {
            margin-top: clamp(36px,6vh,78px) !important;
            padding-top: 0 !important;
            grid-template-columns: repeat(3,minmax(0,1fr));
            row-gap: 0;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients {
            grid-template-columns: minmax(280px, .36fr) minmax(0, .64fr) !important;
            grid-template-rows: minmax(0, 1fr) !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-intro {
            max-height: 100svh;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-intro {
            grid-column: 1;
            align-self: stretch;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-body {
            grid-column: 2;
          }
          .epantry-recipe-detail .epantry-recipe-guide {
            grid-template-columns: minmax(280px,.36fr) minmax(0,.64fr) !important;
          }
          .epantry-recipe-detail .epantry-recipe-guide > .epantry-recipe-guide-intro {
            grid-column: 1;
          }
          .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] {
            grid-column: 2;
          }
        }
        @media (min-width: 640px) and (max-width: 1023px) {
          .epantry-recipe-detail .epantry-recipe-photo {
            height: 100svh !important;
            min-height: 100svh !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info {
            padding: 32px clamp(24px,5vw,52px) 42px !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info h1 {
            font-size: 48px !important;
            margin-top: 18px;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients-intro,
          .epantry-recipe-detail .epantry-recipe-guide > .epantry-recipe-guide-intro {
            padding: 34px clamp(24px,5vw,52px) !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients-intro > div:last-child {
            flex-direction: row !important;
            flex-wrap: wrap;
            align-items: center !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients-intro > div:last-child > :is(button,a) {
            width: auto;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-body {
            padding: 30px clamp(24px,5vw,52px) 46px !important;
          }
        }
        @media (max-width: 639px) {
          .epantry-recipe-detail .epantry-recipe-photo {
            height: 100svh !important;
            min-height: 100svh !important;
            max-height: none !important;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info {
            padding: 27px 20px 36px !important;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info h1 {
            font-size: clamp(34px,9.5vw,48px) !important;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info .epantry-recipe-metrics {
            grid-template-columns: repeat(2,minmax(0,1fr)) !important;
            margin-top: 24px !important;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info > .epantry-hero-description {
            padding: 14px 0 !important;
            border: 0 !important;
            border-top: 2px solid var(--rd-clay) !important;
            background: transparent !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients h2,
          .epantry-recipe-detail .epantry-recipe-guide > .epantry-recipe-guide-intro h2 {
            font-size: clamp(25px,7vw,32px) !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients-intro,
          .epantry-recipe-detail .epantry-recipe-guide > .epantry-recipe-guide-intro {
            padding: 24px 20px !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients-intro {
            max-height: 42svh;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-body {
            padding: 22px 18px 34px !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients-body .epantry-recipe-servings {
            align-items: center;
            gap: 8px;
          }
          .epantry-recipe-detail .epantry-recipe-servings > div:last-child button {
            width: 34px !important;
            height: 34px !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div {
            grid-template-columns: 28px minmax(0,1fr) !important;
            gap: 10px !important;
            padding: 14px 0 !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div > div:last-child {
            grid-column: 2 !important;
            justify-self: stretch;
            justify-content: flex-start !important;
            flex-wrap: wrap;
          }
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div > div:first-child {
            width: 28px;
            height: 28px;
          }
          .epantry-recipe-detail .epantry-recipe-ingredient-list button {
            min-height: 40px !important;
            font-size: 13px !important;
          }
          .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > div:first-child {
            padding: 18px 20px !important;
          }
          .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details > summary {
            padding: 18px 20px !important;
          }
          .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > details > div {
            padding: 18px 20px !important;
          }
          .epantry-recipe-detail .epantry-recipe-related > section {
            padding: 30px 18px !important;
          }
          .epantry-recipe-detail .epantry-recipe-related > section > div:last-child > div > a > div:last-child {
            padding: 14px 12px 16px !important;
          }
          .epantry-recipe-detail .epantry-recipe-related > section > div:last-child > div > a h3 {
            font-size: 16px !important;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .epantry-recipe-detail .epantry-recipe-related > section > div:last-child > div > a {
            transition: none !important;
            transform: none !important;
          }
        }
      `}</style>

      <style>{`
        /* Keep multilingual names between the title and description in normal
           document flow. Previously only the title/description were moved with
           transforms, making local names visually overlap both. */
        .epantry-recipe-detail .epantry-recipe-desktop-info > .recipe-edition-eyebrow,
        .epantry-recipe-detail .epantry-recipe-desktop-info > h1,
        .epantry-recipe-detail .epantry-recipe-desktop-info > p:not(.recipe-edition-eyebrow) {
          transform: none !important;
        }
        .epantry-recipe-detail .epantry-recipe-local-names {
          position: relative;
          width: 100%;
          max-width: 100%;
          flex: 0 0 auto;
          overflow-wrap: anywhere;
          word-break: normal;
          line-height: 1.5;
        }
        .epantry-recipe-detail .epantry-recipe-local-names > p {
          margin: 0;
          max-width: 100%;
          line-height: 1.5 !important;
        }
        @media (min-width: 640px) {
          .epantry-recipe-detail .epantry-recipe-desktop-info {
            overflow-y: auto !important;
            overflow-x: hidden !important;
            min-width: 0;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info h1 {
            margin-top: clamp(12px, 1.6vw, 24px) !important;
            font-size: clamp(34px, 4.1vw, 62px) !important;
            line-height: 1.1 !important;
            overflow-wrap: anywhere;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info > p:not(.recipe-edition-eyebrow) {
            margin-top: 16px !important;
            line-height: 1.55 !important;
            overflow-wrap: anywhere;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info .epantry-recipe-metrics {
            margin-top: clamp(18px, 3vh, 36px) !important;
          }
        }

        /* 01 — right-side preparation canvas only. Left editorial rail and
           viewport-limited native scroll remain exactly as implemented. */
        .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-body {
          background: #FCFCF9 !important;
          padding-top: clamp(22px, 2.8vw, 42px) !important;
        }
        .epantry-recipe-detail .epantry-prep-list-heading {
          display: flex;
          align-items: flex-end;
          justify-content: space-between;
          flex-wrap: wrap;
          gap: 10px 18px;
          padding: 0 0 17px;
          border-bottom: 1px solid rgba(23,63,53,.22);
        }
        .epantry-recipe-detail .epantry-prep-list-heading p {
          color: #9E6044;
          font-size: 13px;
          font-weight: 700;
          letter-spacing: .08em;
          text-transform: uppercase;
          line-height: 1.45;
        }
        .epantry-recipe-detail .epantry-prep-list-heading h3 {
          margin-top: 6px;
          color: var(--rd-forest);
          font-size: clamp(22px, 2.2vw, 30px);
          font-weight: 600;
          line-height: 1.2;
          letter-spacing: -.035em;
        }
        .epantry-recipe-detail .epantry-prep-list-heading > span {
          padding-bottom: 4px;
          font-size: 14px;
          font-weight: 600;
          color: var(--rd-forest);
          white-space: nowrap;
        }
        .epantry-recipe-detail .epantry-recipe-ingredients-body .epantry-recipe-servings {
          margin-top: 16px !important;
          padding: 15px clamp(14px, 1.8vw, 25px) !important;
          border: 0 !important;
          border-left: 4px solid var(--rd-clay) !important;
          background: #E8EEE4 !important;
          min-height: 80px;
          gap: 12px;
        }
        .epantry-recipe-detail .epantry-recipe-servings > div:last-child {
          background: #FCFCF9 !important;
          border: 1px solid #BFCDBF !important;
          border-radius: 6px !important;
          padding: 4px !important;
          flex-shrink: 0;
        }
        .epantry-recipe-detail .epantry-recipe-servings > div:last-child button,
        .epantry-recipe-detail .epantry-recipe-servings > div:last-child p {
          color: var(--rd-forest) !important;
        }
        .epantry-recipe-detail .epantry-recipe-servings > div:last-child button:hover {
          background: #DCE7D9 !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list {
          margin-top: 18px !important;
          border-top: 1px solid rgba(23,63,53,.28) !important;
          border-bottom: 0 !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div {
          padding: 18px clamp(8px, 1vw, 16px) !important;
          border-bottom: 1px solid rgba(23,63,53,.14) !important;
          transition: background-color .2s ease;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div:nth-child(2n) {
          background: #F2F5EF !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div:hover {
          background: #EAF1E8 !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div > div:first-child {
          background: #DCE7DC !important;
          color: #173F35 !important;
          border-radius: 50% !important;
          width: 32px;
          height: 32px;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list h3 {
          color: #202421 !important;
          font-size: 16px !important;
          line-height: 1.4 !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div > div:last-child > span {
          background: #E4E9DD !important;
          color: var(--rd-forest) !important;
          border-radius: 5px !important;
          font-variant-numeric: tabular-nums;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list button {
          border-radius: 6px !important;
          min-height: 40px !important;
          line-height: 1.3 !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list button.epantry-prep-want:not(:disabled) {
          border-color: #E9BDAF !important;
          background: #FCF0EC !important;
          color: #9E433E !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list button.epantry-prep-want:not(:disabled):hover {
          background: #F7DDD5 !important;
        }
        .epantry-recipe-detail .epantry-recipe-checkout-note {
          margin-top: 22px !important;
          border-top: 1px solid rgba(23,63,53,.2) !important;
          color: #46574C;
        }

        /* 02 — only the right reading column, its overview and its TWO
           cooking accordions. Food Intelligence slots remain untouched. */
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] {
          background: #FCFCF9 !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide-overview {
          padding: clamp(20px, 2.6vw, 36px) clamp(18px, 3vw, 46px) !important;
          background: #E7EDE4 !important;
          border-top: 4px solid #C86C42 !important;
          border-bottom: 1px solid rgba(23,63,53,.2) !important;
          gap: 20px 12px !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide-overview > .epantry-guide-metric {
          border: 0 !important;
          border-left: 1px solid rgba(23,63,53,.25) !important;
          padding: 3px 10px 2px clamp(10px, 1.5vw, 22px) !important;
        }
        .epantry-recipe-detail .epantry-guide-metric p:first-child {
          color: #586D5C !important;
          font-size: 13px !important;
          font-weight: 700 !important;
          letter-spacing: .055em !important;
        }
        .epantry-recipe-detail .epantry-guide-metric p:last-child {
          margin-top: 9px !important;
          color: var(--rd-forest) !important;
          font-size: clamp(17px, 1.7vw, 23px) !important;
          font-weight: 600 !important;
          line-height: 1.25 !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion {
          border: 0 !important;
          border-bottom: 1px solid rgba(23,63,53,.2) !important;
          background: #FCFCF9 !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > summary {
          display: flex;
          align-items: center;
          gap: 14px;
          min-height: 82px;
          padding: 18px clamp(18px, 3vw, 46px) !important;
          background: #FCFCF9 !important;
          border-left: 0 !important;
          transition: background-color .2s ease;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion:first-of-type > summary::before {
          content: '01';
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion:nth-of-type(2) > summary::before {
          content: '02';
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > summary::before {
          flex: none;
          display: grid;
          place-items: center;
          width: 34px;
          height: 34px;
          border: 1px solid #CAD7CB;
          border-radius: 50%;
          background: #E7EEE5;
          color: #173F35;
          font-size: 13px;
          font-weight: 700;
          letter-spacing: 0;
          font-variant-numeric: tabular-nums;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > summary:hover,
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion[open] > summary {
          background: #E8F0E7 !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > summary span:first-child {
          flex: 1;
          color: #173F35 !important;
          font-size: clamp(17px, 1.7vw, 21px) !important;
          font-weight: 600 !important;
          line-height: 1.35 !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > div {
          padding: clamp(18px, 2.4vw, 32px) clamp(18px, 3vw, 46px) !important;
          background: #F3F5EE !important;
          border-top: 1px solid rgba(23,63,53,.18) !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion ol li {
          padding: 18px 0 !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion ol li > div:first-child {
          border: 1px solid #AFC3B0 !important;
          background: #DFEADD !important;
          color: #173F35 !important;
          border-radius: 50% !important;
        }
        @media (min-width: 1440px) {
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div {
            min-height: 118px;
          }
        }
        @media (max-width: 639px) {
          .epantry-recipe-detail .epantry-prep-list-heading h3 {
            font-size: 22px;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients-body .epantry-recipe-servings {
            padding: 12px !important;
            gap: 8px;
          }
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div {
            padding: 14px 8px !important;
          }
          .epantry-recipe-detail .epantry-recipe-guide-overview {
            padding: 20px 18px !important;
            gap: 18px 12px !important;
          }
          .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > summary {
            min-height: 70px;
            padding: 16px 18px !important;
          }
          .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > div {
            padding: 18px !important;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div,
          .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > summary {
            transition: none !important;
          }
        }
        /* PHASE 3: Targeted two-column refresh. Senior reference palette:
           porcelain + peach for preparation; blue + lavender for guide.
           The existing sage editorial side rails and global UI stay intact. */
        .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-body {
          display: flex !important;
          flex-direction: column !important;
          min-height: 0 !important;
          height: 100% !important;
          box-sizing: border-box;
          overflow: hidden !important;
          padding-bottom: 0 !important;
          background: #FFF9F5 !important;
        }
        .epantry-recipe-detail .epantry-prep-list-heading {
          flex: none;
          align-items: center;
          padding-bottom: 15px !important;
          border-bottom: 1px solid #DFBCAC !important;
        }
        .epantry-recipe-detail .epantry-prep-list-heading p {
          color: #98583F !important;
        }
        .epantry-recipe-detail .epantry-prep-list-heading h3 {
          color: #173F35 !important;
        }
        .epantry-recipe-detail .epantry-prep-list-heading > span {
          color: #785C52 !important;
        }
        /* Servings remains OUTSIDE the scroll area on all screen sizes. */
        .epantry-recipe-detail .epantry-recipe-ingredients-body > .epantry-recipe-servings {
          flex: none !important;
          margin-top: 16px !important;
          margin-bottom: 0 !important;
          min-height: 74px;
          border: 0 !important;
          border-left: 4px solid #C86C42 !important;
          border-radius: 7px !important;
          background: #FFE0CF !important;
          padding: 12px clamp(13px,1.6vw,22px) !important;
        }
        .epantry-recipe-detail .epantry-recipe-servings > div:last-child {
          background: #FFFCF9 !important;
          border: 1px solid #E3AE96 !important;
          border-radius: 7px !important;
        }
        .epantry-recipe-detail .epantry-recipe-servings > div:last-child button:hover {
          background: #FFE9DD !important;
        }
        .epantry-recipe-detail .epantry-prep-scroll {
          min-height: 0;
          min-width: 0;
          flex: 1 1 auto;
          overflow-x: hidden;
          overflow-y: auto;
          scrollbar-width: thin;
          scrollbar-color: #C58D74 #FFF0E7;
          scrollbar-gutter: stable;
          -webkit-overflow-scrolling: touch;
          overscroll-behavior-y: auto;
          scroll-padding-block: 15px;
          margin: 14px -8px 0 0;
          padding: 0 8px 30px 0;
        }
        .epantry-recipe-detail .epantry-prep-scroll::-webkit-scrollbar { width: 9px; }
        .epantry-recipe-detail .epantry-prep-scroll::-webkit-scrollbar-track { background: #FFF0E7; }
        .epantry-recipe-detail .epantry-prep-scroll::-webkit-scrollbar-thumb {
          background: #C58D74;
          border: 2px solid #FFF0E7;
          border-radius: 999px;
        }
        .epantry-recipe-detail .epantry-prep-scroll:focus-visible {
          outline: 2px solid #C86C42;
          outline-offset: -2px;
        }
        .epantry-recipe-detail .epantry-prep-scroll > .epantry-recipe-ingredient-list {
          display: block;
          flex: none !important;
          margin-top: 16px !important;
          border: 0 !important;
          border-top: 1px solid #E8CABB !important;
          border-radius: 0 !important;
          background: transparent !important;
          overflow: visible !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div {
          min-height: 0 !important;
          border-bottom: 1px solid #EBD6CD !important;
          padding: 15px clamp(7px,1.3vw,19px) !important;
          background: #FFFCF9 !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div:nth-child(even) {
          background: #FFF1E8 !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div:hover {
          background: #FFE8DB !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div > div:first-child {
          background: #F6D5C3 !important;
          color: #75412F !important;
          border: 1px solid #EBC0AB !important;
          border-radius: 7px !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div > div:last-child > span {
          background: #F5E9DF !important;
          color: #173F35 !important;
        }
        .epantry-recipe-detail .epantry-prep-scroll > .epantry-recipe-checkout-note,
        .epantry-recipe-detail .epantry-prep-scroll > .epantry-recipe-access-note {
          border-top: 1px solid #E8CABB !important;
        }
        /* Right-side recipe guide: shared accordion treatment from 01 to 06;
           Food Intelligence content is still supplied by the existing portals. */
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] {
          background: #F8FAFD !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide-overview {
          background: #DDEEFF !important;
          border-top: 3px solid #8473BA !important;
          border-bottom: 1px solid #BBCFE5 !important;
          padding: clamp(19px,2.5vw,30px) clamp(18px,3vw,46px) !important;
          gap: 16px 10px !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide-overview > .epantry-guide-metric {
          border-left: 2px solid #8473BA !important;
        }
        .epantry-recipe-detail .epantry-guide-metric p:first-child { color: #4B5873 !important; }
        .epantry-recipe-detail .epantry-guide-metric p:last-child { color: #173F35 !important; }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion,
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details,
        .epantry-recipe-detail .epantry-intelligence-fallback {
          margin: 0 !important;
          border: 0 !important;
          border-bottom: 1px solid #C9C5DD !important;
          border-radius: 0 !important;
          background: #F8FAFD !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > summary,
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary,
        .epantry-recipe-detail .epantry-intelligence-fallback > summary {
          display: flex !important;
          align-items: center !important;
          justify-content: flex-start !important;
          gap: 14px !important;
          min-height: 72px !important;
          padding: 17px clamp(18px,3vw,46px) !important;
          border: 0 !important;
          border-left: 3px solid transparent !important;
          border-radius: 0 !important;
          background: #E9E1FF !important;
          background-image: none !important;
          transition: background-color .2s ease, border-color .2s ease;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > summary:hover,
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion[open] > summary,
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary:hover,
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details[open] > summary,
        .epantry-recipe-detail .epantry-intelligence-fallback > summary:hover,
        .epantry-recipe-detail .epantry-intelligence-fallback[open] > summary {
          border-left-color: #8473BA !important;
          background: #DDD2FA !important;
          background-image: none !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > summary span:first-child,
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary span:first-child,
        .epantry-recipe-detail .epantry-intelligence-fallback > summary span:first-child {
          flex: 1 1 auto !important;
          font-family: inherit !important;
          color: #173F35 !important;
          font-size: clamp(16px,1.4vw,19px) !important;
          font-weight: 600 !important;
          line-height: 1.4 !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion:nth-of-type(1) { --rd-guide-index: '01'; }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion:nth-of-type(2) { --rd-guide-index: '02'; }
        .epantry-recipe-detail #recipe-nutrition-intelligence-slot { --rd-guide-index: '03'; }
        .epantry-recipe-detail #recipe-allergen-intelligence-slot { --rd-guide-index: '04'; }
        .epantry-recipe-detail #recipe-dietary-intelligence-slot { --rd-guide-index: '05'; }
        .epantry-recipe-detail #recipe-lineage-intelligence-slot { --rd-guide-index: '06'; }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > summary::before,
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary::before,
        .epantry-recipe-detail .epantry-intelligence-fallback > summary::before {
          content: var(--rd-guide-index, '') !important;
          display: grid !important;
          place-items: center !important;
          flex: 0 0 36px !important;
          width: 36px !important;
          height: 36px !important;
          border: 1px solid #B9ACDE !important;
          border-radius: 8px !important;
          background: #F8F4FF !important;
          color: #564585 !important;
          font-size: 13px !important;
          font-weight: 700 !important;
          letter-spacing: .01em !important;
          font-variant-numeric: tabular-nums;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > div,
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > div,
        .epantry-recipe-detail .epantry-intelligence-fallback-content {
          padding: clamp(17px,2.4vw,29px) clamp(18px,3vw,46px) !important;
          border-top: 1px solid #D4CCE6 !important;
          background: #F8F7FC !important;
          background-image: none !important;
          color: #202421 !important;
          box-shadow: none !important;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence {
          background: #F8FAFD !important;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot {
          overflow: visible !important;
          background: #F8FAFD !important;
        }
        .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion ol li > div:first-child {
          border: 1px solid #B9ACDE !important;
          border-radius: 8px !important;
          background: #E9E1FF !important;
          color: #564585 !important;
        }
        @media (max-width: 639px) {
          .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-body {
            padding-bottom: 0 !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients-body > .epantry-recipe-servings {
            margin-top: 12px !important;
            min-height: 66px;
            padding: 11px !important;
          }
          .epantry-recipe-detail .epantry-prep-scroll { margin-top: 10px; }
          .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > summary,
          .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary,
          .epantry-recipe-detail .epantry-intelligence-fallback > summary {
            min-height: 65px !important;
            gap: 10px !important;
            padding: 14px 15px !important;
          }
          .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > summary::before,
          .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary::before,
          .epantry-recipe-detail .epantry-intelligence-fallback > summary::before {
            flex-basis: 31px !important;
            width: 31px !important;
            height: 31px !important;
          }
          .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > div,
          .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > div,
          .epantry-recipe-detail .epantry-intelligence-fallback-content {
            padding: 16px 15px !important;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div,
          .epantry-recipe-detail .epantry-recipe-guide [data-recipe-guide-scroll] > .epantry-guide-accordion > summary,
          .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary,
          .epantry-recipe-detail .epantry-intelligence-fallback > summary {
            transition: none !important;
          }
        }
      `}</style>

      <style>{`
        /* Recipe hero: fit the first desktop fold below the fixed/sticky header
           only. Let unusually long content grow naturally. */
        @media (min-width: 1024px) {
          .epantry-recipe-detail .epantry-recipe-hero-grid {
            --ep-recipe-fold: calc(100svh - 71px);
            min-height: var(--ep-recipe-fold) !important;
            grid-template-rows: minmax(var(--ep-recipe-fold), auto) !important;
          }
          .epantry-recipe-detail .epantry-recipe-photo {
            height: 100% !important;
            min-height: 0 !important;
            align-self: stretch;
          }
          .epantry-recipe-detail .epantry-recipe-photo > img {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            object-fit: cover;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info {
            min-height: 0 !important;
            align-self: stretch;
            padding-top: clamp(22px, 3.2vh, 38px) !important;
            padding-bottom: clamp(22px, 3.2vh, 38px) !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info h1 {
            margin-top: clamp(14px, 2vh, 22px) !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info > p:not(.recipe-edition-eyebrow) {
            margin-top: clamp(12px, 1.8vh, 20px) !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info .epantry-recipe-metrics {
            margin-top: clamp(20px, 3.4vh, 34px) !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info .epantry-recipe-metric {
            padding-top: clamp(10px, 1.45vh, 15px) !important;
            padding-bottom: clamp(10px, 1.45vh, 15px) !important;
          }
        }
      `}</style>

      <style>{`
        /* Requested recipe prep refinements; other sections remain unchanged. */
        @media (min-width: 1024px) {
          .epantry-recipe-detail .epantry-recipe-ingredients {
            height: 100svh !important;
            min-height: 100svh !important;
            max-height: 100svh !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-intro {
            max-height: 100svh !important;
            overflow: hidden !important;
          }
          .epantry-recipe-detail .epantry-recipe-cart-preview {
            display: flex !important;
            flex: 1 1 auto;
            align-items: center;
            justify-content: center;
            min-height: 0;
            width: 100%;
            overflow: hidden;
          }
          .epantry-recipe-detail .epantry-recipe-cart-preview > img {
            display: block;
            width: 100%;
            height: 100%;
            max-height: 100%;
            object-fit: contain;
            object-position: center;
          }
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div > .epantry-prep-index--white {
          background: #FFFFFF !important;
          color: #173F35 !important;
          border-color: #E3CABB !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div > .epantry-prep-index--clay {
          background: #C86C42 !important;
          color: #FFFFFF !important;
          border-color: #C86C42 !important;
        }
        /* OCT28: consistent chapter boundaries and native scroll chaining. */
        .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-intro,
        .epantry-recipe-detail .epantry-recipe-guide > .epantry-recipe-guide-intro {
          border-top: 4px solid #C86C42 !important;
        }
        .epantry-recipe-detail .epantry-prep-scroll {
          overscroll-behavior-y: auto !important;
          scroll-behavior: auto !important;
          touch-action: pan-y !important;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary > .epantry-unified-chevron,
        .epantry-recipe-detail .epantry-intelligence-fallback > summary > .epantry-unified-chevron,
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary > span:last-child {
          display: grid !important;
          place-items: center !important;
          width: 32px !important;
          height: 32px !important;
          flex: 0 0 32px !important;
          border: 1px solid #B9ACDE !important;
          border-radius: 999px !important;
          background: #FFFFFF !important;
        }
        .epantry-recipe-detail .epantry-recipe-intelligence-slot > details > summary > .epantry-unified-chevron > svg,
        .epantry-recipe-detail .epantry-intelligence-fallback > summary > .epantry-unified-chevron > svg {
          transform: none !important;
        }
        .epantry-recipe-detail .epantry-guide-accordion > summary::-webkit-details-marker,
        .epantry-recipe-detail .epantry-intelligence-fallback > summary::-webkit-details-marker {
          display: none;
        }
        /* Restore original Prep list layout; only alternating row colours vary. */
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div.epantry-prep-row--white {
          background: #FFFCF9 !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div.epantry-prep-row--clay {
          background: #EAB89C !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div.epantry-prep-row--white:hover {
          background: #FFF2E9 !important;
        }
        .epantry-recipe-detail .epantry-recipe-ingredient-list > div.epantry-prep-row--clay:hover {
          background: #E3AC8D !important;
        }
      `}</style>

      <style>{`
        /* Mobile-only: the preparation chapter scrolls naturally instead of
           trapping a full viewport of ingredients behind a nested scroller. */
        @media (max-width: 639px) {
          .epantry-recipe-detail .epantry-recipe-ingredients {
            height: auto !important;
            min-height: 0 !important;
            max-height: none !important;
            grid-template-rows: auto auto !important;
            overflow: visible !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-intro {
            height: auto !important;
            min-height: 0 !important;
            max-height: none !important;
            overflow: visible !important;
            gap: 10px !important;
            padding: 16px 16px 14px !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients h2 {
            margin-top: 8px !important;
            line-height: 1.16 !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients-intro > div:last-child {
            gap: 5px !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients-intro > div:last-child > span {
            padding: 3px 0 !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients-intro > div:last-child > :is(button, a) {
            min-height: 40px !important;
            padding-top: 8px !important;
            padding-bottom: 8px !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-body {
            height: auto !important;
            min-height: 0 !important;
            max-height: none !important;
            overflow: visible !important;
            padding: 14px 16px 16px !important;
          }
          .epantry-recipe-detail .epantry-prep-list-heading {
            padding-bottom: 10px !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredients-body > .epantry-recipe-servings {
            margin-top: 10px !important;
            min-height: 0 !important;
            padding: 9px 10px !important;
          }
          .epantry-recipe-detail .epantry-prep-scroll {
            flex: 0 0 auto !important;
            height: auto !important;
            min-height: 0 !important;
            max-height: none !important;
            overflow: visible !important;
            scrollbar-gutter: auto !important;
            margin: 8px 0 0 !important;
            padding: 0 0 8px !important;
          }
          .epantry-recipe-detail .epantry-prep-scroll > .epantry-recipe-ingredient-list {
            margin-top: 8px !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div {
            gap: 6px 9px !important;
            padding: 10px 8px !important;
          }
          /* Plain white ingredient rows on mobile, regardless of desktop's
             alternating clay/white pattern. Preserve the existing buttons. */
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div.epantry-prep-row--white,
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div.epantry-prep-row--clay,
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div:nth-child(even) {
            background: #FFFFFF !important;
          }
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div.epantry-prep-row--white:hover,
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div.epantry-prep-row--clay:hover,
          .epantry-recipe-detail .epantry-recipe-ingredient-list > div:hover {
            background: #F7F6F2 !important;
          }
          .epantry-recipe-detail .epantry-recipe-guide > .epantry-recipe-guide-intro {
            padding: 18px 16px !important;
          }
          .epantry-recipe-detail .epantry-recipe-guide > .epantry-recipe-guide-intro h2 {
            margin-top: 8px !important;
          }
          .epantry-recipe-detail .epantry-recipe-related {
            margin-top: 18px !important;
            padding: 18px 16px !important;
            row-gap: 22px !important;
          }
          .epantry-recipe-detail .epantry-recipe-related > section {
            padding: 18px 0 !important;
          }
        }
        /* PREP SCROLL CHAIN: the fixed-height chapter itself must not be a
           hidden-scroll ancestor. Only .epantry-prep-scroll is scrollable;
           at its top/bottom the browser can scroll the document normally. */
        @media (min-width: 640px) {
          .epantry-recipe-detail .epantry-recipe-ingredients,
          .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-body {
            overflow: clip !important;
            overscroll-behavior-y: auto !important;
          }
          .epantry-recipe-detail .epantry-prep-scroll {
            overflow-x: hidden !important;
            overflow-y: auto !important;
            overscroll-behavior-y: auto !important;
          }
        }
        @media (min-width: 1024px) {
          .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-recipe-ingredients-intro {
            overflow: clip !important;
          }
        }

        /* Explicit editorial overrides for the three user-selected panels. */
        .epantry-recipe-detail .epantry-hero-story { gap: 0 !important; padding-block: clamp(22px,3vw,45px) !important; }
        .epantry-recipe-detail .epantry-hero-story > .recipe-edition-eyebrow { font-size:12px !important; line-height:1.5 !important; letter-spacing:.12em; color:#A65D3C; margin-bottom:13px !important; }
        .epantry-recipe-detail .epantry-hero-story > h1,
        .epantry-recipe-detail .epantry-hero-story > div > h1 { transform:none !important; margin:0 !important; max-width:18ch; font-size:clamp(30px,3.45vw,54px) !important; line-height:1.13 !important; color:#173F35 !important; overflow-wrap:break-word; }
        .epantry-recipe-detail .epantry-hero-story .epantry-recipe-local-names { transform:none !important; margin:12px 0 0 !important; padding:10px 0 !important; border-top:1px solid #DCE0CF; border-bottom:1px solid #DCE0CF; line-height:1.4; }
        .epantry-recipe-detail .epantry-hero-story .epantry-recipe-local-names p { font-size:13px !important; line-height:1.45 !important; margin:0 !important; }
        .epantry-recipe-detail .epantry-hero-story .epantry-hero-description { transform:none !important; background:#F0EAE2; border-left:3px solid #C86C42; margin:16px 0 0 !important; padding:12px 14px; }
        .epantry-recipe-detail .epantry-hero-description > p { transform:none !important; margin:0 !important; font-size:14px !important; line-height:1.65 !important; letter-spacing:0 !important; font-weight:400 !important; color:#40544A !important; }
        .epantry-recipe-detail .epantry-hero-description .epantry-hero-description-label { font-size:11px !important; line-height:1.5 !important; color:#9A5639 !important; text-transform:uppercase; font-weight:750 !important; letter-spacing:.1em !important; margin-bottom:5px !important; }
        .epantry-recipe-detail .epantry-hero-story .epantry-recipe-metrics { transform:none !important; margin:17px 0 0 !important; gap:8px 14px !important; padding-top:12px; border-top:1px solid #C8D5C6; }
        .epantry-recipe-detail .epantry-hero-story .epantry-recipe-metric { border:0 !important; padding:4px 0 !important; }
        .epantry-recipe-detail .epantry-hero-story .epantry-recipe-metric p:first-child { font-size:11px !important; white-space:normal !important; }
        .epantry-recipe-detail .epantry-hero-story .epantry-recipe-metric p:last-child { font-size:14px !important; white-space:normal !important; overflow-wrap:anywhere; }
        /* Origin: one calm editorial band, without a decorative top accent. */
        .epantry-recipe-detail .epantry-origin-story {
          background:#E9EFE5 !important;
          border:0 !important;
          border-top:1px solid #D2DCD0 !important;
          border-bottom:1px solid #D2DCD0 !important;
          overflow:hidden;
        }
        .epantry-recipe-detail .epantry-origin-layout { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:0; align-items:stretch; }
        .epantry-recipe-detail .epantry-origin-layout--three { grid-template-columns:repeat(3,minmax(0,1fr)); }
        .epantry-recipe-detail .epantry-origin-layout > div {
          position:relative; min-width:0;
          padding:clamp(24px,2.3vw,36px) clamp(18px,2.6vw,40px);
          display:flex; flex-direction:column; align-items:flex-start; gap:7px;
          overflow-wrap:anywhere;
        }
        .epantry-recipe-detail .epantry-origin-layout > div + div::before {
          content:''; position:absolute; left:0; top:24px; bottom:24px; width:1px; background:#CCD8CA; pointer-events:none;
        }
        .epantry-recipe-detail .epantry-origin-story .epantry-story-kicker {
          font-size:12px; font-weight:700; letter-spacing:.09em; text-transform:uppercase;
          color:#A35A3B; line-height:1.5; margin:0 0 3px;
        }
        .epantry-recipe-detail .epantry-origin-lead { border-top:0 !important; background:#E3EBDF; }
        .epantry-recipe-detail .epantry-origin-lead h2 { font-size:clamp(25px,2.2vw,34px); line-height:1.17; font-weight:700; letter-spacing:-.035em; color:#173F35; margin:0; }
        .epantry-recipe-detail .epantry-origin-lead > p:last-child,
        .epantry-recipe-detail .epantry-origin-note { font-size:14px; line-height:1.55; color:#506458; margin:0; }
        .epantry-recipe-detail .epantry-origin-country-link {
          display:flex; align-items:center; gap:10px; max-width:100%; min-width:0;
          font-weight:700; font-size:clamp(20px,1.85vw,28px); line-height:1.25; color:#173F35;
          text-decoration:none; overflow-wrap:anywhere;
        }
        .epantry-recipe-detail .epantry-origin-country-link > span:nth-child(2) { min-width:0; }
        .epantry-recipe-detail .epantry-origin-country-link > svg { flex:none; color:#A35A3B; }
        .epantry-recipe-detail .epantry-origin-country-link:hover { color:#A35A3B; }
        .epantry-recipe-detail .epantry-origin-country-link:focus-visible { outline:2px solid #A35A3B; outline-offset:4px; }
        .epantry-recipe-detail .epantry-origin-flag { width:38px; height:38px; display:grid; place-items:center; background:#F7F6F2; border:1px solid #D3DDCE; border-radius:50%; flex-shrink:0; font-size:20px; }
        .epantry-recipe-detail .epantry-origin-extra h3 { font-size:clamp(19px,1.7vw,26px); line-height:1.3; font-weight:700; letter-spacing:-.02em; color:#173F35; margin:0; }
        .epantry-recipe-detail .epantry-origin-extra > p:not(.epantry-story-kicker) { font-size:15px; line-height:1.5; color:#30463B; margin:0; }
        .epantry-recipe-detail .epantry-origin-extra > h3 ~ p:last-child { color:#506458; }
        .epantry-recipe-detail .epantry-pantry-intro { border-bottom:1px solid #CBD5C8 !important; padding-bottom:16px !important; }
        .epantry-recipe-detail .epantry-pantry-intro h2 { font-size:clamp(26px,3vw,40px) !important; line-height:1.15 !important; max-width:17ch; margin:12px 0 6px !important; }
        .epantry-recipe-detail .epantry-pantry-subtitle { font-size:14px; font-weight:400; line-height:1.6; color:#50655A; max-width:38ch; margin:9px 0 0; }
        /* Small Grocery-style delivery / price section, not a new hero. */
        .epantry-recipe-detail .epantry-ready-market { border-top:3px solid #214E4A; background:#E8F2F1; padding:18px clamp(16px,3vw,32px); margin-top:22px; }
        .epantry-recipe-detail .epantry-ready-market-header { display:flex; align-items:center; gap:12px; padding-bottom:13px; border-bottom:1px solid #C7DCD8; }
        .epantry-recipe-detail .epantry-ready-market-icon { flex:none; width:38px; height:38px; display:grid; place-items:center; border-radius:9px; background:#CFE4E1; color:#174E49; }
        .epantry-recipe-detail .epantry-ready-market-header h2 { margin:0; color:#173F35; font-size:clamp(19px,2vw,24px); font-weight:700; line-height:1.3; }
        .epantry-recipe-detail .epantry-ready-market-header p { margin:3px 0 0; font-size:13px; color:#586E65; }
        .epantry-recipe-detail .epantry-ready-checker { display:grid; grid-template-columns:minmax(0,1fr) minmax(195px,.48fr); align-items:end; gap:14px; padding:14px 0; }
        .epantry-recipe-detail .epantry-ready-checker label { display:block; margin-bottom:7px; font-size:13px; font-weight:650; color:#173F35; }
        .epantry-recipe-detail .epantry-ready-input-row { display:flex; gap:8px; min-width:0; }
        .epantry-recipe-detail .epantry-ready-input-row input { min-width:0; flex:1; width:100%; padding:11px 13px; border:1px solid #A9C8C4; border-radius:9px; background:#FFF; font-size:15px; color:#202421; }
        .epantry-recipe-detail .epantry-ready-input-row input:focus-visible { outline:2px solid #C0DBD2; outline-offset:1px; border-color:#174E49; }
        .epantry-recipe-detail .epantry-ready-input-row button, .epantry-recipe-detail .epantry-ready-offer button { display:inline-flex; align-items:center; justify-content:center; gap:7px; border:0; border-radius:9px; background:#174E49; color:white; padding:11px 15px; min-height:44px; font-size:14px; font-weight:700; }
        .epantry-recipe-detail .epantry-ready-price-label { font-size:13px; color:#607269; }
        .epantry-recipe-detail .epantry-ready-price-value { display:block; color:#173F35; font-size:clamp(22px,2.5vw,29px); line-height:1.2; font-weight:750; }
        .epantry-recipe-detail .epantry-ready-status { font-size:13px; color:#465D53; line-height:1.5; padding:9px 11px; background:#FFFFFFB8; border-left:3px solid #2F856D; margin-bottom:10px; }
        .epantry-recipe-detail .epantry-ready-error { color:#9B2525; border-left-color:#C94D4D; }
.epantry-recipe-detail .epantry-ready-cart-result { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:14px; padding:13px 0 4px; border-top:1px solid #C7DCD8; }
.epantry-recipe-detail .epantry-ready-cart-message { display:flex; flex-direction:column; gap:4px; min-width:0; font-size:14px; color:#52655C; }
.epantry-recipe-detail .epantry-ready-cart-message strong { color:#173F35; font-weight:700; font-size:15px; }
.epantry-recipe-detail .epantry-ready-cart-actions { display:flex; align-items:center; gap:12px; flex-wrap:wrap; }
.epantry-recipe-detail .epantry-ready-cart-button { display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:44px; padding:11px 18px; border:0; border-radius:9px; background:#174E49; color:#fff; font-weight:700; cursor:pointer; }
.epantry-recipe-detail .epantry-ready-cart-button:hover:not(:disabled) { background:#103E38; }
.epantry-recipe-detail .epantry-ready-cart-button:disabled { opacity:.7; cursor:wait; }
.epantry-recipe-detail .epantry-ready-pack-count span { display:inline-flex; min-width:30px; justify-content:center; font-weight:700; color:#173F35; }
        .epantry-recipe-detail .epantry-ready-offer { display:flex; gap:12px; flex-wrap:wrap; justify-content:space-between; align-items:center; padding:10px 0; border-top:1px solid #C7DCD8; font-size:14px; }
        .epantry-recipe-detail .epantry-ready-offer strong { font-size:16px; color:#173F35; }
        .epantry-recipe-detail .epantry-ready-pack-count { display:inline-flex; gap:5px; align-items:center; margin:8px 0; }
        .epantry-recipe-detail .epantry-ready-pack-count button { min-width:35px; min-height:35px; background:white; border:1px solid #A9C8C4; border-radius:7px; }
        .epantry-recipe-detail .epantry-ready-pack-count input { width:55px; text-align:center; border:1px solid #A9C8C4; background:#fff; padding:6px; border-radius:7px; }
        @media (max-width:639px) {
          .epantry-recipe-detail .epantry-origin-layout,
          .epantry-recipe-detail .epantry-origin-layout--three { grid-template-columns:minmax(0,1fr); }
          .epantry-recipe-detail .epantry-origin-layout > div { padding:20px 18px; gap:6px; }
          .epantry-recipe-detail .epantry-origin-layout > div + div::before { left:18px; right:18px; top:0; bottom:auto; width:auto; height:1px; }
          .epantry-recipe-detail .epantry-origin-country-link { min-height:44px; }
          .epantry-recipe-detail .epantry-ready-checker { grid-template-columns:minmax(0,1fr); }
          .epantry-recipe-detail .epantry-ready-input-row { flex-wrap:wrap; }
          .epantry-recipe-detail .epantry-ready-input-row button { flex:1; }
          .epantry-recipe-detail .epantry-hero-story > div > h1 { font-size:34px !important; }
          .epantry-recipe-detail .epantry-recipe-ingredients > .epantry-pantry-intro { max-height:none !important; overflow:visible !important; }
        }
      `}</style>

      <style>{`
        /* Hero-only: two flat metric rows and expandable food facts. */
        .epantry-recipe-detail > .page-shell { padding-top: 0 !important; margin-top: 0 !important; }
        .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story .epantry-recipe-metrics {
          display: grid !important;
          grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
          gap: 0 12px !important;
          margin: 20px 0 0 !important;
          padding: 0 !important;
          background: transparent;
          border: 0;
          border-top: 1px solid #D5DDCF;
        }
        .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story .epantry-recipe-metric {
          min-width: 0;
          padding: 14px 0 !important;
          border: 0 !important;
          border-bottom: 1px solid #D5DDCF !important;
          text-align: left;
        }
        .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story .epantry-recipe-metric p:first-child {
          margin: 0 !important;
          font-size: 13px !important;
          line-height: 1.4 !important;
          letter-spacing: 0 !important;
          text-transform: none !important;
          color: #52675B !important;
        }
        .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story .epantry-recipe-metric p:last-child {
          margin: 6px 0 0 !important;
          font-size: 15px !important;
          line-height: 1.4 !important;
          overflow-wrap: anywhere;
          white-space: normal !important;
          color: #173F35 !important;
        }
        .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story .epantry-recipe-metric:nth-child(-n+3) p:last-child {
          font-size: 19px !important;
          font-variant-numeric: tabular-nums;
        }
        .epantry-recipe-detail .epantry-hero-story .ep-hero-food-facts {
          width: 100%;
          min-width: 0;
          margin-top: 14px;
          display: grid;
          gap: 5px;
        }
        .epantry-recipe-detail .ep-hero-food-facts > details {
          min-width: 0;
          background: #F7F6F2;
          border: 1px solid #D7DDCF;
          border-radius: 6px;
        }
        .epantry-recipe-detail .ep-hero-food-facts > details > summary {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          min-height: 44px;
          padding: 9px 12px;
          list-style: none;
          cursor: pointer;
          color: #173F35;
          background: #E9EDE2;
          border-radius: 5px;
          font-size: 15px;
          font-weight: 700;
        }
        .epantry-recipe-detail .ep-hero-food-facts > details > summary::-webkit-details-marker { display: none; }
        .epantry-recipe-detail .ep-hero-food-facts > details > summary svg { flex-shrink: 0; }
        .epantry-recipe-detail .ep-hero-food-facts > details[open] > summary {
          border-bottom: 1px solid #D7DDCF;
          border-radius: 5px 5px 0 0;
        }
        .epantry-recipe-detail .ep-hero-food-facts > details[open] > summary svg { transform: rotate(180deg); }
        .epantry-recipe-detail .ep-hero-facts-content {
          padding: 10px 12px;
          background: #F8EEE8;
          color: #26382D;
          font-size: 14px;
          line-height: 1.5;
          overflow-wrap: anywhere;
        }
        .epantry-recipe-detail .ep-hero-facts-content > p { margin: 0; }
        .epantry-recipe-detail .ep-hero-facts-content dl > div {
          display: grid;
          grid-template-columns: minmax(0, 1fr) minmax(0, auto);
          gap: 10px;
          padding: 7px 0;
          border-bottom: 1px solid #E4CFC2;
        }
        .epantry-recipe-detail .ep-hero-facts-content dl > div:last-child { border-bottom: 0; }
        .epantry-recipe-detail .ep-hero-facts-content dd { text-align: right; font-weight: 650; color: #173F35; }
        .epantry-recipe-detail .ep-hero-facts-note { margin: 0; text-align: right; font-size: 13px; color: #40544A; line-height: 1.5; }
        .epantry-recipe-detail .ep-hero-facts-source { margin-bottom: 6px; font-size: 13px; font-weight: 600; color: #40544A; }
        .epantry-recipe-detail .ep-hero-facts-content > p + dl { margin-top: 6px; }
        @media (min-width: 1024px) {
          .epantry-recipe-detail .epantry-recipe-desktop-info.epantry-hero-story {
            justify-content: flex-start !important;
            padding-block: clamp(18px, 2.5vh, 30px) !important;
          }
        }
        @media (max-width: 639px) {
          .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story { padding-inline: 16px !important; }
        }

        /* Desktop/tablet hero information only: lighter editorial hierarchy.
           Keep the mobile variant, media pane and existing overflow behavior. */
        @media (min-width: 640px) {
          .epantry-recipe-detail .epantry-recipe-desktop-info.ep-hero-right {
            min-width: 0;
            align-items: stretch !important;
            justify-content: flex-start !important;
            background: #F8F7F2 !important;
            padding: clamp(24px, 3vh, 36px) clamp(24px, 2.65vw, 46px) !important;
            gap: clamp(16px, 2.1vh, 24px) !important;
          }
          .epantry-recipe-detail .ep-hero-right > * { flex-shrink: 0; min-width: 0; }
          .epantry-recipe-detail .ep-hero-right-heading > .recipe-edition-eyebrow {
            margin: 0 0 12px !important;
            font-size: 13px !important;
            line-height: 1.5 !important;
            color: #A65D3C !important;
          }
          .epantry-recipe-detail .ep-hero-right-title {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 14px;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info.ep-hero-right .ep-hero-right-title > h1 {
            flex: 1 1 0;
            min-width: 0;
            max-width: none !important;
            margin: 0 !important;
            transform: none !important;
            font-size: clamp(30px, 2.65vw, 45px) !important;
            line-height: 1.13 !important;
            letter-spacing: -.04em !important;
            font-weight: 700 !important;
            text-wrap: wrap;
            overflow-wrap: anywhere;
            color: #173F35 !important;
          }
          .epantry-recipe-detail .ep-hero-diet-mark {
            --ep-diet-color: #16803D;
            display: grid;
            place-items: center;
            box-sizing: border-box;
            width: 26px;
            height: 26px;
            margin-top: 6px;
            flex: 0 0 26px;
            border: 2px solid var(--ep-diet-color);
            border-radius: 2px;
            background: #FFFFFF;
          }
          .epantry-recipe-detail .ep-hero-diet-mark--veg > span {
            width: 12px; height: 12px; border-radius: 50%; background: var(--ep-diet-color);
          }
          .epantry-recipe-detail .ep-hero-diet-mark--nonveg { --ep-diet-color: #9A4836; }
          .epantry-recipe-detail .ep-hero-diet-mark--nonveg > span {
            width: 0; height: 0; border-left: 7px solid transparent; border-right: 7px solid transparent;
            border-bottom: 13px solid var(--ep-diet-color);
          }
          .epantry-recipe-detail .ep-hero-right-metrics {
            display: grid;
            gap: 0;
            width: 100%;
            background: transparent;
            border: 0;
          }
          .epantry-recipe-detail .ep-hero-right-metrics dl,
          .epantry-recipe-detail .ep-hero-right-metrics dd { margin: 0; }
          .epantry-recipe-detail .ep-hero-right-metrics dt {
            font-size: 14px;
            font-weight: 600;
            line-height: 1.4;
            color: #52675B;
          }
          .epantry-recipe-detail .ep-hero-right-metrics dd {
            font-size: 16px;
            font-weight: 700;
            line-height: 1.4;
            color: #173F35;
            overflow-wrap: anywhere;
          }
          .epantry-recipe-detail .ep-hero-right-metric-row {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            column-gap: clamp(12px, 1.5vw, 24px);
            border-top: 1px solid #D5DDCF;
          }
          .epantry-recipe-detail .ep-hero-right-metric-row > div {
            min-width: 0;
            padding: 17px 0;
            text-align: left;
            display: flex;
            flex-direction: column;
            align-items: flex-start;
            gap: 6px;
          }
          .epantry-recipe-detail .ep-hero-right-time-row dd {
            font-size: clamp(20px, 1.6vw, 26px);
            font-variant-numeric: tabular-nums;
            letter-spacing: -.025em;
          }
          .epantry-recipe-detail .ep-hero-right-metric-row dd { text-transform: capitalize; max-width: 100%; }
          .epantry-recipe-detail .epantry-hero-story.ep-hero-right .ep-hero-food-facts {
            margin-top: 0;
            gap: 0;
            border-top: 1px solid #C9D5C7;
          }
          .epantry-recipe-detail .ep-hero-right .ep-hero-food-facts > details {
            border: 0;
            border-bottom: 1px solid #C9D5C7;
            border-radius: 0;
            background: transparent;
          }
          .epantry-recipe-detail .ep-hero-right .ep-hero-food-facts > details > summary {
            min-height: 45px;
            padding: 10px 4px;
            border-radius: 0;
            background: transparent;
            font-size: 16px;
          }
          .epantry-recipe-detail .ep-hero-right .ep-hero-food-facts > details > summary:hover,
          .epantry-recipe-detail .ep-hero-right .ep-hero-food-facts > details[open] > summary {
            background: #E8EEE3;
          }
          .epantry-recipe-detail .ep-hero-right .ep-hero-food-facts > details > summary:focus-visible {
            outline: 2px solid #A65D3C;
            outline-offset: -2px;
          }
          .epantry-recipe-detail .ep-hero-right .ep-hero-facts-content { background: #F8EEE8; padding: 12px 14px; }
          .epantry-recipe-detail .ep-hero-right .ep-hero-facts-note { margin-top: 0; }
          .epantry-recipe-detail .epantry-recipe-desktop-info.ep-hero-right > a:last-child { margin-top: 0 !important; }
        }
        /* Desktop hero: continuous editorial rhythm instead of auto-margin gaps.
           Spend extra room inside readable rows, not between disconnected groups. */
        @media (min-width: 1024px) {
          .epantry-recipe-detail .epantry-recipe-desktop-info.ep-hero-right {
            gap: clamp(24px, 3.2vh, 34px) !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info.ep-hero-right > .ep-hero-right-metrics,
          .epantry-recipe-detail .epantry-recipe-desktop-info.ep-hero-right > .ep-hero-food-facts {
            margin-top: 0 !important;
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info.ep-hero-right > .ep-hero-right-metrics {
            flex-grow: .35;
            grid-auto-rows: minmax(min-content, 1fr);
          }
          .epantry-recipe-detail .epantry-recipe-desktop-info.ep-hero-right > .ep-hero-food-facts {
            flex-grow: .4;
            align-content: stretch;
          }
          .epantry-recipe-detail .ep-hero-right .ep-hero-right-metric-row {
            border-top-color: #E1E3D9;
          }
          .epantry-recipe-detail .ep-hero-right .ep-hero-right-metric-row > div {
            padding-block: clamp(19px, 3vh, 30px);
            justify-content: center;
            gap: 8px;
          }
          .epantry-recipe-detail .epantry-hero-story.ep-hero-right .ep-hero-food-facts,
          .epantry-recipe-detail .ep-hero-right .ep-hero-food-facts > details {
            border-color: #E1E3D9;
          }
          .epantry-recipe-detail .ep-hero-right .ep-hero-food-facts > details > summary {
            min-height: clamp(48px, 7vh, 70px);
            padding-block: 12px;
          }
          .epantry-recipe-detail .ep-hero-right .ep-hero-food-facts > details:not([open]) > summary {
            height: 100%;
            box-sizing: border-box;
          }
          .epantry-recipe-detail .ep-hero-right .ep-hero-food-facts > details[open] > summary {
            border-bottom-color: #E1E3D9;
          }
        }
      `}</style>

      <style>{`
        /* 01 / Full-width prep chapter. Keep the existing pantry and cart actions,
           desktop list scrolling and mobile document scrolling. */
        .epantry-recipe-detail #recipe-ingredients-section {
          --prep-gutter: clamp(18px, 3.2vw, 52px);
          display: flex !important;
          flex-direction: column !important;
          width: 100%;
          height: auto !important;
          min-height: 0 !important;
          max-height: none !important;
          padding: 0 !important;
          overflow: visible !important;
          background: #F8F6F1 !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section > .epantry-pantry-intro {
          display: flex !important;
          flex-direction: row !important;
          flex-wrap: wrap;
          align-items: center !important;
          justify-content: space-between !important;
          gap: 16px 28px !important;
          height: auto !important;
          min-height: 0 !important;
          max-height: none !important;
          padding: 24px var(--prep-gutter) !important;
          border: 0 !important;
          border-bottom: 1px solid #E2C8B8 !important;
          background: #F2DED1 !important;
          overflow: visible !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section > .epantry-pantry-intro > div:first-child {
          flex: 1 1 340px;
          min-width: 0;
          width: auto;
          max-width: none;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-pantry-intro h2 {
          max-width: none !important;
          font-size: clamp(26px, 2.5vw, 38px) !important;
          margin: 8px 0 4px !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-pantry-subtitle {
          max-width: 66ch;
          margin: 5px 0 0;
          font-size: 15px;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-intro-actions {
          display: flex;
          flex: 0 1 auto;
          flex-direction: row !important;
          flex-wrap: wrap;
          align-items: center !important;
          width: auto !important;
          gap: 8px !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-intro-actions:empty { display: none; }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-intro-actions > :is(button,a) {
          width: auto !important;
          min-height: 44px !important;
          border-radius: 6px !important;
          white-space: normal;
        }
        .epantry-recipe-detail #recipe-ingredients-section > .epantry-pantry-intro > .epantry-recipe-cart-preview {
          flex: 0 0 220px;
          flex-direction: column !important;
          align-items: center !important;
          width: 220px;
          max-width: 100%;
          gap: 5px !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-recipe-cart-preview .ep-trolley-stage { width: min(100%, 220px); }
        .epantry-recipe-detail #recipe-ingredients-section > :not(.epantry-pantry-intro):not(.epantry-recipe-ingredients-body) {
          margin: 16px var(--prep-gutter) 0 !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section > .epantry-recipe-ingredients-body {
          display: flex !important;
          flex: none !important;
          height: auto !important;
          min-height: 0 !important;
          max-height: none !important;
          overflow: visible !important;
          margin: 0 !important;
          padding: 22px var(--prep-gutter) 28px !important;
          background: #FAF8F4 !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-list-heading {
          border: 0 !important;
          padding: 0 !important;
          gap: 8px 16px;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-list-heading h3 {
          margin: 0 !important;
          font-size: clamp(22px, 2vw, 29px);
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-list-heading > span { padding: 0; color: #506458 !important; }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-recipe-ingredients-body > .epantry-recipe-servings {
          min-height: 0 !important;
          margin: 14px 0 0 !important;
          padding: 10px 16px !important;
          border: 0 !important;
          border-radius: 6px !important;
          background: #F5E7DE !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-recipe-servings > div:last-child { border-color: #D9B9A6 !important; }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-scroll {
          flex: none !important;
          height: auto !important;
          min-height: 0 !important;
          max-height: 65svh;
          margin: 12px 0 0 !important;
          padding: 0 0 8px !important;
          scrollbar-gutter: stable;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-recipe-access-note {
          padding: 12px 8px !important;
          margin: 0 0 10px !important;
          border: 0 !important;
          text-align: center;
          font-weight: 500 !important;
          color: #506458 !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-recipe-ingredient-list {
          display: block !important;
          grid-template-columns: none !important;
          margin: 0 !important;
          border: 0 !important;
          border-top: 1px solid #D9DCD2 !important;
          background: transparent !important;
          border-radius: 0 !important;
          overflow: visible !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-recipe-ingredient-list > .epantry-prep-row {
          display: grid !important;
          grid-template-columns: 28px minmax(0, 1fr) minmax(0, auto) !important;
          align-items: center !important;
          align-content: center;
          min-height: 80px !important;
          gap: 12px 18px !important;
          padding: 10px 16px !important;
          border: 0 !important;
          border-bottom: 1px solid #E1E3DA !important;
          border-radius: 0 !important;
          background: #FCFBF8 !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-recipe-ingredient-list > .epantry-prep-row:hover { background: #F0F2EA !important; }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-row > div:first-child {
          width: 28px;
          height: 28px;
          background: transparent !important;
          border: 0 !important;
          color: #68776A !important;
          font-variant-numeric: tabular-nums;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-identity {
          display: grid;
          grid-template-columns: 56px minmax(0, 1fr);
          align-items: center;
          gap: 14px;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-photo {
          width: 56px;
          height: 56px;
          border-radius: 6px;
          background: #FFFFFF;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-name { overflow-wrap: anywhere; }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-name-line { gap: 5px 10px; }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-name h3 { margin: 0; font-size: 16px !important; color: #173F35 !important; }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-name > p { margin: 3px 0 0; line-height: 1.4; }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-row > .epantry-prep-actions {
          display: grid;
          grid-template-columns: minmax(92px, max-content) 108px 108px;
          grid-column: 3 !important;
          justify-self: end !important;
          align-items: center;
          justify-content: end !important;
          gap: 8px !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-amount { display: flex; flex-direction: column-reverse; align-items: flex-end; gap: 4px; padding-right: 10px; }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-quantity { padding: 0 !important; background: transparent !important; color: #173F35; font-size: 16px; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-actions > button { width: 100%; min-width: 0 !important; min-height: 42px !important; padding: 8px 10px !important; white-space: nowrap; }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-row > .epantry-prep-actions > button {
          border-radius: 6px !important;
          font-weight: 600 !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-row > .epantry-prep-actions > .epantry-prep-want:not(:disabled) {
          background: #F5E5DA !important;
          border-color: #DAB5A0 !important;
          color: #854B32 !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-row > .epantry-prep-actions > .epantry-prep-want:not(:disabled):hover {
          background: #EFDBCD !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-row > .epantry-prep-match {
          grid-column: 2 / -1 !important;
          justify-self: stretch !important;
          width: 100%;
          min-width: 0;
          box-sizing: border-box;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-recipe-ingredient-list > [role='alert'] { display: flex !important; flex-wrap: wrap; min-height: 0 !important; }
        @media (max-width: 820px) {
          .epantry-recipe-detail #recipe-ingredients-section .epantry-recipe-ingredient-list > .epantry-prep-row {
            grid-template-columns: 23px minmax(0, 1fr) !important;
            gap: 8px 10px !important;
            padding: 12px 8px !important;
          }
          .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-row > div:first-child { width: 23px; height: 23px; }
          .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-identity { grid-template-columns: 46px minmax(0, 1fr); gap: 10px; }
          .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-photo { width: 46px; height: 46px; }
          .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-row > .epantry-prep-actions {
            grid-column: 2 !important;
            grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr);
            width: 100%;
            justify-self: stretch !important;
            gap: 6px !important;
          }
          .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-amount { align-items: flex-start; padding-right: 0; min-width: 0; }
          .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-quantity { font-size: 14px; white-space: normal; overflow-wrap: anywhere; }
          .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-actions > button { padding: 7px 4px !important; font-size: 13px !important; min-height: 44px !important; gap: 4px; white-space: normal; }
          .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-actions > button > svg { flex-shrink: 0; }
        }
        @media (max-width: 639px) {
          .epantry-recipe-detail #recipe-ingredients-section { --prep-gutter: 14px; }
          .epantry-recipe-detail #recipe-ingredients-section > .epantry-pantry-intro { padding: 18px var(--prep-gutter) !important; gap: 10px !important; }
          .epantry-recipe-detail #recipe-ingredients-section > .epantry-pantry-intro > div:first-child { flex-basis: 100%; }
          .epantry-recipe-detail #recipe-ingredients-section > .epantry-recipe-ingredients-body { padding: 16px var(--prep-gutter) 20px !important; }
          .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-scroll { max-height: none !important; overflow: visible !important; scrollbar-gutter: auto; }
          .epantry-recipe-detail #recipe-ingredients-section .epantry-recipe-ingredients-body > .epantry-recipe-servings { padding: 9px 10px !important; }
          .epantry-recipe-detail #recipe-ingredients-section .epantry-recipe-servings > div:first-child p:last-child { font-size: 13px !important; }
        }

        /* 02 / Cooking steps: a single, full-width disclosure in normal page flow. */
        .epantry-recipe-detail .epantry-recipe-cooking {
          --cooking-gutter: var(--preparation-gutter);
          width: 100%;
          min-width: 0;
          margin: 0;
          background: #F6F4EE;
          border-block: 1px solid #DCC4B5;
        }
        .epantry-recipe-detail .epantry-cooking-disclosure { margin: 0; }
        .epantry-recipe-detail .epantry-cooking-summary {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 20px;
          padding: 20px var(--preparation-gutter);
          background: #F2DED1;
          color: #173F35;
          cursor: pointer;
          list-style: none;
          transition: background-color .18s ease;
        }
        .epantry-recipe-detail .epantry-cooking-summary::-webkit-details-marker { display: none; }
        .epantry-recipe-detail .epantry-cooking-summary::marker { content: ''; }
        .epantry-recipe-detail .epantry-cooking-summary:hover { background: #EED6C7; }
        .epantry-recipe-detail .epantry-cooking-summary:focus-visible { outline: 2px solid #173F35; outline-offset: -4px; }
        .epantry-recipe-detail .epantry-cooking-heading { display: grid; min-width: 0; gap: 5px; }
        .epantry-recipe-detail .epantry-cooking-eyebrow {
          color: #86523A;
          font-size: 13px;
          line-height: 1.4;
          font-weight: 650;
          letter-spacing: .045em;
          text-transform: uppercase;
        }
        .epantry-recipe-detail .epantry-cooking-title {
          color: #173F35;
          font-size: clamp(21px, 2vw, 28px);
          font-weight: 700;
          line-height: 1.2;
          letter-spacing: -.025em;
        }
        .epantry-recipe-detail .epantry-cooking-summary-end { display: flex; align-items: center; flex-shrink: 0; gap: 16px; }
        .epantry-recipe-detail .epantry-cooking-count { font-size: 15px; color: #754D39; font-weight: 600; white-space: nowrap; }
        .epantry-recipe-detail .epantry-cooking-chevron {
          display: grid;
          place-items: center;
          width: 40px;
          height: 40px;
          border: 1px solid #D7B6A3;
          border-radius: 50%;
          background: #FCF7F3;
          flex-shrink: 0;
        }
        .epantry-recipe-detail .epantry-cooking-chevron svg { transition: transform .18s ease; }
        .epantry-recipe-detail .epantry-cooking-disclosure[open] > summary .epantry-cooking-chevron svg { transform: rotate(180deg); }
        .epantry-recipe-detail .epantry-cooking-body {
          padding: 6px var(--cooking-gutter) 14px;
          background: #FCFBF8;
          border-top: 1px solid #E5D4C8;
        }
        .epantry-recipe-detail .epantry-cooking-list { margin: 0; padding: 0; list-style: none; }
        .epantry-recipe-detail .epantry-cooking-row {
          display: grid;
          grid-template-columns: 44px minmax(0, 1fr) minmax(0, auto);
          align-items: start;
          column-gap: 20px;
          row-gap: 8px;
          padding: 22px 0;
          border-bottom: 1px solid #E5E2DA;
        }
        .epantry-recipe-detail .epantry-cooking-row:last-child { border-bottom: 0; }
        .epantry-recipe-detail .epantry-cooking-number {
          display: grid;
          place-items: center;
          min-height: 40px;
          width: 44px;
          border-radius: 6px;
          background: #F2DED1;
          color: #754D39;
          font-size: 16px;
          font-weight: 700;
          font-variant-numeric: tabular-nums;
        }
        .epantry-recipe-detail .epantry-cooking-instruction {
          margin: 0;
          padding-top: 7px;
          color: #263D33;
          font-size: 16px;
          line-height: 1.6;
          font-weight: 500;
          min-width: 0;
          overflow-wrap: anywhere;
        }
        .epantry-recipe-detail .epantry-cooking-metadata { display: flex; align-items: center; flex-wrap: wrap; justify-content: flex-end; gap: 8px; padding-top: 5px; }
        .epantry-recipe-detail .epantry-cooking-metadata > span { padding: 5px 10px; border-radius: 4px; font-size: 13px; line-height: 1.5; font-weight: 650; }
        .epantry-recipe-detail .epantry-cooking-timer { background: #F8EADC; color: #784421; }
        .epantry-recipe-detail .epantry-cooking-temperature { background: #F7E1DA; color: #8B3E32; }
        .epantry-recipe-detail .epantry-cooking-empty { padding: 20px 0; font-size: 15px; line-height: 1.6; color: #52635A; }
        @media (max-width: 767px) {
          .epantry-recipe-detail .epantry-recipe-cooking { --cooking-gutter: 18px; }
          .epantry-recipe-detail .epantry-cooking-summary { padding-block: 18px; gap: 12px; }
          .epantry-recipe-detail .epantry-cooking-summary-end { gap: 8px; }
          .epantry-recipe-detail .epantry-cooking-count { font-size: 13px; }
          .epantry-recipe-detail .epantry-cooking-chevron { width: 34px; height: 34px; }
          .epantry-recipe-detail .epantry-cooking-row { grid-template-columns: 34px minmax(0, 1fr); column-gap: 12px; padding: 16px 0; }
          .epantry-recipe-detail .epantry-cooking-number { width: 34px; min-height: 34px; font-size: 14px; }
          .epantry-recipe-detail .epantry-cooking-instruction { padding-top: 3px; font-size: 15px; }
          .epantry-recipe-detail .epantry-cooking-metadata { grid-column: 2; justify-content: flex-start; padding-top: 0; }
        }
        @media (prefers-reduced-motion: reduce) {
          .epantry-recipe-detail .epantry-cooking-summary,
          .epantry-recipe-detail .epantry-cooking-chevron svg { transition: none; }
        }

        /* Recipe provenance + preparation: a compact cultural masthead,
           followed by stable, full-width disclosures on the page surface. */
        .epantry-recipe-detail .epantry-origin-story,
        .epantry-recipe-detail .epantry-preparation-group {
          --chapter-gutter: clamp(18px, 4vw, 64px);
          width: 100% !important;
          margin: 0 !important;
          border: 0 !important;
          border-radius: 0 !important;
          box-shadow: none !important;
          box-sizing: border-box;
        }
        .epantry-recipe-detail .epantry-origin-story {
          background: #EDF1E8 !important;
          padding: 0 !important;
        }
        .epantry-recipe-detail .epantry-origin-layout {
          grid-template-columns: minmax(0, .72fr) minmax(0, 1.28fr);
          gap: 0;
          align-items: stretch;
        }
        .epantry-recipe-detail .epantry-origin-layout--three {
          grid-template-columns: minmax(0, .82fr) minmax(0, .97fr) minmax(0, 1.21fr);
        }
        .epantry-recipe-detail .epantry-origin-layout > div {
          padding: clamp(20px, 2vw, 30px) clamp(20px, 2.7vw, 44px);
          justify-content: center;
          gap: 5px;
        }
        .epantry-recipe-detail .epantry-origin-layout > div + div::before { content: none; }
        .epantry-recipe-detail .epantry-origin-layout > .epantry-origin-lead {
          background: transparent;
          padding-inline-start: var(--chapter-gutter);
        }
        .epantry-recipe-detail .epantry-origin-story .epantry-story-kicker {
          color: #98553A; font-size: 12px; letter-spacing: .07em;
          line-height: 1.4; margin: 0 0 4px;
        }
        .epantry-recipe-detail .epantry-origin-lead .epantry-story-kicker { color: #98553A; }
        .epantry-recipe-detail .epantry-origin-lead h2 {
          color: #173F35; font-size: clamp(24px, 2.05vw, 32px);
          line-height: 1.16; letter-spacing: -.035em; margin: 0;
        }
        .epantry-recipe-detail .epantry-origin-country-link {
          font-size: clamp(22px, 1.85vw, 29px); line-height: 1.2; gap: 10px;
          min-height: 44px;
        }
        .epantry-recipe-detail .epantry-origin-flag {
          width: 42px; height: 42px; font-size: 23px;
          background: #FAF8F4; border: 1px solid #D0DACB;
        }
        .epantry-recipe-detail .epantry-origin-note { font-size: 14px; }
        .epantry-recipe-detail .epantry-origin-layout > .epantry-origin-extra {
          padding-inline-end: var(--chapter-gutter);
        }
        .epantry-recipe-detail .epantry-origin-extra h3 {
          font-size: clamp(19px, 1.55vw, 24px); line-height: 1.28;
        }
        .epantry-recipe-detail .epantry-origin-extra > p:not(.epantry-story-kicker) {
          font-size: 14px; line-height: 1.5;
        }
        .epantry-recipe-detail .epantry-preparation-group {
          --preparation-gutter: var(--chapter-gutter);
          padding: 20px var(--chapter-gutter) 24px;
          background: #F7F6F2 !important;
          display: flex !important;
          flex-direction: column !important;
          gap: 0 !important;
          overflow: visible !important;
        }
        .epantry-recipe-detail .epantry-preparation-group > .epantry-prep-disclosure,
        .epantry-recipe-detail .epantry-preparation-group > .epantry-recipe-cooking {
          width: 100%; min-width: 0; margin: 0 !important;
          border: 0; border-radius: 0; background: transparent;
        }
        .epantry-recipe-detail .epantry-preparation-group > .epantry-prep-disclosure { border-top: 1px solid #D6DBD0; }
        .epantry-recipe-detail .epantry-preparation-group > .epantry-recipe-cooking { border-block: 1px solid #D6DBD0; }
        .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-disclosure > .epantry-cooking-summary {
          position: relative;
          display: flex;
          min-height: 78px; box-sizing: border-box;
          padding: 14px 12px 14px 0;
          gap: 18px; background: transparent; border: 0; border-radius: 0;
          transition: background-color .18s ease;
        }
        .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-disclosure > .epantry-cooking-summary:hover,
        .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-disclosure[open] > .epantry-cooking-summary {
          background: #E8EEE3;
        }
        .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-disclosure[open] > .epantry-cooking-summary::after {
          content: ''; position: absolute; left: 0; top: 14px; bottom: 14px;
          width: 3px; background: #C86C42; pointer-events: none;
        }
        .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-heading {
          display: flex; align-items: center; gap: 12px; min-width: 0; overflow-wrap: anywhere;
        }
        .epantry-recipe-detail .epantry-preparation-group .epantry-chapter-icon {
          display: grid; place-items: center; width: 42px; height: 42px; flex: 0 0 42px;
          color: #A35A3B; background: transparent; border: 0; border-radius: 0;
        }
        .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-eyebrow {
          display: inline-flex; align-items: center; flex: none; color: #98553A;
          width: auto; height: auto; background: transparent; border-radius: 0;
          font-size: 13px; font-weight: 700; font-variant-numeric: tabular-nums;
        }
        .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-title {
          color: #173F35; font-size: clamp(20px, 1.75vw, 27px);
          font-weight: 700; letter-spacing: -.025em; line-height: 1.22;
        }
        .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-summary-end { gap: 16px; }
        .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-count {
          color: #52675B; font-size: 14px; font-weight: 600;
          white-space: normal; text-align: right; font-variant-numeric: tabular-nums;
        }
        .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-chevron {
          width: 38px; height: 38px; border: 1px solid #B8C9BA;
          color: #173F35; background: transparent; border-radius: 50%;
          transition: background-color .18s ease, color .18s ease;
        }
        .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-disclosure > .epantry-cooking-summary:hover .epantry-cooking-chevron,
        .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-disclosure[open] > .epantry-cooking-summary .epantry-cooking-chevron {
          background: #173F35; color: #FFFFFF; border-color: #173F35;
        }
        .epantry-recipe-detail .epantry-preparation-group .epantry-prep-disclosure:not([open]) > #recipe-ingredients-section { display: none !important; }
        .epantry-recipe-detail .epantry-prep-disclosure > #recipe-ingredients-section {
          --prep-gutter: 0px;
          border: 0 !important; border-radius: 0 !important;
          box-shadow: none !important; background: transparent !important;
          margin: 0 !important;
        }
        .epantry-recipe-detail .epantry-prep-disclosure > #recipe-ingredients-section > .epantry-pantry-intro {
          background: transparent !important;
          padding: 16px 0 12px !important; border: 0 !important;
          border-radius: 0 !important;
        }
        .epantry-recipe-detail .epantry-prep-disclosure #recipe-ingredients-section .epantry-pantry-subtitle { margin: 0; }
        .epantry-recipe-detail .epantry-prep-disclosure > #recipe-ingredients-section > .epantry-recipe-ingredients-body {
          background: transparent !important; border: 0 !important;
          border-radius: 0 !important; box-shadow: none !important;
          padding: 10px 0 24px !important;
        }
        .epantry-recipe-detail .epantry-prep-disclosure #recipe-ingredients-section .epantry-prep-list-heading > span { display: none; }
        .epantry-recipe-detail .epantry-prep-disclosure #recipe-ingredients-section .epantry-recipe-ingredients-body > .epantry-recipe-servings {
          background: #F1E5DC !important; border-radius: 4px !important;
          margin: 12px 0 0 !important;
        }
        .epantry-recipe-detail .epantry-prep-disclosure #recipe-ingredients-section .epantry-prep-scroll {
          scrollbar-color: #A9B9A9 #F7F6F2;
        }
        .epantry-recipe-detail .epantry-prep-disclosure #recipe-ingredients-section .epantry-prep-scroll::-webkit-scrollbar-track { background: #F7F6F2; }
        .epantry-recipe-detail .epantry-prep-disclosure #recipe-ingredients-section .epantry-prep-scroll::-webkit-scrollbar-thumb { background: #A9B9A9; border-color: #F7F6F2; }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-recipe-ingredient-list > .epantry-prep-group-heading {
          display: flex; align-items: center; justify-content: space-between;
          gap: 12px; margin: 0; padding: 12px 16px;
          border: 0; border-bottom: 1px solid #D6DBD0;
          background: #E5E7E1; color: #34463D;
          font-size: 14px; font-weight: 700; line-height: 1.4;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-recipe-ingredient-list > .epantry-prep-group-heading--remaining {
          background: #F7F6F2; color: #173F35; padding-top: 18px;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-group-heading > span:last-child {
          font-weight: 500; font-variant-numeric: tabular-nums;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-recipe-ingredient-list > .epantry-prep-row.epantry-prep-row--have {
          background: #EBECE8 !important; border-bottom-color: #D6D9D3 !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-recipe-ingredient-list > .epantry-prep-row.epantry-prep-row--have:hover {
          background: #E5E7E2 !important;
        }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-row--have .epantry-prep-photo img { filter: saturate(.55); }
        .epantry-recipe-detail #recipe-ingredients-section .epantry-prep-row--have .epantry-prep-have:not(:disabled) {
          background: #DCE2DA !important; color: #34463D !important; border-color: #BFC9BF !important;
        }
        .epantry-recipe-detail .epantry-preparation-group .epantry-recipe-cooking { --cooking-gutter: 0px; }
        .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-body {
          background: transparent; border: 0; padding: 4px 0 14px;
        }
        .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-number {
          background: #F1E5DC; color: #86523A; border-radius: 4px;
        }
        @media (max-width: 767px) {
          .epantry-recipe-detail .epantry-origin-layout,
          .epantry-recipe-detail .epantry-origin-layout--three { grid-template-columns: minmax(0, 1fr); }
          .epantry-recipe-detail .epantry-origin-layout > div { padding: 14px var(--chapter-gutter); gap: 4px; }
          .epantry-recipe-detail .epantry-origin-layout > .epantry-origin-lead { padding-block: 17px; }
          .epantry-recipe-detail .epantry-origin-layout > .epantry-origin-extra { padding-top: 10px; padding-bottom: 18px; }
          .epantry-recipe-detail .epantry-origin-flag { width: 36px; height: 36px; font-size: 20px; }
          .epantry-recipe-detail .epantry-preparation-group { padding-block: 16px 20px; }
          .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-disclosure > .epantry-cooking-summary { min-height: 68px; padding: 12px 4px 12px 0; gap: 8px; }
          .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-heading { gap: 7px; }
          .epantry-recipe-detail .epantry-preparation-group .epantry-chapter-icon { width: 30px; height: 34px; flex-basis: 30px; }
          .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-eyebrow { display: none; }
          .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-title { font-size: 18px; }
          .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-summary-end { gap: 8px; }
          .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-count { font-size: 13px; max-width: 76px; }
          .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-chevron { width: 32px; height: 32px; }
          .epantry-recipe-detail .epantry-prep-disclosure > #recipe-ingredients-section > .epantry-recipe-ingredients-body { padding-bottom: 18px !important; }
        }
        @media (prefers-reduced-motion: reduce) {
          .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-summary,
          .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-chevron { transition: none; }
        }
      `}</style>

      <style>{`
        /* Mobile density: keep the existing full-bleed media and approved sections. */
        @media (max-width: 1023px) {
          .epantry-recipe-detail .epantry-recipe-photo {
            height: 90svh !important;
            min-height: 90svh !important;
            max-height: 90svh !important;
          }
        }
        @media (max-width: 639px) {
          .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story {
            padding-block: 18px 20px !important;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story > .recipe-edition-eyebrow {
            margin-bottom: 9px !important;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story .epantry-recipe-metrics {
            margin-top: 15px !important;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story .epantry-recipe-metric {
            padding-block: 10px !important;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story .epantry-recipe-metric p:last-child {
            margin-top: 4px !important;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story .ep-hero-food-facts {
            margin-top: 12px;
            gap: 4px;
          }
          .epantry-recipe-detail .epantry-origin-layout > div {
            padding-block: 10px;
          }
          .epantry-recipe-detail .epantry-origin-layout > .epantry-origin-lead {
            padding-block: 16px 8px;
          }
          .epantry-recipe-detail .epantry-origin-layout > .epantry-origin-extra {
            padding-block: 10px 16px;
          }
          .epantry-recipe-detail .epantry-preparation-group {
            padding-block: 12px 16px;
          }
          .epantry-recipe-detail .epantry-preparation-group .epantry-cooking-disclosure > .epantry-cooking-summary {
            min-height: 58px;
            padding-block: 9px;
          }
          .epantry-recipe-detail .epantry-prep-disclosure > #recipe-ingredients-section > .epantry-pantry-intro {
            padding-block: 12px 8px !important;
          }
          .epantry-recipe-detail .epantry-prep-disclosure > #recipe-ingredients-section > .epantry-recipe-ingredients-body {
            padding-block: 8px 18px !important;
          }
          .epantry-recipe-detail .epantry-recipe-related {
            margin-top: 0 !important;
            padding: 0 !important;
            row-gap: 0 !important;
          }
          .epantry-recipe-detail .epantry-recipe-related > section {
            padding: 22px 16px !important;
          }
          .epantry-recipe-detail .epantry-recipe-related > section > div:first-child {
            margin-bottom: 14px !important;
          }
          .epantry-recipe-detail .epantry-recipe-related > section > div:last-child > div > div > a > div:last-child {
            padding: 10px 10px 12px !important;
          }
          .epantry-recipe-detail .epantry-recipe-related > section > div:last-child > div > div > a > div:last-child > div:empty {
            display: none;
          }
          .epantry-recipe-detail .epantry-recipe-related [data-recipe-recommendation-cta] {
            padding-top: 10px !important;
          }
        }
        /* Mobile origin: compact two-part masthead and full-width regional detail.
           Keep the existing country link and all origin fields. */
        @media (max-width: 767px) {
          .epantry-recipe-detail .epantry-origin-story {
            background: #EDF1E8 !important;
          }
          .epantry-recipe-detail .epantry-origin-layout,
          .epantry-recipe-detail .epantry-origin-layout--three {
            grid-template-columns: minmax(0, 1.08fr) minmax(0, 1fr);
            gap: 0 14px;
            align-items: start;
            padding: 18px 16px;
            box-sizing: border-box;
          }
          .epantry-recipe-detail .epantry-origin-layout > div {
            padding: 0;
            gap: 4px;
            min-width: 0;
            justify-content: flex-start;
            background: transparent;
          }
          .epantry-recipe-detail .epantry-origin-layout > .epantry-origin-lead {
            padding: 0;
            gap: 6px;
          }
          .epantry-recipe-detail .epantry-origin-story .epantry-story-kicker {
            font-size: 12.5px;
            line-height: 1.35;
            letter-spacing: .04em;
            margin: 0;
          }
          .epantry-recipe-detail .epantry-origin-lead h2 {
            font-size: clamp(21px, 5.5vw, 24px);
            line-height: 1.17;
            letter-spacing: -.035em;
            text-wrap: balance;
          }
          .epantry-recipe-detail .epantry-origin-layout > .epantry-origin-country {
            border-inline-start: 1px solid #CDD8CA;
            padding-inline-start: 12px;
          }
          .epantry-recipe-detail .epantry-origin-country-link {
            font-size: 18px;
            line-height: 1.25;
            gap: 6px;
            min-height: 44px;
            width: 100%;
          }
          .epantry-recipe-detail .epantry-origin-flag {
            width: 30px;
            height: 30px;
            font-size: 18px;
          }
          .epantry-recipe-detail .epantry-origin-country-link > svg {
            width: 14px;
            height: 14px;
          }
          .epantry-recipe-detail .epantry-origin-note {
            font-size: 13px;
            line-height: 1.4;
          }
          .epantry-recipe-detail .epantry-origin-layout > .epantry-origin-extra {
            grid-column: 1 / -1;
            margin-top: 14px;
            padding: 13px 0 0;
            border-top: 1px solid #CDD8CA;
            gap: 4px;
          }
          .epantry-recipe-detail .epantry-origin-extra h3 {
            font-size: 18px;
            line-height: 1.3;
          }
          .epantry-recipe-detail .epantry-origin-extra > p:not(.epantry-story-kicker) {
            font-size: 14px;
            line-height: 1.45;
          }
          .epantry-recipe-detail .epantry-origin-extra > h3 ~ p:last-child {
            color: #506458;
          }
        }

        /* Soft Clay is limited to the expanded preparation content.
           Original disclosure headers and confirmed pantry rows stay unchanged. */
        .epantry-recipe-detail .epantry-prep-disclosure[open] > #recipe-ingredients-section,
        .epantry-recipe-detail .epantry-recipe-cooking > .epantry-cooking-disclosure[open] > .epantry-cooking-body {
          background-color: #F8EEE8 !important;
        }
        .epantry-recipe-detail .epantry-prep-disclosure[open] #recipe-ingredients-section .epantry-recipe-ingredient-list > .epantry-prep-row:not(.epantry-prep-row--have) {
          background-color: #F8EEE8 !important;
        }
        .epantry-recipe-detail .epantry-prep-disclosure[open] #recipe-ingredients-section .epantry-recipe-ingredient-list > .epantry-prep-row:not(.epantry-prep-row--have):hover {
          background-color: #F3E5DC !important;
        }
        .epantry-recipe-detail .epantry-prep-disclosure[open] #recipe-ingredients-section .epantry-recipe-ingredient-list > .epantry-prep-group-heading--remaining {
          background-color: #F8EEE8;
        }
        .epantry-recipe-detail .epantry-prep-disclosure[open] #recipe-ingredients-section .epantry-prep-scroll {
          scrollbar-color: #A9B9A9 #F8EEE8;
        }
        .epantry-recipe-detail .epantry-prep-disclosure[open] #recipe-ingredients-section .epantry-prep-scroll::-webkit-scrollbar-track { background: #F8EEE8; }
        .epantry-recipe-detail .epantry-prep-disclosure[open] #recipe-ingredients-section .epantry-prep-scroll::-webkit-scrollbar-thumb { border-color: #F8EEE8; }
      `}</style>

      <style>{`
        /* Mobile only: 10% title / 40% media / 50% recipe details.
           Navbar is outside the hero; the existing mobile header is 61px.
           Content may grow beyond the target proportions rather than clip. */
        .epantry-recipe-detail .epantry-recipe-mobile-title { display: none; }
        @media (max-width: 639px) {
          .epantry-recipe-detail .epantry-recipe-hero-grid {
            display: grid !important;
            grid-template-columns: minmax(0, 1fr) !important;
            grid-template-rows: auto auto auto !important;
            min-height: calc(100svh - 61px) !important;
            align-content: start;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-title {
            display: flex !important;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            min-width: 0;
            min-height: calc(10svh - 6.1px);
            box-sizing: border-box;
            padding: 10px 16px;
            background: #F7F6F2;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-title h1 {
            flex: 1 1 0;
            min-width: 0;
            margin: 0 !important;
            font-size: clamp(22px, 5.9vw, 27px) !important;
            font-weight: 700 !important;
            line-height: 1.15 !important;
            letter-spacing: -.035em !important;
            color: #173F35 !important;
            overflow-wrap: anywhere;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-title .ep-hero-diet-mark {
            --ep-diet-color: #16803D;
            display: grid;
            place-items: center;
            box-sizing: border-box;
            width: 22px;
            height: 22px;
            flex: 0 0 22px;
            border: 2px solid var(--ep-diet-color);
            border-radius: 2px;
            background: #FFFFFF;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-title .ep-hero-diet-mark--veg > span {
            width: 10px;
            height: 10px;
            border-radius: 50%;
            background: var(--ep-diet-color);
          }
          .epantry-recipe-detail .epantry-recipe-mobile-title .ep-hero-diet-mark--nonveg { --ep-diet-color: #9A4836; }
          .epantry-recipe-detail .epantry-recipe-mobile-title .ep-hero-diet-mark--nonveg > span {
            width: 0;
            height: 0;
            border-left: 6px solid transparent;
            border-right: 6px solid transparent;
            border-bottom: 11px solid var(--ep-diet-color);
          }
          .epantry-recipe-detail .epantry-recipe-hero-grid > .epantry-recipe-photo {
            height: calc(40svh - 24.4px) !important;
            min-height: 0 !important;
            max-height: none !important;
            width: 100%;
            margin: 0 !important;
          }
          .epantry-recipe-detail .epantry-recipe-photo > img {
            object-fit: cover;
            object-position: center;
          }
          .epantry-recipe-detail .epantry-recipe-photo > div:last-child:not(.epantry-recipe-photo-caption) {
            min-height: 0 !important;
          }
          .epantry-recipe-detail .epantry-recipe-photo > div:first-child {
            top: 10px !important;
            right: 12px !important;
          }
          .epantry-recipe-detail .epantry-recipe-photo-caption {
            left: 12px;
            bottom: 10px;
          }
          .epantry-recipe-detail .epantry-recipe-photo-caption span { padding: 5px 9px; }
          .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story {
            display: flex !important;
            flex-direction: column;
            justify-content: space-between;
            gap: 12px !important;
            min-width: 0;
            min-height: calc(50svh - 30.5px);
            height: auto !important;
            max-height: none !important;
            box-sizing: border-box;
            padding: 10px 16px 14px !important;
            overflow: visible !important;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story .epantry-recipe-metrics {
            flex: 0 0 auto;
            margin: 0 !important;
            border-top: 0;
            gap: 0 10px !important;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story .epantry-recipe-metric {
            padding: 7px 0 !important;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story .epantry-recipe-metric p:last-child {
            margin-top: 3px !important;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info.epantry-hero-story .ep-hero-food-facts {
            flex: 1 0 auto;
            margin: 0 !important;
            gap: 0;
            border-top: 1px solid #D7DDCF;
            grid-auto-rows: minmax(min-content, 1fr);
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info .ep-hero-food-facts > details {
            border: 0;
            border-bottom: 1px solid #D7DDCF;
            border-radius: 0;
            background: transparent;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info .ep-hero-food-facts > details > summary {
            min-height: 44px;
            height: 100%;
            box-sizing: border-box;
            padding: 8px 2px;
            border-radius: 0;
            background: transparent;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info .ep-hero-food-facts > details[open] > summary {
            height: auto;
            background: #E9EDE2;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info .ep-hero-food-facts:has(> details[open]) {
            grid-auto-rows: auto;
          }
          .epantry-recipe-detail .epantry-recipe-mobile-info > a:last-child { margin-top: 0 !important; }
        }
      `}</style>

      <div className="page-shell pb-10 sm:pb-16">

        <div className="epantry-recipe-hero overflow-hidden rounded-[16px] border border-[#DCE0CF] bg-[#F7F6F2]">

          <div className="epantry-recipe-hero-grid grid gap-0 lg:grid-cols-[minmax(0,1.16fr)_minmax(0,0.84fr)]">

            <div className="epantry-recipe-mobile-title sm:hidden">
              <h1>{dish.name || recipe.title}</h1>
              {heroDietaryBadge ? (
                <span
                  role="img"
                  aria-label={heroDietaryBadge.kind === 'veg' ? 'Vegetarian' : 'Non-vegetarian'}
                  title={heroDietaryBadge.label}
                  className={`ep-hero-diet-mark ep-hero-diet-mark--${heroDietaryBadge.kind}`}
                >
                  <span aria-hidden="true" />
                </span>
              ) : null}
            </div>

            <div className="epantry-recipe-photo relative h-[38svh] min-h-[290px] overflow-hidden bg-[#DCE0CF] sm:m-4 sm:h-[480px] sm:rounded-[12px] lg:m-5 lg:mr-0 lg:h-[540px]">

              <div className="absolute right-2.5 top-2.5 z-10 flex items-center gap-1 rounded-full border border-white/60 bg-white/90 p-1 shadow-sm backdrop-blur-md sm:right-3 sm:top-3">
                <button
                  type="button"
                  onClick={() =>
                    setRecipeHeroView(
                      'photo',
                    )
                  }
                  className={[
                    'focus-ring rounded-full px-3 py-1.5 text-[13px] font-semibold transition',
                    recipeHeroView ===
                    'photo'
                      ? 'bg-[#173F35] text-white'
                      : 'text-[#202421]/80 hover:bg-[#DCE0CF]/50',
                  ].join(
                    ' ',
                  )}
                >
                  Photo
                </button>
                {data?.hostSubmission?.videoUrl ? (
                  <button
                    type="button"
                    onClick={() => setRecipeHeroView('video')}
                    className={[
                      'focus-ring rounded-full px-3 py-1.5 text-[13px] font-semibold transition',
                      recipeHeroView === 'video'
                        ? 'bg-[#173F35] text-white'
                        : 'text-[#202421]/80 hover:bg-[#DCE0CF]/50',
                    ].join(' ')}
                  >
                    Video
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={scrollToRecipeIngredients}
                  aria-controls="recipe-ingredients-section"
                  className="focus-ring rounded-full px-3 py-1.5 text-[13px] font-semibold text-[#202421]/80 transition hover:bg-[#DCE0CF]/50"
                >
                  Details
                </button>
              </div>

              {recipeHeroView === 'photo' && (dish.course || dish.cuisine) ? (
                <div className="epantry-recipe-photo-caption" aria-hidden="true">
                  {dish.cuisine ? <span>{dish.cuisine}</span> : null}
                  {dish.course ? <span>{dish.course}</span> : null}
                </div>
              ) : null}

              {recipeHeroView === 'video' && data?.hostSubmission?.videoUrl ? (
                <video
                  key={data.hostSubmission.videoUrl}
                  src={data.hostSubmission.videoUrl}
                  controls
                  playsInline
                  preload="none"
                  poster={publicImageVariant(dish.heroImageUrl, 960) || undefined}
                  className="h-full w-full bg-[#173F35] object-contain"
                  aria-label={`${dish.name || 'Recipe'} preparation video`}
                />
              ) : dish.heroImageUrl ? (
                <img
                  src={
                    dish.heroImageUrl
                  }
                  {...publicImageProps(dish.heroImageUrl, { widths: [640, 960, 1280], sizes: "(max-width: 1024px) 100vw, 85vw", priority: true })}
                  alt={
                    dish.name
                  }
                  className="h-full w-full object-cover transition-transform duration-500 motion-safe:hover:scale-[1.015]"
                />
              ) : (
                <div className="grid h-full min-h-[320px] place-items-center">

                  <div className="grid h-28 w-28 place-items-center rounded-[36px] bg-white/80 text-[#173F35] shadow-sm">
                    <ChefHat
                      size={52}
                      aria-hidden="true"
                    />
                  </div>

                </div>
              )}

            </div>

            <div className="epantry-recipe-mobile-info epantry-hero-story px-5 pb-6 pt-5 sm:hidden">

              <div className="epantry-recipe-metrics mt-5 grid grid-cols-3 gap-x-3 gap-y-2">
                {[
                  ['Total time', hostRecipeNotShared ? 'Not shared' : recipeTimeLabels.total],
                  ['Prep time', hostRecipeNotShared ? 'Not shared' : recipeTimeLabels.prep],
                  ['Cook time', hostRecipeNotShared ? 'Not shared' : recipeTimeLabels.cook],
                  ['Course', dish.course || '—'],
                  ['Difficulty', recipe.difficulty || '—'],
                  ['Cuisine', dish.cuisine || '—'],
                ].map(([label, value]) => (
                  <div
                    key={label}
                    className="epantry-recipe-metric min-w-0 border-b border-[#DCE0CF] py-3"
                  >
                    <p className="text-[13px] font-semibold uppercase leading-[1.4] tracking-[0.08em] text-[#173F35]/80">
                      {label}
                    </p>
                    <p className="mt-1 break-words text-[14px] font-semibold leading-[1.15] capitalize text-[#202421]">
                      {value}
                    </p>
                  </div>
                ))}
              </div>

              <RecipeHeroFoodFacts
                key={slug}
                description={recipe.description || dish.description || 'Discover its ingredients and cooking story below.'}
                foodIntelligence={detailsFoodIntelligenceRecord?.recipeVersionId === recipe.id ? detailsFoodIntelligence : null}
                hostSubmission={hostListingMode ? data?.hostSubmission : null}
                hostListingMode={hostListingMode}
              />

              {!hostListingMode && <Link
                to={`/recipes/${dish.slug}/history`}
                className="focus-ring mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-[#DCE0CF] bg-white px-2.5 py-1 text-[13px] font-semibold text-[#202421]/80 transition hover:bg-[#F7F6F2] hover:text-[#202421]"
              >
                <History
                  size={13}
                  aria-hidden="true"
                />
                Version history
              </Link>}

            </div>

            <div className="epantry-recipe-desktop-info epantry-hero-story ep-hero-right hidden flex-col bg-[#F7F6F2] sm:flex">
              <div className="ep-hero-right-heading">
                <p className="recipe-edition-eyebrow">{dish.cuisine || 'EPANTRY Recipe'}</p>
                <div className="ep-hero-right-title">
                  <h1>{dish.name || recipe.title}</h1>
                  {heroDietaryBadge ? (
                    <span
                      role="img"
                      aria-label={heroDietaryBadge.kind === 'veg' ? 'Vegetarian' : 'Non-vegetarian'}
                      title={heroDietaryBadge.label}
                      className={`ep-hero-diet-mark ep-hero-diet-mark--${heroDietaryBadge.kind}`}
                    >
                      <span aria-hidden="true" />
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="ep-hero-right-metrics">
                <dl className="ep-hero-right-metric-row ep-hero-right-time-row">
                  {[
                    ['Total time', hostRecipeNotShared ? 'Not shared' : recipeTimeLabels.total],
                    ['Prep time', hostRecipeNotShared ? 'Not shared' : recipeTimeLabels.prep],
                    ['Cook time', hostRecipeNotShared ? 'Not shared' : recipeTimeLabels.cook],
                  ].map(([label, value]) => (
                    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                  ))}
                </dl>
                <dl className="ep-hero-right-metric-row ep-hero-right-profile-row">
                  {[
                    ['Course', dish.course || '—'],
                    ['Difficulty', recipe.difficulty || '—'],
                    ['Cuisine', dish.cuisine || '—'],
                  ].map(([label, value]) => (
                    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                  ))}
                </dl>
              </div>

              <RecipeHeroFoodFacts
                key={slug}
                description={recipe.description || dish.description || 'Discover its ingredients and cooking story below.'}
                foodIntelligence={detailsFoodIntelligenceRecord?.recipeVersionId === recipe.id ? detailsFoodIntelligence : null}
                hostSubmission={hostListingMode ? data?.hostSubmission : null}
                hostListingMode={hostListingMode}
              />

              {!hostListingMode && <Link
                to={`/recipes/${dish.slug}/history`}
                className="focus-ring mt-3 inline-flex self-end items-center gap-1.5 rounded-full border border-[#DCE0CF] bg-white px-3 py-1.5 text-[13px] font-semibold text-[#202421]/80 transition hover:bg-[#F7F6F2] hover:text-[#202421]"
              >
                <History
                  size={15}
                  aria-hidden="true"
                />
                Version history
              </Link>}

            </div>

          </div>

        </div>

        {error && (
          <div
            role="alert"
            className="mt-5 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-800"
          >
            {
              error
            }
          </div>
        )}

        {isRestaurantRecipe ? (
          <section className="epantry-recipe-restaurant mt-8 overflow-hidden rounded-[16px] border border-[#DCE0CF] bg-[#DCE0CF]/60">
            <div className="grid gap-4 px-4 py-4 sm:px-6 sm:py-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
              <div className="min-w-0">
                <span className="inline-flex rounded-full border border-[#C86C42]/40 bg-white/65 px-3 py-1 text-[13px] font-semibold uppercase tracking-[0.16em] text-[#173F35]">
                  Restaurant Recipe
                </span>

                <h2 className="mt-3 font-sans text-2xl font-semibold tracking-[-0.03em] text-[#202421] sm:text-3xl">
                  From {restaurant?.restaurantName || 'Restaurant'}
                </h2>

                <div className="mt-2 flex items-center gap-2 text-xs font-bold text-[#202421]">
                  <MapPin
                    size={15}
                    aria-hidden="true"
                    className="shrink-0 text-[#173F35]"
                  />
                  <span>
                    {restaurant?.outletName || 'Restaurant outlet'}
                  </span>
                </div>

                <div className="mt-4 max-w-2xl border-l-4 border-[#1F7A55] bg-[#F7F6F2] px-4 py-3">
                  <h3 className="text-[16px] font-bold text-[#173F35]">Recipe creator & attribution</h3>
                  <p className="mt-1 text-[15px] leading-6 text-[#314B3C]">
                    Submitted by <strong>{restaurant.restaurantName}</strong> for its restaurant recipe collection and published after Super Admin review.
                  </p>
                  <p className="mt-2 text-[14px] leading-5 text-[#50665A]">
                    Classification: restaurant-submitted recipe. This record does not independently verify another chef's endorsement or whether the preparation is adapted from an outside source.
                  </p>
                  <p className="mt-2 text-[14px] leading-5 text-[#50665A]">
                    Servings update below; ingredients, pantry availability, allergens, dietary information and guided cooking remain in the recipe sections that follow.
                  </p>
                </div>
                <p className="mt-3 max-w-2xl text-[15px] font-medium leading-6 text-[#202421]">
                  Adjust people below. Recipe ingredient quantities and the prepared-dish order price update together.
                </p>
              </div>

              <div className="rounded-[22px] border border-[#C86C42]/30 bg-white/75 p-3 shadow-sm backdrop-blur sm:min-w-[360px] sm:p-4">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-2xl bg-[#F7F6F2] px-3 py-3">
                    <p className="text-[13px] font-semibold uppercase tracking-[0.12em] text-[#173F35]/65">
                      Per serving
                    </p>
                    <p className="mt-1 text-base font-semibold text-[#202421]">
                      {restaurantOrder?.available === true
                        ? formatMoney(restaurantOrder.pricePerServing)
                        : 'Not available'}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-[#DCE0CF] px-3 py-3">
                    <p className="text-[13px] font-semibold uppercase tracking-[0.12em] text-[#173F35]/65">
                      Total for {servings}
                    </p>
                    <p className="mt-1 text-base font-semibold text-[#173F35]">
                      {scaling || !restaurantOrderPriceCurrent
                        ? 'Updating…'
                        : restaurantOrder?.available === true
                          ? formatMoney(restaurantOrder.totalPrice)
                          : 'Not available'}
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex items-center gap-2">
                  <div className="flex shrink-0 items-center rounded-xl border border-[#C86C42]/40 bg-white p-1">
                    <button
                      type="button"
                      onClick={() => changeRecipeServings(-1)}
                      disabled={servings <= 1 || restaurantOrderSubmitting}
                      className="focus-ring grid h-9 w-9 place-items-center rounded-lg text-[#173F35] transition hover:bg-[#F7F6F2] disabled:cursor-not-allowed disabled:opacity-35"
                      aria-label="Decrease Restaurant order servings"
                    >
                      <Minus
                        size={16}
                        aria-hidden="true"
                      />
                    </button>

                    <div className="min-w-12 text-center">
                      <p className="text-sm font-semibold text-[#202421]">
                        {servings}
                      </p>
                      <p className="text-[13px] font-semibold uppercase tracking-[0.1em] text-[#173F35]/65">
                        people
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => changeRecipeServings(1)}
                      disabled={restaurantOrderSubmitting}
                      className="focus-ring grid h-9 w-9 place-items-center rounded-lg text-[#173F35] transition hover:bg-[#F7F6F2] disabled:cursor-not-allowed disabled:opacity-35"
                      aria-label="Increase Restaurant order servings"
                    >
                      <Plus
                        size={16}
                        aria-hidden="true"
                      />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      handleDirectRestaurantOrder()
                    }
                    disabled={
                      restaurantOrderSubmitting ||
                      scaling ||
                      !restaurantOrderPriceCurrent ||
                      restaurantOrder?.available !== true
                    }
                    className="focus-ring inline-flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-[#173F35] px-4 py-3 text-xs font-semibold text-white shadow-[0_8px_20px_rgba(23,63,53,0.15)] transition hover:bg-[#202421] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {restaurantOrderSubmitting ? (
                      <LoaderCircle
                        size={16}
                        className="animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <ShoppingCart
                        size={16}
                        aria-hidden="true"
                      />
                    )}
                    {restaurantOrderSubmitting
                      ? 'Starting order…'
                      : 'Order prepared dish'}
                  </button>
                </div>

                {restaurantOrder?.available !== true ? (
                  <p className="mt-2 text-[13px] font-bold leading-4 text-[#202421]">
                    Direct ordering becomes available when this approved dish has an active Restaurant menu price.
                  </p>
                ) : null}

                {restaurantOrderError ? (
                  <div
                    role="alert"
                    className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[13px] font-bold leading-4 text-red-800"
                  >
                    {restaurantOrderError}
                  </div>
                ) : null}
              </div>
            </div>
          </section>
        ) : null}



        {recipeDiscovery?.origin?.country ? (() => {
          const origin = recipeDiscovery.origin
          // For Host-submitted origin, only Host-provided fields can create
          // the third column. Wikidata enrichment must not fabricate it.
          const region = String(hostListingMode ? (readyListing?.regionOfOrigin || '') : (origin.region?.name || '')).trim()
          const localName = String(hostListingMode ? (readyListing?.localRecipeName || '') : (origin.localName || '')).trim()
          const reading = String(hostListingMode ? (readyListing?.englishNameReading || '') : (origin.reading || '')).trim()
          const third = region || localName || reading
          return (
            <section className="epantry-origin-chapter epantry-origin-story mt-7" aria-label="Recipe origin and tradition">
              <div className={`epantry-origin-layout ${third ? 'epantry-origin-layout--three' : 'epantry-origin-layout--two'}`}>
                <div className="epantry-origin-lead min-w-0">
                  <p className="epantry-story-kicker">From its roots</p>
                  <h2>Origin &amp; tradition</h2>
                </div>
                <div className="epantry-origin-country min-w-0">
                  <p className="epantry-story-kicker">Country</p>
                  <Link to={countryExplorePath(origin.country.name)} className="epantry-origin-country-link" aria-label={`Explore food from ${origin.country.name}`}>
                    <span role="img" aria-label={`${origin.country.name} flag`} className="epantry-origin-flag">{countryFlag(origin.country.name) || <Globe2 size={26} strokeWidth={1.6} aria-hidden="true" />}</span>
                    <span>{origin.country.name}</span>
                    <ArrowUpRight size={17} aria-hidden="true" />
                  </Link>
                  <p className="epantry-origin-note">Explore recipes from this country</p>
                </div>
                {third ? (
                  <div className="epantry-origin-extra min-w-0">
                    <p className="epantry-story-kicker">{region ? 'Region / state' : localName ? 'Local name' : 'English reading'}</p>
                    <h3>{third}</h3>
                    {region && localName && <p>{localName}</p>}
                    {reading && (region || localName) && <p>Pronunciation: {reading}</p>}
                  </div>
                ) : null}
              </div>
            </section>
          )
        })() : null}

        <div className="epantry-recipe-workspace epantry-preparation-group mt-8 flex flex-col gap-8" role="group" aria-label="Recipe preparation">

          <details className="epantry-prep-disclosure epantry-cooking-disclosure order-1" key={`prep-${slug}`}>
            <summary className="epantry-cooking-summary focus-ring">
              <span className="epantry-cooking-heading">
                <span className="epantry-chapter-icon" aria-hidden="true"><ShoppingCart size={22} strokeWidth={1.7} /></span>
                <span className="epantry-cooking-eyebrow" aria-hidden="true">01</span>
                <span className="epantry-cooking-title">{hostRecipeNotShared ? 'Ready-made food details — recipe not yet shared' : 'Ingredients & Living Pantry'}</span>
              </span>
              <span className="epantry-cooking-summary-end">
                {!hostRecipeNotShared && <span className="epantry-cooking-count">{ingredientRows.length} {ingredientRows.length === 1 ? 'ingredient' : 'ingredients'}</span>}
                <span className="epantry-cooking-chevron"><ChevronDown size={20} aria-hidden="true" /></span>
              </span>
            </summary>
          <section
            id="recipe-ingredients-section"
            ref={ingredientsSectionRef}
            tabIndex={-1}
            className="epantry-recipe-ingredients relative order-1 min-w-0 rounded-[16px] border border-[#DCE0CF] bg-[#F7F6F2] p-4 sm:p-6 lg:flex lg:flex-col"
          >

            {(!hostRecipeNotShared || shoppingTray.length > 0) && (
            <div className="epantry-recipe-ingredients-intro epantry-pantry-intro flex shrink-0 flex-col gap-2 border-b border-[#DCE0CF] pb-2 sm:gap-3 sm:pb-3 xl:flex-row xl:items-start xl:justify-between">
              <div className="max-w-xl">
                {!hostRecipeNotShared && <p className="epantry-pantry-subtitle">See what you have, find what is missing, or shop the ingredients to make it at home.</p>}
              </div>

              <div className="epantry-prep-intro-actions flex flex-nowrap items-center gap-1.5 sm:flex-wrap sm:gap-2">

                {showCustomerActionControls && !hostRecipeNotShared && (
                  <>
                    {!hostListingMode && <button
                      type="button"
                      onClick={
                        handleCookedRecipe
                      }
                      disabled={
                        Boolean(
                          pantryActionKey,
                        )
                      }
                      className="focus-ring inline-flex min-h-10 items-center gap-1 rounded-lg bg-[#173F35] px-3 py-2 text-[14px] font-semibold text-[#F7F6F2] transition hover:bg-[#173F35] disabled:opacity-50 sm:gap-2 sm:rounded-xl sm:px-3 sm:py-2 sm:text-sm sm:font-semibold"
                    >
                      {pantryActionKey ===
                      'cooked' ? (
                        <LoaderCircle
                          size={14}
                          className="animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <ChefHat
                          size={14}
                          aria-hidden="true"
                        />
                      )}
                      I cooked this
                    </button>}

                    <Link
                      to={`/pantry?returnTo=${encodeURIComponent(`${location.pathname}${location.search}${location.hash}`)}`}
                      className="focus-ring min-h-10 whitespace-nowrap sm:whitespace-normal rounded-lg border border-[#DCE0CF] bg-[#DCE0CF]/55 px-3 py-2 text-[14px] font-semibold text-[#173F35] transition hover:bg-[#DCE0CF] sm:rounded-xl sm:px-3 sm:py-2 sm:text-sm sm:font-semibold"
                    >
                      Open Living Pantry →
                    </Link>
                  </>
                )}


              </div>

              {shoppingTray.length > 0 ? (
                <div className="epantry-recipe-cart-preview hidden lg:flex" aria-live="polite" style={{flexDirection:'column'}}>
                  <div className="ep-trolley-stage">
                    <img src="/video/cart.png" alt="EPANTRY shopping trolley" loading="lazy" draggable="false" />
                    <div className="ep-trolley-contents" aria-label="Selected recipe ingredients">
                      {shoppingTray.map(item => <RecipeTrolleyItem key={item.canonicalIngredientId} item={item} ingredient={ingredientRows.find(row=>getRecipeIngredientCanonicalId(row)===item.canonicalIngredientId)}/>)}
                    </div>
                  </div>
                  <Link to="/cart/recipe" className="ep-trolley-count">{shoppingTray.length} selected {shoppingTray.length===1?'ingredient':'ingredients'} · View cart</Link>
                </div>
              ) : null}

            </div>
            )}

            {!hostListingMode && !hostRecipeNotShared && (
              <div className="my-4 flex flex-col gap-3 border-y border-[#9AB5A4] bg-[#E7F0E6] px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-5 sm:px-5">
                <div className="min-w-0">
                  <p className="text-[12px] font-bold uppercase tracking-[.12em] text-[#B85B3B]">From ingredients to cooking</p>
                  <p className="mt-1 text-[15px] font-medium leading-6 text-[#173F35]">Check your selected {servings} servings against your Pantry, then shop only confirmed shortages.</p>
                  <p className="mt-1 text-[12px] leading-5 text-[#526A5C]">Uncertain Pantry amounts stay unconfirmed; unavailable products cannot be added to a paid cart.</p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <button type="button" onClick={createMissingOnlyCookingPlan} disabled={creatingCookingPlan || scaling}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#173F35] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                    {creatingCookingPlan ? <LoaderCircle size={16} className="animate-spin" /> : <ShoppingCart size={16} />}
                    {creatingCookingPlan ? 'Checking Pantry…' : 'Check missing & shop'}
                  </button>
                  {(data?.steps || []).length > 0 && (
                    <button type="button" onClick={openGuidedCooking} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#8DAD96] bg-white px-4 py-2 text-sm font-semibold text-[#173F35]">
                      <ChefHat size={16} /> {getCookingJourney(slug) ? 'Resume cooking' : 'Guided cooking'}
                    </button>
                  )}
                </div>
                {cookingPlanError && <p role="alert" className="w-full text-sm font-semibold text-red-700">{cookingPlanError}</p>}
              </div>
            )}

            <div className="epantry-recipe-ingredients-body">
              <div className="epantry-prep-list-heading">
                <div>
                  <h3>{hostRecipeNotShared ? 'Recipe disclosure' : 'Your ingredients'}</h3>
                </div>
                <span>{hostRecipeNotShared ? 'Recipe not shared' : `${ingredientRows.length} ingredients`}</span>
              </div>
            {hostRecipeNotShared ? (
              <div className="mt-5 border-l-[3px] border-[#C86C42] bg-[#FFF1E9] px-4 py-4 text-[#173F35]">
                <p className="text-[16px] font-semibold leading-6">This ready-made dish has no shared recipe yet.</p>
                <p className="mt-2 text-[14px] leading-6 text-[#4B5B51]">
                  The Host has not published ingredient quantities or cooking instructions.
                  To show them here, the Host must enable <strong>Share recipe</strong> in the listing,
                  submit the updated listing and receive Super Admin approval.
                </p>
              </div>
            ) : (
              <>
            <div className="epantry-recipe-servings mt-4 flex shrink-0 items-center justify-between gap-2 rounded-xl border border-[#DCE0CF] bg-[#DCE0CF]/65 px-3 py-3 sm:mt-5 sm:gap-4 sm:px-4">
              <div>
                <p className="text-[13px] font-semibold uppercase tracking-[0.12em] text-[#173F35] sm:text-[13px] sm:font-semibold sm:tracking-[0.14em]">
                  Servings
                </p>
                <p className="text-[13px] font-medium leading-tight text-[#202421]/70 sm:mt-0.5 sm:text-[13px] sm:font-semibold sm:leading-normal">
                  <span className="sm:hidden">Quantities adjust with servings.</span>
                  <span className="hidden sm:inline">Ingredient quantities update automatically.</span>
                </p>
              </div>

              <div className="flex items-center gap-0.5 rounded-lg border border-[#DCE0CF] bg-white p-0.5 sm:gap-1 sm:rounded-xl sm:p-1">
                <button
                  type="button"
                  onClick={() => changeRecipeServings(-1)}
                  disabled={servings <= 1}
                  className="focus-ring grid h-7 w-7 place-items-center rounded-md text-[#173F35] transition hover:bg-[#DCE0CF]/55 disabled:cursor-not-allowed disabled:opacity-40 sm:h-8 sm:w-8 sm:rounded-lg"
                  aria-label="Decrease servings"
                >
                  <Minus size={15} aria-hidden="true" />
                </button>

                <div className="min-w-8 text-center sm:min-w-11">
                  <p className="text-xs font-semibold text-[#202421] sm:text-sm">
                    {servings}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => changeRecipeServings(1)}
                  className="focus-ring grid h-7 w-7 place-items-center rounded-md text-[#173F35] transition hover:bg-[#DCE0CF]/55 sm:h-8 sm:w-8 sm:rounded-lg"
                  aria-label="Increase servings"
                >
                  <Plus size={15} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div
              className="epantry-prep-scroll"
              tabIndex={0}
              role="region"
              aria-label="Scrollable ingredient checklist and Living Pantry actions"
            >
            {scaling && (
              <p className="mt-2 text-[13px] font-bold text-[#173F35]">
                Recalculating quantities...
              </p>
            )}

            {!canUseCustomerFeatures && (
              <div className="epantry-recipe-access-note mt-5 rounded-2xl border border-[#DCE0CF] bg-[#F7F6F2] p-4 text-xs font-semibold leading-5 text-[#202421]/80">
                {customerContextBlocked
                    ? 'Switch to Customer mode to check your pantry and shop missing items.'
                    : 'Sign in to check your pantry and shop missing ingredients.'}
              </div>
            )}

            {pantryError && (
              <div
                role="alert"
                className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold leading-5 text-rose-800"
              >
                {pantryError}
              </div>
            )}

            {pantrySuccess && (
              <div className="mt-4 flex items-start gap-2 rounded-2xl border border-[#DCE0CF] bg-[#DCE0CF]/55 px-4 py-3 text-xs font-semibold leading-5 text-[#173F35]">
                <Check
                  size={15}
                  className="mt-0.5 shrink-0"
                  aria-hidden="true"
                />
                {pantrySuccess}
              </div>
            )}

            {cartError && (
              <div
                role="alert"
                className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900"
              >
                {cartError}
              </div>
            )}

            <div
              className="epantry-recipe-ingredient-list mt-4 min-h-0 flex-1 divide-y divide-[#DCE0CF] overflow-visible rounded-[12px] border border-[#DCE0CF] bg-[#F7F6F2]"
              aria-label="Recipe ingredients"
            >

              {canUseCustomerFeatures && ingredientAvailabilityError && <div role="alert" className="col-span-full flex flex-wrap items-center gap-2 px-3 py-2 text-sm text-[#8F3226]"><span>{ingredientAvailabilityError}</span><button type="button" className="font-semibold underline" onClick={()=>setIngredientAvailabilityRetry(v=>v+1)}>Retry</button></div>}
              {orderedIngredientRows.map(
                (
                  ingredient, index,
                ) => {
                  const isHave = isIngredientHave(ingredient)
                  const identity =
                    ingredient.ingredient ||
                    {}

                  const canonicalIngredientId =
                    getRecipeIngredientCanonicalId(
                      ingredient,
                    )

                  const atlasReference = identity.id || identity.slug || canonicalIngredientId || identity.name || 'ingredient'
                  const atlasListingId = hostListingMode ? data?.hostSubmission?.id || '' : ''
                  const atlasPath = ingredientAtlasHref(atlasReference, atlasListingId)

                  const pantryLine =
                    pantryByIngredientId.get(
                      canonicalIngredientId,
                    )

                  const pantryStatus =
                    pantryLine
                      ? getPantryLineStatus(
                          pantryLine,
                        )
                      : pantryLoading
                        ? 'checking'
                        : 'uncertain'

                  const pantryStatusClassName =
                    pantryStatus ===
                    'available'
                      ? 'bg-[#DCE0CF]/55 text-[#173F35] border-[#DCE0CF]'
                      : pantryStatus ===
                          'missing'
                        ? 'bg-rose-50 text-rose-800 border-rose-200'
                        : pantryStatus ===
                            'partial'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-[#F7F6F2] text-[#202421]/80 border-[#DCE0CF]'

                  const haveActionKey =
                    `have-${canonicalIngredientId}`

                  const decisionLocked =
                    Boolean(
                      canonicalIngredientId &&
                      resolvedIngredientIds.has(canonicalIngredientId) &&
                      ingredientDecisionLockRef.current.has(canonicalIngredientId)
                    )

                  const prepIndexTone =
                    Number(ingredient.lineNumber) % 2 === 1
                      ? 'white'
                      : 'clay'

                  return (
                    <Fragment key={ingredient.id || `${ingredient.lineNumber}-${ingredient.canonicalIngredientId}`}>
                      {haveIngredientRows.length > 0 && index === 0 && (
                        <h4 className="epantry-prep-group-heading"><span>I have</span><span>{haveIngredientRows.length} {haveIngredientRows.length === 1 ? 'item' : 'items'}</span></h4>
                      )}
                      {haveIngredientRows.length > 0 && index === haveIngredientRows.length && (
                        <h4 className="epantry-prep-group-heading epantry-prep-group-heading--remaining"><span>Other ingredients</span><span>{remainingIngredientRows.length} {remainingIngredientRows.length === 1 ? 'item' : 'items'}</span></h4>
                      )}
                    <div
                      className={`epantry-prep-row ${isHave ? 'epantry-prep-row--have' : ''} epantry-prep-row--${prepIndexTone} grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 gap-y-1 bg-white px-2.5 py-1.5 transition hover:bg-[#fffaf1] sm:flex sm:flex-row sm:flex-wrap sm:items-center sm:gap-2 sm:px-3 sm:py-2.5`}
                    >

                      <div className={`epantry-prep-index--${prepIndexTone} grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[13px] font-semibold sm:h-8 sm:w-8 sm:text-[14px]`}>
                        {ingredient.lineNumber}
                      </div>

                      <div className="epantry-prep-identity min-w-0 flex-1">
                      <Link
                        to={atlasPath}
                        className="epantry-prep-photo group/ingredient relative grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-lg border border-[#DCE0CF] bg-[#F7F6F2] text-[#173F35] transition duration-200 hover:scale-[1.05] hover:border-[#C86C42] hover:shadow-md focus-visible:outline-2 focus-visible:outline-[#C86C42]"
                        aria-label={`Explore ${identity.name || 'ingredient'} details`}
                        title={`Explore ${identity.name || 'ingredient'}`}
                      >
                        {(ingredient.imageUrl || identity.imageUrl) ? (
                          <img src={ingredient.imageUrl || identity.imageUrl} {...publicImageProps(ingredient.imageUrl || identity.imageUrl, { widths: [160, 320], sizes: "90px" })} alt={identity.name || 'Ingredient'} loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover/ingredient:scale-110" />
                        ) : <Leaf size={19} aria-hidden="true" />}
                        <ArrowUpRight size={12} aria-hidden="true" className="absolute bottom-0 right-0 rounded-tl bg-white/90 text-[#C86C42]" />
                      </Link>
                      <div className="epantry-prep-name min-w-0">
                        <div className="epantry-prep-name-line flex flex-wrap items-center gap-1.5 sm:gap-2">
                          <h3 className="text-[13px] font-semibold leading-tight text-[#202421] sm:text-base sm:leading-normal">
                            <Link to={atlasPath} className="text-inherit hover:underline underline-offset-4">{identity.name || 'Canonical ingredient'}</Link>
                          </h3>
                          <IngredientComposition node={ingredient.ingredientReview} key={`${atlasReference}:${atlasListingId}`} preview reference={canonicalIngredientId || atlasReference} listingId={atlasListingId} name={identity.name} />

                          {canUseCustomerFeatures && pantryStatus !== 'uncertain' && (
                            <span
                              className={`rounded-full border px-1.5 py-0.5 text-[13px] font-semibold uppercase tracking-[0.06em] sm:px-2.5 sm:py-1 sm:text-[13px] sm:tracking-[0.08em] ${pantryStatusClassName}`}
                            >
                              {pantryStatus === 'checking'
                                ? 'Checking pantry'
                                : PANTRY_STATUS_LABELS[pantryStatus]}
                            </span>
                          )}
                        </div>

                        {ingredient.preparationState && (
                          <p className="mt-0.5 text-[13px] leading-tight text-[#202421]/70 sm:mt-1 sm:text-sm sm:leading-normal">
                            {ingredient.preparationState}
                          </p>
                        )}

                        {ingredient.optional && (
                          <p className="mt-0.5 text-[13px] font-semibold uppercase tracking-[0.1em] text-[#C86C42] sm:mt-1 sm:text-[13px] sm:tracking-[0.12em]">
                            Optional
                          </p>
                        )}
                      </div>
                      </div>

                      <div className="epantry-prep-actions col-start-2 flex flex-wrap items-center justify-end justify-self-end gap-1.5 sm:col-start-auto sm:gap-2 sm:justify-self-auto">
                        <div className="epantry-prep-amount">
                        {isReadyMade && readyIngredientPriceRows[Number(ingredient.lineNumber) - 1]?.estimatedCost !== null &&
                          readyIngredientPriceRows[Number(ingredient.lineNumber) - 1]?.estimatedCost !== undefined && (
                            <span className="rounded-md bg-[#E8F2F1] px-2 py-1.5 text-[13px] font-semibold text-[#173F35]" title="Host-estimated ingredient cost for the selected servings; not a seller checkout price">
                              Est. {hostDeclaredMoney(readyIngredientPriceRows[Number(ingredient.lineNumber) - 1].estimatedCost)}
                            </span>
                          )}
                        <span className="epantry-prep-quantity whitespace-nowrap sm:whitespace-normal rounded-full bg-[#DCE0CF]/50 px-2 py-1.5 text-xs font-semibold text-[#202421] sm:px-3 sm:py-2 sm:text-sm">
                          {formatQuantity(
                            ingredient.displayQuantity,
                          )}{' '}
                          {ingredient.displayUnit}
                        </span>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            handleIHaveIngredient(
                              ingredient,
                            )
                          }
                          title={!canonicalIngredientId ? 'Choose the matching EPANTRY ingredient to add it to your Living Pantry.' : undefined}
                          disabled={
                            decisionLocked ||
                            Boolean(
                              pantryActionKey,
                            ) ||
                            (
                              !canUseCustomerFeatures &&
                              !customerContextBlocked
                            )
                          }
                          className={`epantry-prep-have focus-ring inline-flex min-w-0 items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[13px] font-semibold transition disabled:cursor-not-allowed sm:min-w-24 sm:gap-2 sm:rounded-xl sm:px-3 sm:py-2 sm:text-sm sm:font-semibold ${
                            decisionLocked
                              ? 'pointer-events-none border-[#DCE0CF] bg-[#DCE0CF]/50 text-[#202421]/70 opacity-35 grayscale'
                              : pantryStatus ===
                                'available'
                                ? 'border-emerald-700 bg-[#173F35] text-white'
                                : 'border-[#DCE0CF] bg-[#DCE0CF]/55 text-[#173F35] hover:bg-[#DCE0CF] disabled:opacity-45'
                          }`}
                        >
                          {pantryActionKey ===
                          haveActionKey ? (
                            <LoaderCircle
                              size={14}
                              className="animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <Check
                              size={14}
                              aria-hidden="true"
                            />
                          )}
                          I have
                        </button>

                        <button
                          type="button"
                          onClick={(event) =>
                            handleMissingIngredient(
                              ingredient,
                              event.currentTarget,
                            )
                          }
                          title={!canonicalIngredientId ? 'Not linked to an EPANTRY ingredient.' : !availableIngredientPacks[canonicalIngredientId] ? 'Stock availability not verified yet.' : !availableIngredientPacks[canonicalIngredientId].length ? 'No in-stock pack on EPANTRY.' : undefined}
                          disabled={
                            decisionLocked ||
                            !canonicalIngredientId ||
                            !availableIngredientPacks[canonicalIngredientId]?.length ||
                            Boolean(ingredientPackRequest) ||
                            (
                              !canUseCustomerFeatures &&
                              !customerContextBlocked
                            )
                          }
                          className={[
                            'epantry-prep-want focus-ring inline-flex min-w-0 items-center justify-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1.5 text-[13px] font-semibold text-rose-800 transition hover:bg-rose-100 disabled:cursor-not-allowed sm:min-w-24 sm:gap-2 sm:rounded-xl sm:px-3 sm:py-2 sm:text-sm sm:font-semibold',
                            decisionLocked
                              ? 'pointer-events-none opacity-35 grayscale'
                              : 'disabled:opacity-45',
                          ].join(' ')}
                        >
                          <ShoppingCart
                            size={14}
                            aria-hidden="true"
                          />
                          {shoppingTray.some(item => item.canonicalIngredientId === canonicalIngredientId && item.packSelection) ? 'Edit packs' : 'I want'}
                        </button>
                      </div>
                      {matchingIngredient &&
                        catalogNameKey(getRecipeIngredientName(matchingIngredient)) === catalogNameKey(getRecipeIngredientName(ingredient)) && (
                          <div className="epantry-prep-match col-span-2 mt-2 w-full rounded-lg border border-[#C7D6C9] bg-white p-3 sm:basis-full" role="group" aria-label="Match ingredient for Living Pantry">
                            <p className="text-sm font-semibold text-[#173F35]">Choose the matching EPANTRY ingredient</p>
                            <p className="mt-1 text-xs text-[#52635A]">Select the correct catalog item for {getRecipeIngredientName(ingredient)}. No recipe relisting is needed.</p>
                            <input
                              type="search"
                              aria-label="Search matching ingredient"
                              className="mt-2 w-full rounded-lg border border-[#C7D6C9] px-3 py-2 text-sm"
                              value={matchSearch}
                              onChange={(event) => { setMatchSearch(event.target.value); setMatchOptions([]) }}
                              placeholder="Search e.g. Poha"
                              autoFocus
                            />
                            {matchLoading && <p className="mt-2 text-xs text-[#52635A]">Searching catalog...</p>}
                            {matchError && <p className="mt-2 text-xs text-red-700" role="alert">{matchError}</p>}
                            {!matchLoading && !matchError && matchSearch.trim().length >= 2 && !matchOptions.length && (
                              <p className="mt-2 text-xs text-[#52635A]">No catalog match found. Try a simpler ingredient name.</p>
                            )}
                            {matchOptions.length > 0 && (
                              <div className="mt-2 max-h-48 overflow-y-auto divide-y divide-[#E0E8DF]">
                                {matchOptions.map((item) => (
                                  <button
                                    key={item.id}
                                    type="button"
                                    className="flex w-full items-center justify-between gap-2 py-2 text-left text-sm text-[#173F35] hover:bg-[#EFF4EE]"
                                    onClick={() => confirmIngredientMatch(item)}
                                  >
                                    <span>{item.canonicalName}</span>
                                    <span className="shrink-0 text-xs font-semibold">Select</span>
                                  </button>
                                ))}
                              </div>
                            )}
                            <button type="button" className="mt-2 text-xs font-semibold text-[#52635A] underline" onClick={() => setMatchingIngredient(null)}>Cancel</button>
                          </div>
                        )}
                    </div>
                    </Fragment>
                  )
                },
              )}

            </div>

            {(!hostListingMode || shoppingTray.length > 0) && (
              <div className="epantry-recipe-checkout-note mt-2 flex shrink-0 flex-col gap-2 rounded-xl border border-[#DCE0CF] bg-[#F7F6F2] px-3 py-2 text-[13px] leading-4 text-[#202421]/70 sm:flex-row sm:items-center sm:justify-between">
                {!hostListingMode && (
                  <p className="max-w-xl">
                    Confirmed missing quantities can be saved to your Recipe Cart. For partial or uncertain Pantry amounts, use “Check missing & shop” for the verified requirement basket.
                  </p>
                )}
                {shoppingTray.length > 0 && (
                  <Link
                    to="/cart/recipe"
                    className="focus-ring ml-auto inline-flex shrink-0 items-center gap-2 rounded-xl border border-[#DCE0CF] bg-[#DCE0CF]/55 px-3 py-2 font-semibold text-[#173F35] hover:bg-[#DCE0CF]"
                  >
                    <ShoppingCart size={14} aria-hidden="true" />
                    Open Recipe Cart
                  </Link>
                )}
              </div>
            )}
            </div>
              </>
            )}
            </div>

          </section>
          </details>

          <section className="epantry-recipe-cooking order-2" aria-label="Cooking steps">
            <details className="epantry-cooking-disclosure" key={slug}>
              <summary className="epantry-cooking-summary focus-ring">
                <span className="epantry-cooking-heading">
                  <span className="epantry-chapter-icon" aria-hidden="true"><ChefHat size={22} strokeWidth={1.7} /></span>
                <span className="epantry-cooking-eyebrow" aria-hidden="true">02</span>
                  <span className="epantry-cooking-title">Cooking steps</span>
                </span>
                <span className="epantry-cooking-summary-end">
                  {(data?.steps || []).length > 0 && (
                    <span className="epantry-cooking-count">{(data?.steps || []).length} {(data?.steps || []).length === 1 ? 'step' : 'steps'}</span>
                  )}
                  <span className="epantry-cooking-chevron"><ChevronDown size={20} aria-hidden="true" /></span>
                </span>
              </summary>
              <div className="epantry-cooking-body">
                <ol className="epantry-cooking-list">
                  {!(data?.steps || []).length && (
                    <li className="epantry-cooking-empty">
                      {hostRecipeNotShared
                        ? 'Cooking instructions are not shared for this ready-made item. The Host can publish them by enabling Share recipe and obtaining approval.'
                        : 'Cooking steps have not been published for this recipe.'}
                    </li>
                  )}
                  {(data?.steps || []).map((step) => (
                    <li key={step.id || step.stepNumber} className="epantry-cooking-row">
                      <span className="epantry-cooking-number">{step.stepNumber}</span>
                      <p className="epantry-cooking-instruction">{step.instruction}</p>
                      {(step.timerSeconds !== null && step.timerSeconds !== undefined || step.temperature) && (
                        <div className="epantry-cooking-metadata">
                          {step.timerSeconds !== null && step.timerSeconds !== undefined && (
                            <span className="epantry-cooking-timer">{Math.round(step.timerSeconds / 60)} min timer</span>
                          )}
                          {step.temperature && (
                            <span className="epantry-cooking-temperature">{step.temperature.value}°{String(step.temperature.unit).toUpperCase()}</span>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            </details>
          </section>

          {data && seoRecipeMatches && !hostRecipeNotShared && dish.slug && (hostListingMode ? data.hostSubmission?.id : dish.id) && (
            <RecipeEngagementStrip
              key={`${hostListingMode ? data.hostSubmission.id : dish.id}:${isAuthenticated ? (user?.id || user?._id || user?.uid || 'customer') : 'guest'}:${activeMode}`}
              ratingSlug={hostListingMode ? `host--${data.hostSubmission.id}` : dish.slug}
              bookmarkSlug={dish.slug}
              title={dish.name || recipe.title || 'this recipe'}
            />
          )}

          {/* The hero already shows the food facts. Keep only invisible portal
              targets for the existing Food Intelligence bridge, without duplicate UI. */}
          <div hidden style={{ display: 'none' }}>
            <div id="recipe-nutrition-intelligence-slot" />
            <div id="recipe-allergen-intelligence-slot" />
            <div id="recipe-dietary-intelligence-slot" />
          </div>

        </div>

        <div className="epantry-recipe-related mt-10 space-y-10 rounded-[16px] bg-[#DCE0CF] px-5 py-8 sm:mt-14 sm:space-y-12 sm:px-8 sm:py-10">
          <RecipeRecommendationShelf
            eyebrow="Cook next"
            title="More from EPANTRY"
            description="A fresh set of published EPANTRY recipes that fit naturally into your next cooking session."
            items={cookNextRecipes}
            loading={recipeRecommendationsLoading}
          />

          <RecipeRecommendationShelf
            eyebrow="Same ingredients"
            title="Recipes with shared ingredients"
            description="Published recipes sharing real ingredients with this dish."
            items={recipeDiscovery?.similarRecipes || []}
            loading={recipeDiscoveryLoading}
          />
          {recipeDiscovery?.origin?.country && recipeDiscovery?.moreFromCountry?.length > 0 ? (
            <RecipeRecommendationShelf
              eyebrow="Explore this cuisine"
              title={`More from ${recipeDiscovery.origin.region?.name || recipeDiscovery.origin.country.name}`}
              showViewAll={false}
              items={recipeDiscovery.moreFromCountry}
              loading={false}
            />
          ) : null}
        </div>

      </div>

      {cookingOpen && Array.isArray(data?.steps) && data.steps.length > 0 && (
        <GuidedCookingMode
          slug={slug}
          title={dish?.name || recipe?.name || 'Recipe'}
          servings={servings}
          steps={data.steps}
          ingredients={ingredientRows}
          onClose={closeGuidedCooking}
          onShop={!hostListingMode ? createMissingOnlyCookingPlan : undefined}
        />
      )}

      {pantrySetupItem ? (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-end bg-stone-950/25 p-3 backdrop-blur-[1px] sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Complete ${pantrySetupItem.name} Pantry details`}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) deferPantrySetupDetails()
          }}
        >
          <aside
            className="flex max-h-[calc(100svh-24px)] w-[min(460px,calc(100vw-24px))] flex-col overflow-hidden rounded-[24px] border border-[#DCE0CF] bg-[#F7F6F2] shadow-2xl sm:max-h-[calc(100svh-32px)] sm:w-[440px]"
            style={{ width: 'min(460px, calc(100vw - 24px))' }}
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#DCE0CF] px-5 py-4">
              <div>
                <p className="text-[13px] font-semibold uppercase tracking-[0.16em] text-[#173F35]">Added to your Pantry</p>
                <h2 className="mt-1.5 text-xl font-semibold tracking-tight text-[#202421]">Complete {pantrySetupItem.name}</h2>
                <p className="mt-1.5 text-xs leading-5 text-[#202421]/80">Add what you know now. This helps EPANTRY plan meals and shopping without guessing your stock.</p>
              </div>
              <button type="button" onClick={deferPantrySetupDetails} className="focus-ring grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[#DCE0CF] bg-white text-[#202421]/80 hover:bg-[#DCE0CF]/50" aria-label="Close and remind me later">
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="min-h-0 overflow-y-auto px-5 py-4">
              <div className="rounded-2xl border border-[#DCE0CF] bg-[#DCE0CF]/55 p-3.5">
                <p className="text-sm font-semibold text-emerald-950">{pantrySetupItem.name} is confirmed at home.</p>
                <p className="mt-1 text-xs leading-5 text-[#173F35]">Quantity is required here. Storage and use-soon are optional but useful.</p>
              </div>

              <div className="mt-4 grid gap-4">
                <label className="grid gap-2">
                  <span className="text-sm font-semibold text-[#202421]">How much do you have?</span>
                  <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-2">
                    <input type="number" min="0" step="any" value={setupQuantity} onChange={(event) => setSetupQuantity(event.target.value)} placeholder="500" className="focus-ring rounded-xl border border-[#DCE0CF] bg-white px-3 py-3 text-sm font-bold text-[#202421]" />
                    <select value={setupUnit} onChange={(event) => setSetupUnit(event.target.value)} className="focus-ring rounded-xl border border-[#DCE0CF] bg-white px-3 py-3 text-sm font-bold text-[#202421]">
                      <option value="g">g</option><option value="kg">kg</option><option value="ml">ml</option><option value="l">L</option><option value="pcs">pcs</option>
                    </select>
                  </div>
                </label>

                <label className="grid gap-2">
                  <span className="text-sm font-semibold text-[#202421]">Where is it stored?</span>
                  <select value={setupStorage} onChange={(event) => setSetupStorage(event.target.value)} className="focus-ring rounded-xl border border-[#DCE0CF] bg-white px-3 py-3 text-sm font-bold text-[#202421]">
                    <option value="pantry">Pantry</option><option value="fridge">Fridge</option><option value="freezer">Freezer</option><option value="counter">Counter</option>
                  </select>
                </label>

                <label className="grid gap-2">
                  <span className="text-sm font-semibold text-[#202421]">Use soon by</span>
                  <input type="date" value={setupUseSoon} onChange={(event) => setSetupUseSoon(event.target.value)} className="focus-ring rounded-xl border border-[#DCE0CF] bg-white px-3 py-3 text-sm font-bold text-[#202421]" />
                  <span className="text-xs leading-5 text-[#202421]/70">Optional household reminder — this is not treated as a verified expiry date.</span>
                </label>
              </div>

              {setupError ? <div className="mt-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-800">{setupError}</div> : null}
            </div>

            <div className="border-t border-[#DCE0CF] bg-white px-5 py-4">
              <button type="button" onClick={savePantrySetupDetails} disabled={setupSaving} className="focus-ring inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#173F35] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#173F35] disabled:cursor-not-allowed disabled:opacity-50">
                {setupSaving ? <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> : <Save size={17} aria-hidden="true" />}
                Save Pantry details
              </button>
              <button type="button" onClick={deferPantrySetupDetails} disabled={setupSaving} className="focus-ring mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#DCE0CF] bg-white px-4 py-3 text-sm font-semibold text-[#202421] transition hover:bg-[#F7F6F2] disabled:cursor-not-allowed disabled:opacity-50">
                <BellRing size={17} aria-hidden="true" />
                I'll do this later
              </button>
              <p className="mt-2 text-center text-[14px] leading-5 text-[#202421]/70">If you choose later, EPANTRY adds one notification that opens this exact Pantry item.</p>
            </div>
          </aside>
        </div>
      ) : null}

    </main>
  )
}