import { calculateListingEstimate } from './hostUnifiedListing.logic.js'
// A Host packet keeps its own governed identity while sharing customer detail routes.
// Suffix prevents same-name Host listings colliding with each other or catalog slugs.
export function publicHostSlug(record) {
  if (record?.publicSlug) return String(record.publicSlug)
  const base = String(record?.title || record?.packet?.title || 'host-food')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 110) || 'host-food'
  const id = String(record?._id || record?.id || '')
  return `${base}-${id.slice(-10)}`
}

// Existing approved records without snapshots remain publicly accessible.
// A newer submitted/draft/rejected revision NEVER changes the last approved read model.
export function publicHostListingFilter(extra = {}) {
  // EU trader traceability applies to sellable listings, not recipe-only Host content.
  const published = { $or: [
    { status: 'approved' },
    { publishedPacket: { $exists: true, $ne: null } },
  ] }
  const euSellerGate = { $or: [
    { euTraderVerifiedAtPublication: true },
    { type: { $nin: ['grocery', 'prepared_food'] },
      'packet.sellReadyMade': { $ne: true },
      'publishedPacket.sellReadyMade': { $ne: true } },
  ] }
  return { ...extra, deletedAt: null, moderationStatus: { $ne: 'restricted' },
    $and: [published, ...(process.env.EPANTRY_EU_MARKET_ENABLED === 'true' ? [euSellerGate] : [])] }
}
export function publishedHostRecord(record) {
  if (!record?.publishedPacket) return record
  return { ...record, status: 'approved', packet: record.publishedPacket,
    title: record.publishedTitle || record.publishedPacket.title || record.title,
    type: record.publishedType || record.publishedPacket.type || record.type }
}

// Public read model for approved Host listing packets. Never expose
// private Host-cost, inventory, delivery service-area or raw operational data.
// Explicit public projection: no costs, private evidence notes, or draft data.
export function publicHostFoodFacts(packet = {}) {
  const text = value => String(value ?? '').trim()
  const entries = [['energyKcal', 'Energy', 'kcal'], ['proteinG', 'Protein', 'g'],
    ['carbohydrateG', 'Carbohydrate', 'g'], ['fatG', 'Fat', 'g'],
    ['fiberG', 'Fibre', 'g'], ['sugarG', 'Sugar', 'g'], ['sodiumMg', 'Sodium', 'mg']]
  const source = packet.nutrition || {}
  const nutrients = entries.flatMap(([field, nutrientKey, unit]) => {
    const raw = source[field]
    if (raw == null || (typeof raw !== 'number' && typeof raw !== 'string') || text(raw) === '') return []
    const amount = Number(raw)
    return Number.isFinite(amount) && amount >= 0 ? [{ nutrientKey, amount, unit }] : []
  })
  const allergens = (Array.isArray(packet.allergens) ? packet.allergens : []).flatMap(item => {
    const allergenKey = text(item?.key)
    const rawType = text(item?.relationship)
    const relationType = rawType === 'does_not_contain' ? 'unknown' : rawType
    return allergenKey && ['contains', 'may_contain', 'does_not_contain', 'unknown'].includes(relationType)
      ? [{ allergenKey, relationType }] : []
  })
  return {
    nutrition: { basis: text(source.basis), servingSize: text(packet.servingSize), nutrients },
    allergens,
    allergenStatement: text(packet.labelDeclaration?.allergens),
    ingredientDeclarationText: text(packet.labelDeclaration?.ingredients),
    claimsText: text(packet.labelDeclaration?.claims),
    dietary: text(packet.dietary),
  }
}

