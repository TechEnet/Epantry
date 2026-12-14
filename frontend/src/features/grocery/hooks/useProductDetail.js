import { getPublicHostListing, getPublicHostListingBySlug } from '../../host/services/hostUnifiedListing.service'
import { hostListingIdFromSlug, isHostDetailSlug, hostListingAsGrocery } from '../../host/services/approvedHostDetail.adapter'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'

import {
  getCatalogProduct,
} from '../services/catalog.service'

function getErrorMessage(
  error,
) {
  return (
    error?.response
      ?.data
      ?.message ||
    error?.message ||
    'Unable to load this Product.'
  )
}

// A second approved read path for managed grocery details only. This never
// changes the catalog product, its pack, purchase eligibility or verified facts.
function managedListingId(slug) {
  return /^epantry-listing-([a-f0-9]{24})--approved[-_]host[-_]listing--single[-_]prepared[-_]pack$/i
    .exec(String(slug || ''))?.[1]?.toLowerCase() || ''
}

function hasFoodFacts(facts) {
  return Boolean(facts && (facts.nutrition?.nutrients?.length ||
    facts.nutrition?.basis || facts.nutrition?.servingSize || facts.allergens?.length ||
    facts.ingredientDeclarationText || facts.allergenStatement || facts.claimsText || facts.dietary || facts.ingredientReview))
}

async function recoverManagedFoodFacts(product, slug) {
  const id = managedListingId(slug)
  if (!id || !product || managedListingId(product.slug) !== id || hasFoodFacts(product.hostFoodFacts)) return product
  try {
    const { listing } = await getPublicHostListing(id) || {}
    if (!listing || listing.type !== 'grocery' || String(listing.id || '').toLowerCase() !== id) return product
    const expectedPath = `/grocery/product/${product.slug}`
    const samePack = Boolean(product.packId && listing.canonicalPackId && String(product.packId) === String(listing.canonicalPackId))
    const samePath = listing.marketplaceProductPath === expectedPath
    // Reject an explicitly conflicting link even when one field matches.
    if (listing.canonicalPackId && !samePack || listing.marketplaceProductPath && !samePath || !samePack && !samePath) return product
    if (!hasFoodFacts(listing.foodFacts)) return product
    return { ...product, hostFoodFacts: listing.foodFacts }
  } catch {
    // Optional fallback failure must not break an otherwise valid product page.
    return product
  }
}

export function useProductDetail(
  productSlug,
) {
  const [
    product,
    setProduct,
  ] =
    useState(null)

  const [
    loading,
    setLoading,
  ] =
    useState(
      Boolean(
        productSlug,
      ),
    )

  const [
    error,
    setError,
  ] =
    useState(null)

  const requestSequence =
    useRef(0)

  const loadProduct =
    useCallback(
      async () => {
        const normalizedSlug =
          String(
            productSlug ||
              '',
          ).trim()

        if (
          !normalizedSlug
        ) {
          setProduct(
            null,
          )

          setLoading(
            false,
          )

          setError(
            null,
          )

          return
        }

        const sequence =
          requestSequence
            .current +
          1

        requestSequence.current =
          sequence

        setLoading(
          true,
        )

        setError(
          null,
        )

        try {
          const hostId = hostListingIdFromSlug(normalizedSlug)
          const result = hostId
            ? { product: hostListingAsGrocery((await getPublicHostListing(hostId))?.listing) }
            : isHostDetailSlug(normalizedSlug)
              ? { product: hostListingAsGrocery((await getPublicHostListingBySlug(normalizedSlug))?.listing) }
              : await getCatalogProduct(normalizedSlug)

          if (
            requestSequence
              .current !==
            sequence
          ) {
            return
          }

          const resolvedProduct = !hostId && !isHostDetailSlug(normalizedSlug)
            ? await recoverManagedFoodFacts(result.product, normalizedSlug)
            : result.product

          if (requestSequence.current !== sequence) return
          setProduct(resolvedProduct)
        } catch (requestError) {
          if (
            requestSequence
              .current !==
            sequence
          ) {
            return
          }

          setProduct(
            null,
          )

          setError(
            getErrorMessage(
              requestError,
            ),
          )
        } finally {
          if (
            requestSequence
              .current ===
            sequence
          ) {
            setLoading(
              false,
            )
          }
        }
      },
      [
        productSlug,
      ],
    )

  useEffect(
    () => {
      loadProduct()
    },
    [
      loadProduct,
    ],
  )

  return {
    product,

    loading,

    error,

    refresh:
      loadProduct,
  }
}

export default useProductDetail
