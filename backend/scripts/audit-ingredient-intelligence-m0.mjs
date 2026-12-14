/** EPANTRY Ingredient Intelligence M0: read-only baseline.
 * Save as backend/scripts/audit-ingredient-intelligence-m0.mjs.
 * No model registration, collection creation, indexes, writes, API calls or seed data.
 * Run from backend with existing MongoDB configuration (prefer a read-only DB user).
 */
import assert from 'node:assert/strict'

const SCOPES = ['ingredients', 'allergens', 'ingredientRelations', 'evidenceSources',
  'ruleProfiles', 'foodCalculations', 'recipeIngredients', 'recipeVersions', 'productVersions',
  'hostUnifiedListingPackets', 'pantryItems']
const id = value => value == null ? '' : String(value).trim().toLowerCase()
const isId = value => /^[a-f0-9]{24}$/.test(id(value))
const list = value => Array.isArray(value) ? value : []
const present = value => typeof value === 'string' && Boolean(value.trim())
// Diagnostic only; never use this key to merge records or resolve allergens.
// Keep combining marks so Hindi and other scripts do not lose distinctions.
const key = value => typeof value === 'string' ? value.normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim() : ''
const refCounters = () => ({ total: 0, missing: 0, invalid: 0, dangling: 0, inactive: 0, active: 0, unavailable: 0 })
function countRef(counters, value, index) {
  counters.total++
  if (!id(value)) counters.missing++
  else if (!isId(value)) counters.invalid++
  else if (!index) counters.unavailable++
  else if (!index.has(id(value))) counters.dangling++
  else if (index.get(id(value)).status !== 'active') counters.inactive++
  else counters.active++
}
function inspectCanonical(rows) {
  const index = new Map(rows.map(row => [id(row._id), row]))
  const names = new Map(), slugs = new Map()
  const parent = refCounters()
  let active = 0, withAliases = 0, withParent = 0, missingName = 0, missingSlug = 0
  for (const row of rows) {
    if (row.status === 'active') {
      active++
      if (list(row.aliases).some(present)) withAliases++
      if (!key(row.canonicalName)) missingName++
      if (!present(row.slug)) missingSlug++
      for (const name of [row.canonicalName, ...list(row.aliases)]) {
        const k = key(name)
        if (!k) continue
        if (!names.has(k)) names.set(k, new Set())
        names.get(k).add(id(row._id))
      }
    }
    if (present(row.slug)) slugs.set(row.slug, (slugs.get(row.slug) || 0) + 1)
    if (id(row.parentId)) { withParent++; countRef(parent, row.parentId, index) }
  }
  // Iterative graph check; count each cycle exactly once, including self links.
  const done = new Set(); let cycles = 0, cycleNodes = 0
  for (const start of index.keys()) {
    if (done.has(start)) continue
    const path = new Map(); let cur = start
    while (index.has(cur) && !done.has(cur)) {
      if (path.has(cur)) { cycles++; cycleNodes += path.size - path.get(cur); break }
      path.set(cur, path.size); cur = id(index.get(cur).parentId)
    }
    for (const node of path.keys()) done.add(node)
  }
  return { index, summary: { total: rows.length, active, withAliases, withParent, missingName, missingSlug,
    ambiguousActiveNameKeys: [...names.values()].filter(ids => ids.size > 1).length,
    duplicateSlugKeys: [...slugs.values()].filter(n => n > 1).length,
    parentReferences: parent, cycles, cycleNodes } }
}
function inspectHostPacket(packet, out, canonical) {
  out.packets++
  if (!packet || typeof packet !== 'object') { out.missingPacket++; return }
  if (packet.type === 'grocery') {
    out.groceryPackets++
    if (!present(packet.labelDeclaration?.ingredients)) out.groceryWithoutIngredientText++
    if (!present(packet.labelDeclaration?.allergens) && !list(packet.allergens).length) out.groceryWithoutAllergenDeclaration++
  }
  for (const row of list(packet.ingredients)) countRef(out.ingredientReferences, row?.canonicalIngredientId, canonical)
  for (const row of list(packet.allergens)) {
    if (row?.relationship === 'does_not_contain') out.explicitAbsenceDeclarations++
    if (row?.relationship === 'unknown') out.unknownDeclarations++
  }
}
const hostCounters = () => ({ packets: 0, missingPacket: 0, groceryPackets: 0,
  groceryWithoutIngredientText: 0, groceryWithoutAllergenDeclaration: 0,
  explicitAbsenceDeclarations: 0, unknownDeclarations: 0, ingredientReferences: refCounters() })