export function publicListing(record) {
  const approved = publishedHostRecord(record)
  const packet = approved.packet || {}
  const commercial = approved.type === 'grocery' || approved.type === 'prepared_food' || packet.sellReadyMade
  const approvedIngredientCosts = packet.shareRecipe ? calculateListingEstimate(packet).ingredientLines : []
  return {
    id: String(record._id), slug: publicHostSlug(record), title: approved.title, type: approved.type,
    host: record.publicHost || null,
    verifiedTrader: record.publicTrader || null,
    category: packet.category,
    grocerySubcategory: approved.type === 'grocery' ? (packet.grocerySubcategory || '') : '',
    packagingType: approved.type === 'grocery' ? (packet.packagingType || '') : '',
    description: packet.description, images: packet.images || [],
    videoUrl: packet.videoUrl || '', brandName: packet.brandName || '',
    countryOfOrigin: packet.countryOfOrigin || '', regionOfOrigin: packet.regionOfOrigin || '',
    localRecipeName: packet.localRecipeName || '', localRecipeLanguage: packet.localRecipeLanguage || '',
    englishNameReading: packet.englishNameReading || '',
    productFamily: approved.type === 'grocery' ? (packet.productFamily || '') : '',
    manufacturerPacker: approved.type === 'grocery' ? (packet.manufacturerPacker || '') : '',
    unitsPerPack: approved.type === 'grocery' ? (packet.unitsPerPack ?? null) : null,
    servingSize: approved.type === 'grocery' ? (packet.servingSize || '') : '',
    ingredientDeclarationText: approved.type === 'grocery'
      ? String(packet.labelDeclaration?.ingredients || '').trim() : '',
    barcode: approved.type === 'grocery' ? (packet.selling?.barcode || '') : '',
    // Only resolved from a published canonical ProductVersion by the public route.
    canonicalPackId: record.verifiedPackId || null,
    // Link to the existing canonical product screen, whose Marketplace controls
    // perform live seller, price, inventory and serviceability checks.
    marketplaceProductPath: record.verifiedProductPath || null,
    packQuantity: approved.type === 'grocery' ? (packet.selling?.packQuantity ?? null) : null,
    packUnit: approved.type === 'grocery' ? (packet.selling?.packUnit || '') : '',
    cuisine: approved.type === 'grocery' ? '' : (packet.cuisine || ''),
    preparationMinutes: approved.type === 'grocery' ? null : (packet.preparationMinutes ?? null),
    cookingMinutes: approved.type === 'grocery' ? null : (packet.cookingMinutes ?? null),
    shareRecipe: Boolean(packet.shareRecipe), sellReadyMade: Boolean(packet.sellReadyMade),
    // Only publish the fulfillment MODE, never private coverage or Host operational data.
    fulfillmentType: commercial ? (packet.delivery?.fulfillment === 'pickup' ? 'pickup' : 'delivery') : null,
    baseServings: packet.shareRecipe ? packet.baseServings : null,
    difficulty: approved.type === 'grocery' || !packet.shareRecipe ? '' : (packet.difficulty || 'not_declared'),
    // Full quantities and preparation instructions are private unless the
    // Host has explicitly chosen to share the approved recipe.
    ingredients: (packet.shareRecipe ? packet.ingredients : [])?.map((item, index) => ({
      name: item.name, quantity: item.quantity, unit: item.unit, imageUrl: item.imageUrl,
      role: item.role || 'main', preparationState: item.preparationState || '',
      scalingRule: item.scalingRule || 'proportional',
      // Publish ONLY the cost of the ingredient quantity used in the approved,
      // explicitly shared recipe. Never reveal the Host's purchased-pack price,
      // pack quantity, supplier or any unapproved revision.
      estimatedIngredientCost: approvedIngredientCosts[index]?.estimatedCost ?? null,
    })) || [],
    steps: packet.shareRecipe ? packet.steps?.map((item) => ({ instruction: item.instruction, timerMinutes: item.timerMinutes, imageUrl: item.imageUrl })) || [] : [],
    nutrition: packet.nutrition ? {
      basis: packet.nutrition.basis,
      energyKcal: packet.nutrition.energyKcal, proteinG: packet.nutrition.proteinG,
      carbohydrateG: packet.nutrition.carbohydrateG, fatG: packet.nutrition.fatG,
      fiberG: packet.nutrition.fiberG, sugarG: packet.nutrition.sugarG, sodiumMg: packet.nutrition.sodiumMg,
    } : null,
    allergens: (Array.isArray(packet.allergens) ? packet.allergens : []).map(item => ({ key: String(item?.key || ''), relationship: item?.relationship === 'does_not_contain' ? 'unknown' : item?.relationship })), dietary: packet.dietary || '',
    offer: commercial ? {
      declaredPrice: packet.selling?.salePrice ?? null,
      ...(approved.type === 'grocery' ? { declaredListPrice: packet.selling?.listPrice ?? null } : {}),
      currency: 'INR', purchasable: false,
    } : null,
    ...(approved.type === 'grocery' ? { foodFacts: publicHostFoodFacts(packet) } : {}),
    foodEvidenceStatus: 'host_declared_unverified',
    approvedAt: record.approvedAt,
  }
}
