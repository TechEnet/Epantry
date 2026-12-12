import { connectDatabase, disconnectDatabase } from '../src/config/db.js'
import { Category } from '../src/modules/catalog/catalog.models.js'

// Only rename the automatically generated catalog category. Keep the slug,
// ID, relationships, products, brand identity, and publication state intact.
const legacyName = /^\s*host[\s_-]+grocery\s*$/i
const filter = { slug: 'epantry-host-grocery', name: legacyName }
const apply = process.argv.includes('--apply')
const dryRun = process.argv.includes('--dry-run')
const confirmed = process.argv.includes('--confirm=RENAME_GROCERY_LABEL')

async function main() {
  if (apply && (dryRun || !confirmed)) {
    throw new Error('Use --apply --confirm=RENAME_GROCERY_LABEL to rename, or --dry-run to preview.')
  }
  await connectDatabase()
  const matches = await Category.find(filter).select('_id slug name').lean()
  console.log(apply ? 'APPLY: generated grocery category label' : 'DRY RUN: no data will be changed')
  console.table(matches.map(({ _id, slug, name }) => ({ id: String(_id), slug, before: name, after: 'Grocery' })))
  console.log(`Matching categories: ${matches.length}`)
  const otherMatches = await Category.countDocuments({ slug: { $ne: 'epantry-host-grocery' }, name: legacyName })
  if (otherMatches) console.warn(`Other categories with the old label: ${otherMatches}. Not modified; review their identity separately.`)
  if (!apply) return
  const result = await Category.updateMany(filter, { $set: { name: 'Grocery' } }, { runValidators: true, timestamps: false })
  console.log(`Matched: ${result.matchedCount}; renamed: ${result.modifiedCount}`)
  const remaining = await Category.countDocuments(filter)
  if (remaining) throw new Error(`Old generated category labels still remaining: ${remaining}`)
  console.log('Generated grocery category label verified. No products or accounts changed.')
}

try {
  await main()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  await disconnectDatabase()
}