async function audit(db) {
  const collectionNames = (await db.listCollections({}, { nameOnly: true }).toArray()).map(x => x.name)
  const scopes = {}
  for (const wanted of SCOPES) {
    const matches = collectionNames.filter(name => name.toLowerCase() === wanted.toLowerCase())
    if (matches.length > 1) throw new Error('Ambiguous collection names: ' + wanted)
    scopes[wanted] = matches[0] || null
  }
  const c = name => scopes[name] ? db.collection(scopes[name]) : null
  const scan = (name, projection, filter = {}) => c(name)?.find(filter, { projection, maxTimeMS: 120000, batchSize: 500 })
  const counts = {}
  for (const name of SCOPES) counts[name] = c(name) ? await c(name).countDocuments({}, { maxTimeMS: 120000 }) : null
  const canonicalRows = []
  if (c('ingredients')) for await (const row of scan('ingredients', { canonicalName: 1, aliases: 1, parentId: 1, slug: 1, status: 1 })) canonicalRows.push(row)
  const canonical = inspectCanonical(canonicalRows)
  const ci = c('ingredients') ? canonical.index : null
  const allergenIndex = new Map(), evidenceIds = new Set()
  if (c('allergens')) for await (const row of scan('allergens', { status: 1 })) allergenIndex.set(id(row._id), row)
  if (c('evidenceSources')) for await (const row of scan('evidenceSources', { _id: 1 })) evidenceIds.add(id(row._id))
  const relations = { total: 0, active: 0, activeWithoutSource: 0, activeDanglingSource: 0,
    activeNotVerifiedSource: 0, activeIngredientReferences: refCounters(), activeAllergenReferences: refCounters(), activeIngredientCoverage: null }
  const mapped = new Set()
  if (c('ingredientRelations')) for await (const row of scan('ingredientRelations', { status: 1, evidenceSourceId: 1, evidenceState: 1, canonicalIngredientId: 1, allergenId: 1 })) {
    relations.total++
    if (row.status !== 'active') continue
    relations.active++
    countRef(relations.activeIngredientReferences, row.canonicalIngredientId, ci)
    countRef(relations.activeAllergenReferences, row.allergenId, c('allergens') ? allergenIndex : null)
    if (!id(row.evidenceSourceId)) relations.activeWithoutSource++
    else if (c('evidenceSources') && !evidenceIds.has(id(row.evidenceSourceId))) relations.activeDanglingSource++
    if (row.evidenceState !== 'verified_source') relations.activeNotVerifiedSource++
    if (ci?.get(id(row.canonicalIngredientId))?.status === 'active') mapped.add(id(row.canonicalIngredientId))
  }
  if (ci && c('ingredientRelations')) relations.activeIngredientCoverage = { withAnyActiveMapping: mapped.size,
    withoutActiveMapping: canonical.summary.active - mapped.size, note: 'Coverage only; mapping presence is not verified allergen completeness.' }
  const recipe = refCounters(), pantry = refCounters(), product = { versions: 0, publishedStatusVersions: 0, publishedWithoutStructuredIngredients: 0,
    publishedWithoutIngredientText: 0, publishedIngredientReferences: refCounters() }
  if (c('recipeIngredients')) for await (const row of scan('recipeIngredients', { canonicalIngredientId: 1 })) countRef(recipe, row.canonicalIngredientId, ci)
  if (c('pantryItems')) for await (const row of scan('pantryItems', { canonicalIngredientId: 1 })) countRef(pantry, row.canonicalIngredientId, ci)
  if (c('productVersions')) for await (const row of scan('productVersions', { publicationStatus: 1, 'ingredients.ingredientId': 1, ingredientDeclarationText: 1 })) {
    product.versions++
    if (row.publicationStatus !== 'published') continue
    product.publishedStatusVersions++
    if (!list(row.ingredients).length) product.publishedWithoutStructuredIngredients++
    if (!present(row.ingredientDeclarationText)) product.publishedWithoutIngredientText++
    for (const line of list(row.ingredients)) countRef(product.publishedIngredientReferences, line?.ingredientId, ci)
  }
  const host = { currentPackets: hostCounters(), approvedSnapshotCandidates: hostCounters() }
  const euEnabled = process.env.EPANTRY_EU_MARKET_ENABLED === 'true'
  if (c('hostUnifiedListingPackets')) for await (const row of scan('hostUnifiedListingPackets', {
    status: 1, type: 1, publishedType: 1, moderationStatus: 1, deletedAt: 1, euTraderVerifiedAtPublication: 1,
    'packet.type': 1, 'packet.sellReadyMade': 1, 'packet.ingredients.canonicalIngredientId': 1, 'packet.allergens.relationship': 1,
    'packet.labelDeclaration.ingredients': 1, 'packet.labelDeclaration.allergens': 1,
    'publishedPacket.type': 1, 'publishedPacket.sellReadyMade': 1, 'publishedPacket.ingredients.canonicalIngredientId': 1,
    'publishedPacket.allergens.relationship': 1, 'publishedPacket.labelDeclaration.ingredients': 1, 'publishedPacket.labelDeclaration.allergens': 1,
  })) {
    inspectHostPacket(row.packet, host.currentPackets, ci)
    const allowedEU = !euEnabled || row.euTraderVerifiedAtPublication === true ||
      (!['grocery', 'prepared_food'].includes(row.type) && row.packet?.sellReadyMade !== true && row.publishedPacket?.sellReadyMade !== true)
    if (!row.deletedAt && row.moderationStatus !== 'restricted' && allowedEU && (row.publishedPacket || row.status === 'approved')) {
      inspectHostPacket(row.publishedPacket || row.packet, host.approvedSnapshotCandidates, ci)
    }
  }
  return { module: 'M0', capturedAt: new Date().toISOString(), readOnly: true, databaseWrites: 0,
    collectionCounts: counts, missingCollections: SCOPES.filter(name => !scopes[name]),
    canonical: ci ? canonical.summary : null, relations: c('ingredientRelations') ? relations : null,
    recipeReferences: c('recipeIngredients') ? recipe : null,
    pantryReferences: c('pantryItems') ? pantry : null, product: c('productVersions') ? product : null,
    host: c('hostUnifiedListingPackets') ? host : null,
    notes: ['Counts are aggregate, not a consistent transactional snapshot; use a quiet window.',
      'Missing collection is null, not proof of zero records. Case-insensitive discovery rejects ambiguous collection names.',
      'Published status and approved snapshot candidates are not a full storefront availability audit.',
      'Missing pantry ingredient ID can be valid for a pack-only item; missing product ingredient ID is a review candidate.',
      'No allergen safety or absence inferred. No automatic merge or migration performed.'] }
}

async function selfTest() {
  const a = '000000000000000000000001', b = '000000000000000000000002', d = '000000000000000000000003'
  const rows = [{ _id: a, status: 'active', canonicalName: 'Eggplant', aliases: ['Brinjal', 'Brinjal'], slug: 'eggplant', parentId: b },
    { _id: b, status: 'active', canonicalName: 'Brinjal', slug: 'brinjal', parentId: a },
    { _id: d, status: 'retired', canonicalName: 'Other', slug: 'other' }]
  const s = inspectCanonical(rows)
  assert.equal(s.summary.ambiguousActiveNameKeys, 1)
  assert.equal(s.summary.cycles, 1); assert.equal(s.summary.cycleNodes, 2)
  assert.equal(inspectCanonical([{ ...rows[0], parentId: a }]).summary.cycles, 1)
  assert.notEqual(key('दाल'), key('दल'))
  const r = refCounters()
  for (const value of [a, d, null, 'bad', '000000000000000000000004']) countRef(r, value, s.index)
  countRef(r, a, null)
  assert.deepEqual(r, { total: 6, missing: 1, invalid: 1, dangling: 1, inactive: 1, active: 1, unavailable: 1 })
  const h = hostCounters(); inspectHostPacket({ type: 'grocery', allergens: [{ relationship: 'unknown' }] }, h, s.index)
  assert.equal(h.groceryWithoutIngredientText, 1); assert.equal(h.groceryWithoutAllergenDeclaration, 0); assert.equal(h.unknownDeclarations, 1)
  // Fake driver exposes read operations only. No DB credentials required.
  const sample = { ingredients: rows, ingredientRelations: [{ status: 'active', canonicalIngredientId: a, allergenId: b }],
    hostUnifiedListingPackets: [{ status: 'submitted_for_review', packet: { type: 'kitchen_recipe', ingredients: [{ canonicalIngredientId: null }] },
      publishedPacket: { type: 'kitchen_recipe', ingredients: [{ canonicalIngredientId: a }] } }] }
  const db = { listCollections: () => ({ toArray: async () => Object.keys(sample).map(name => ({ name })) }),
    collection: name => ({ countDocuments: async () => sample[name].length, find: () => sample[name] }) }
  const result = await audit(db)
  assert.equal(result.databaseWrites, 0); assert.equal(result.recipeReferences, null)
  assert.equal(result.host.currentPackets.ingredientReferences.missing, 1)
  assert.equal(result.host.approvedSnapshotCandidates.ingredientReferences.active, 1)
  assert.equal(result.relations.activeIngredientCoverage.withAnyActiveMapping, 1)
  console.log('M0 self-test passed (in-memory fixtures; no MongoDB connection).')
}

let client
try {
  const args = process.argv.slice(2)
  if (args.length === 1 && args[0] === '--self-test') await selfTest()
  else if (args.length === 1 && args[0] === '--baseline') {
    const { default: dotenv } = await import('dotenv')
    dotenv.config({ quiet: true })
    const { readSecretFromBoundary } = await import('../src/integrations/secrets/secretsBoundary.service.js')
    const { default: mongoose } = await import('mongoose')
    client = new mongoose.mongo.MongoClient(readSecretFromBoundary('MONGODB_URI', { required: true }), { serverSelectionTimeoutMS: 15000 })
    await client.connect()
    const report = await audit(client.db())
    console.log(JSON.stringify(report, null, 2))
  } else { console.error('Usage: node scripts/audit-ingredient-intelligence-m0.mjs --self-test | --baseline'); process.exitCode = 2 }
} catch (error) {
  // Do not output connection strings, document contents or secret-bearing stack traces.
  console.error('M0 audit failed. Error type:', error?.name || 'Error', 'Code:', typeof error?.code === 'number' ? error.code : 'n/a')
  process.exitCode = 1
} finally {
  if (client) await client.close()
}
