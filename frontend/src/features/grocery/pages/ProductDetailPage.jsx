import { useDetailSeo, seoPath, seoDescription, buildProductSchema } from '../../seo/pageSeo'
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  ChevronDown,
  Factory,
  Globe2,
  Images,
  MapPin,
  Minus,
  Package,
  Plus,
  Search,
  ShieldCheck,
  ShoppingCart,
  Store,
  X,
  ZoomIn,
} from "lucide-react";

import { useEffect, useMemo, useRef, useState } from "react";
import { apiClient } from "../../../api/apiClient";
import { publicImageProps } from "../../../lib/publicMediaDelivery";

import { Link, useParams } from "react-router-dom";

import EmptyState from "../../../components/common/EmptyState";

import {
  createCommerceIdempotencyKey,
  createDirectMarketplaceCart,
  getCommerceErrorMessage,
  updateDirectMarketplaceCartItem,
} from "../../commerce/services/commerce.service";

import { getPublicPackOffers } from "../../marketplace/services/marketplace.service";

import useProductDetail from "../hooks/useProductDetail";
import { ProductAllergenDisclosure } from "../../foodIntelligence/components/FoodIntelligencePanel";

import { useCurrentLocation } from "../../location/hooks/useCurrentLocation";
import { useLocationStore } from "../../location/store/location.store";

import {
  getCatalogCategoryProducts,
  getCatalogProducts,
} from "../services/catalog.service";

import { listPublicRecipes } from "../../recipes/services/recipe.service";

import { openAvailabilityNotifyModal } from "../../notifications/components/AvailabilityNotifyModal";

import SponsoredCampaignSlot from "../../retailMedia/components/SponsoredCampaignSlot";
import BookmarkButton from "../../bookmarks/components/BookmarkButton";
import { getPublicHostListing } from "../../host/services/hostUnifiedListing.service";

function formatQuantity(quantity) {
  if (!quantity || quantity.value === undefined || quantity.value === null) {
    return "Not declared";
  }

  return `${quantity.value} ${quantity.unit || ""}`.trim();
}

const CODE128_PATTERNS = [
  "212222",
  "222122",
  "222221",
  "121223",
  "121322",
  "131222",
  "122213",
  "122312",
  "132212",
  "221213",
  "221312",
  "231212",
  "112232",
  "122132",
  "122231",
  "113222",
  "123122",
  "123221",
  "223211",
  "221132",
  "221231",
  "213212",
  "223112",
  "312131",
  "311222",
  "321122",
  "321221",
  "312212",
  "322112",
  "322211",
  "212123",
  "212321",
  "232121",
  "111323",
  "131123",
  "131321",
  "112313",
  "132113",
  "132311",
  "211313",
  "231113",
  "231311",
  "112133",
  "112331",
  "132131",
  "113123",
  "113321",
  "133121",
  "313121",
  "211331",
  "231131",
  "213113",
  "213311",
  "213131",
  "311123",
  "311321",
  "331121",
  "312113",
  "312311",
  "332111",
  "314111",
  "221411",
  "431111",
  "111224",
  "111422",
  "121124",
  "121421",
  "141122",
  "141221",
  "112214",
  "112412",
  "122114",
  "122411",
  "142112",
  "142211",
  "241211",
  "221114",
  "413111",
  "241112",
  "134111",
  "111242",
  "121142",
  "121241",
  "114212",
  "124112",
  "124211",
  "411212",
  "421112",
  "421211",
  "212141",
  "214121",
  "412121",
  "111143",
  "111341",
  "131141",
  "114113",
  "114311",
  "411113",
  "411311",
  "113141",
  "114131",
  "311141",
  "411131",
  "211412",
  "211214",
  "211232",
  "2331112",
];

function normalizeBarcodeValue(value) {
  return String(value || "")
    .replace(/\D/g, "")
    .trim();
}

function buildCode128Bars(value) {
  const digits = normalizeBarcodeValue(value);

  if (!digits) {
    return null;
  }

  const startCode = 104;
  const values = Array.from(digits).map(
    (character) => character.charCodeAt(0) - 32
  );

  const checksum =
    (startCode +
      values.reduce((sum, code, index) => sum + code * (index + 1), 0)) %
    103;

  const encodedValues = [startCode, ...values, checksum, 106];

  const quietZone = 10;
  let x = quietZone;
  const bars = [];

  encodedValues.forEach((code) => {
    const pattern = CODE128_PATTERNS[code];

    if (!pattern) {
      return;
    }

    Array.from(pattern).forEach((moduleWidth, index) => {
      const width = Number(moduleWidth);

      if (index % 2 === 0) {
        bars.push({
          x,
          width,
        });
      }

      x += width;
    });
  });

  return {
    digits,
    bars,
    width: x + quietZone,
  };
}

function ProductBarcode({ value, compact = false }) {
  const barcode = buildCode128Bars(value);

  if (!barcode) {
    return (
      <span className="text-xs font-bold text-stone-500">Not declared</span>
    );
  }

  const barHeight = compact ? 42 : 56;

  const textY = barHeight + 15;

  return (
    <div className="w-full max-w-[320px]">
      <svg
        viewBox={`0 0 ${barcode.width} ${barHeight + 22}`}
        className="block h-auto w-full"
        role="img"
        aria-label={`Barcode ${barcode.digits}`}
        preserveAspectRatio="xMinYMid meet"
        shapeRendering="crispEdges"
      >
        <rect width={barcode.width} height={barHeight + 22} fill="white" />

        {barcode.bars.map((bar, index) => (
          <rect
            key={`${bar.x}-${index}`}
            x={bar.x}
            y="2"
            width={bar.width}
            height={barHeight}
            fill="#111827"
          />
        ))}

        <text
          x={barcode.width / 2}
          y={textY}
          textAnchor="middle"
          fontSize={compact ? 8 : 10}
          fontWeight="700"
          letterSpacing="1.4"
          fill="#292524"
        >
          {barcode.digits}
        </text>
      </svg>
    </div>
  );
}

const COUNTRY_META = {
  india: { code: "IN", cuisine: "Indian" },
  japan: { code: "JP", cuisine: "Japanese" },
  china: { code: "CN", cuisine: "Chinese" },
  italy: { code: "IT", cuisine: "Italian" },
  mexico: { code: "MX", cuisine: "Mexican" },
  thailand: { code: "TH", cuisine: "Thai" },
  france: { code: "FR", cuisine: "French" },
  spain: { code: "ES", cuisine: "Spanish" },
  greece: { code: "GR", cuisine: "Greek" },
  turkey: { code: "TR", cuisine: "Turkish" },
  vietnam: { code: "VN", cuisine: "Vietnamese" },
  indonesia: { code: "ID", cuisine: "Indonesian" },
  malaysia: { code: "MY", cuisine: "Malaysian" },
  singapore: { code: "SG", cuisine: "Singaporean" },
  "south korea": { code: "KR", cuisine: "Korean" },
  korea: { code: "KR", cuisine: "Korean" },
  "united states": { code: "US", cuisine: "American" },
  "united states of america": { code: "US", cuisine: "American" },
  usa: { code: "US", cuisine: "American" },
  canada: { code: "CA", cuisine: "Canadian" },
  brazil: { code: "BR", cuisine: "Brazilian" },
  argentina: { code: "AR", cuisine: "Argentinian" },
  peru: { code: "PE", cuisine: "Peruvian" },
  australia: { code: "AU", cuisine: "Australian" },
  "new zealand": { code: "NZ", cuisine: "New Zealand" },
  germany: { code: "DE", cuisine: "German" },
  portugal: { code: "PT", cuisine: "Portuguese" },
  netherlands: { code: "NL", cuisine: "Dutch" },
  belgium: { code: "BE", cuisine: "Belgian" },
  switzerland: { code: "CH", cuisine: "Swiss" },
  austria: { code: "AT", cuisine: "Austrian" },
  ireland: { code: "IE", cuisine: "Irish" },
  "united kingdom": { code: "GB", cuisine: "British" },
  uk: { code: "GB", cuisine: "British" },
  egypt: { code: "EG", cuisine: "Egyptian" },
  morocco: { code: "MA", cuisine: "Moroccan" },
  lebanon: { code: "LB", cuisine: "Lebanese" },
  israel: { code: "IL", cuisine: "Israeli" },
  "saudi arabia": { code: "SA", cuisine: "Saudi Arabian" },
  "united arab emirates": { code: "AE", cuisine: "Emirati" },
  uae: { code: "AE", cuisine: "Emirati" },
  pakistan: { code: "PK", cuisine: "Pakistani" },
  bangladesh: { code: "BD", cuisine: "Bangladeshi" },
  "sri lanka": { code: "LK", cuisine: "Sri Lankan" },
  nepal: { code: "NP", cuisine: "Nepalese" },
};

function normalizeCountryKey(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const ISO_ALPHA2_CODES =
  `AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`.split(
    " "
  );

function findCountryCodeByDisplayName(value) {
  const key = normalizeCountryKey(value);

  if (
    !key ||
    typeof Intl === "undefined" ||
    typeof Intl.DisplayNames !== "function"
  ) {
    return "";
  }

  try {
    const displayNames = new Intl.DisplayNames(["en"], { type: "region" });

    return (
      ISO_ALPHA2_CODES.find(
        (code) => normalizeCountryKey(displayNames.of(code)) === key
      ) || ""
    );
  } catch {
    return "";
  }
}

function resolveCountryMeta(value) {
  const raw = String(value || "").trim();
  const key = normalizeCountryKey(raw);

  if (!raw) {
    return {
      name: "",
      code: "",
      cuisine: "",
      flag: "🌍",
    };
  }

  const directCode = /^[a-z]{2}$/i.test(raw) ? raw.toUpperCase() : "";

  const known = COUNTRY_META[key] || null;

  const code =
    directCode || known?.code || findCountryCodeByDisplayName(raw) || "";

  const flag =
    code.length === 2
      ? String.fromCodePoint(
          ...Array.from(code).map(
            (character) => 127397 + character.charCodeAt(0)
          )
        )
      : "🌍";

  return {
    name: raw,
    code,
    cuisine: known?.cuisine || "",
    flag,
  };
}

function countryDescription(countryName) {
  const country = String(countryName || "").trim();

  if (!country) {
    return [];
  }

  return [
    `${country} has its own regional food traditions, ingredients, and production practices.`,
    `Foods grown, prepared, or packed there can vary significantly by region and producer.`,
    `EPANTRY shows the published country-of-origin record and connects other listings from the same country when they are available.`,
  ];
}

function recipeCountryCuisine(item) {
  return String(item?.dish?.cuisine || item?.recipe?.cuisine || "").trim();
}

function getCountryRecipeName(item) {
  return item?.dish?.name || item?.recipe?.title || "Recipe";
}

function getCountryRecipePath(item) {
  return (
    item?.path ||
    `/recipes/${encodeURIComponent(
      item?.dish?.slug || item?.recipe?.slug || ""
    )}`
  );
}

function getCountryRecipeImage(item) {
  return item?.dish?.heroImageUrl || item?.recipe?.heroImageUrl || "";
}

const FLOATING_MARKETPLACE_CART_KEY = "epantry-floating-marketplace-cart";

function readFloatingMarketplaceCart() {
  try {
    const raw = window.sessionStorage.getItem(FLOATING_MARKETPLACE_CART_KEY);

    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw);

    if (!parsed?.cartId || !Array.isArray(parsed?.items)) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

function mapMarketplaceCartItems(result) {
  return (Array.isArray(result?.items) ? result.items : []).map((item) => ({
    id: item.id || item.packId || item.displayName,
    packId: item.packId || "",
    offerId: item.offerId || "",
    organizationId: item.organizationId || "",
    sellerName: item.sellerName || "Marketplace Host",
    name: item.displayName || "Product",
    quantity: Number(item.packCount || 1),
  }));
}

function saveFloatingMarketplaceCart({
  cartId,
  items,
  pincode = "",
  fulfillmentType = "delivery",
}) {
  try {
    window.sessionStorage.setItem(
      FLOATING_MARKETPLACE_CART_KEY,
      JSON.stringify({
        cartId,
        items,
        pincode: String(pincode || "").trim(),
        fulfillmentType: fulfillmentType || "delivery",
        updatedAt: new Date().toISOString(),
      })
    );

    window.sessionStorage.removeItem("epantry-floating-cart-hidden");
  } catch {
    // Session persistence is best-effort UX state only.
  }

  window.dispatchEvent(
    new CustomEvent("epantry-cart-updated", {
      detail: {
        show: true,
      },
    })
  );
}

function notifyFloatingCartFly({ name, sourceElement }) {
  const rect = sourceElement?.getBoundingClientRect?.();

  window.dispatchEvent(
    new CustomEvent("epantry-cart-fly", {
      detail: {
        name,
        startRect: rect
          ? {
              left: rect.left + rect.width / 2,
              top: rect.top + rect.height / 2,
            }
          : null,
      },
    })
  );
}

function formatMoney(amountMinor, currency = "INR") {
  if (amountMinor === null || amountMinor === undefined) {
    return "Price unavailable";
  }

  if (!Number.isInteger(Number(amountMinor))) return "Price unavailable";

  return new Intl.NumberFormat("en-IN", {
    style: "currency",

    currency,

    maximumFractionDigits: 2,
  }).format(Number(amountMinor) / 100);
}

// Split only top-level label separators. Keep bracketed sub-ingredients,
// additive codes and decimal commas together; never infer ingredient facts.
function splitIngredientDeclaration(value) {
  const text = String(value ?? "").trim();
  if (!text) return [];
  const parts = [];
  const brackets = [];
  const closing = { "(": ")", "[": "]", "{": "}" };
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (Object.prototype.hasOwnProperty.call(closing, char)) {
      brackets.push(closing[char]);
    } else if (char === ")" || char === "]" || char === "}") {
      if (brackets.pop() !== char) return [text];
    } else if (!brackets.length && (char === "," || char === ";")) {
      if (char === ",") {
        if (/\d/.test(text[i - 1] || "") && /\d/.test(text[i + 1] || "")) continue;
        // Bare numeric additive codes may be written without parentheses.
        if (/\d[a-z]?$/i.test(text.slice(start, i).trim()) && /^\s*\d+[a-z]?\s*(?:[,;.]|$)/i.test(text.slice(i + 1))) continue;
      }
      const part = text.slice(start, i).trim();
      if (!part) return [text];
      parts.push(part);
      start = i + 1;
    }
  }
  if (brackets.length) return [text];
  const last = text.slice(start).trim();
  if (!last) return [text];
  parts.push(last);
  return parts;
}

function IngredientDisplayList({ items }) {
  return (
    <ol className="ep-ingredient-items" role="list">
      {items.map((item, index) => (
        <li key={index} className={items.length === 1 || item.length > 55 ? "ep-ingredient-item ep-ingredient-item--wide" : "ep-ingredient-item"}>
          <span className="ep-ingredient-index" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
          <span className="ep-ingredient-text">{item}</span>
        </li>
      ))}
    </ol>
  );
}

function IngredientDeclarationList({ title, value }) {
  const items = splitIngredientDeclaration(value);
  if (!items.length) return null;
  return (
    <div className="ep-ingredient-declaration">
      <p className="ep-ingredient-source">{title}</p>
      <IngredientDisplayList items={items} />
    </div>
  );
}

function DetailCard({
  title,
  children,
  accent = false,
  description = "",
  icon: Icon = null,
}) {
  return (
    <details className="group border-b border-[#C8D8D4] border-l-[3px] border-l-transparent transition-colors open:border-l-[#C86C42] last:border-b-0">
      <summary className="focus-ring flex min-h-[72px] cursor-pointer list-none items-center justify-between gap-3 px-3 py-3 text-left transition-colors hover:bg-white/65 group-open:bg-[#F8FCFA] sm:gap-4 sm:px-4 [&::-webkit-details-marker]:hidden max-sm:min-h-[60px] max-sm:gap-2 max-sm:px-1 max-sm:py-2">
        <span className="flex min-w-0 items-center gap-3 sm:gap-4 max-sm:gap-2">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[9px] border border-[#BFD5CC] bg-[#F8FCFA] text-[#174E49] group-open:border-[#D6C5B8] group-open:bg-[#F7E9DF] max-sm:h-9 max-sm:w-9">
            {Icon ? <Icon size={18} strokeWidth={1.8} aria-hidden="true" /> : <ShieldCheck size={18} strokeWidth={1.8} aria-hidden="true" />}
          </span>
          <span className="min-w-0">
            <span className={`block text-[16px] font-semibold tracking-[-0.015em] sm:text-[17px] ${accent ? "text-[#173F35]" : "text-[#202421]"}`}>
              {title}
            </span>
            {description && <span className="mt-0.5 block text-[13px] leading-5 text-[#536B64] sm:text-[14px]">{description}</span>}
          </span>
        </span>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[#C8D5D2] bg-white text-[#174E49] transition-colors group-open:border-[#174E49] group-open:bg-[#174E49] group-open:text-white">
          <ChevronDown size={17} className="transition-transform duration-200 group-open:rotate-180" aria-hidden="true" />
        </span>
      </summary>
      <div className="min-w-0 bg-white/35 px-3 pb-5 pt-3 text-[15px] leading-[1.55] text-[#283E35] sm:px-5 sm:pb-6 max-sm:px-2 max-sm:pb-3 max-sm:[overflow-wrap:anywhere]">
        {children}
      </div>
    </details>
  );
}

function MarketplaceOffers({ product, onOffersResolved }) {
  // A Host's approved prepared item can be pickup-only. Do not query delivery
  // offers or create delivery carts for a published pickup listing.
  const fulfillmentType = product?.isHostListing &&
    product?.hostSubmission?.fulfillmentType === "pickup" ? "pickup" : "delivery";
  const currentLocation = useLocationStore((state) => state.currentLocation);
  const { requestCurrentLocation, status: locationStatus } = useCurrentLocation();
  // Only a complete Indian PIN is safe for an availability lookup. Never use
  // an approximate city name or partial postcode as proof of delivery.
  const detectedPincode = String(currentLocation?.postcode || "")
    .replace(/\s/g, "")
    .match(/^\d{6}$/)?.[0] || "";
  const [manualPincode, setManualPincode] = useState(null);
  const [manualDraft, setManualDraft] = useState("");
  const [manualEditorOpen, setManualEditorOpen] = useState(false);
  const [pinEntryError, setPinEntryError] = useState("");
  const pincode = manualPincode === null ? detectedPincode : manualPincode;

  const [offers, setOffers] = useState([]);

  const [loading, setLoading] = useState(false);

  const [checked, setChecked] = useState(false);
  const [checkedPincode, setCheckedPincode] = useState("");
  const [hostQuote, setHostQuote] = useState(null);

  const [error, setError] = useState(null);

  const [addingOfferId, setAddingOfferId] = useState("");

  const [quantityByOfferId, setQuantityByOfferId] = useState({});

  function getOfferQuantityBounds(offer) {
    const minimum = Math.max(1, Number(offer?.minimumOrderQuantity || 1));

    const providerMaximum =
      offer?.maximumOrderQuantity === null ||
      offer?.maximumOrderQuantity === undefined
        ? 100000
        : Number(offer.maximumOrderQuantity);

    const maximum = Math.max(
      minimum,
      Number.isFinite(providerMaximum) ? Math.floor(providerMaximum) : 100000
    );

    return {
      minimum,
      maximum,
    };
  }

  function getOfferQuantity(offer) {
    const { minimum, maximum } = getOfferQuantityBounds(offer);

    const current = Number(quantityByOfferId[offer?.id]);

    if (!Number.isInteger(current)) {
      return minimum;
    }

    return Math.min(maximum, Math.max(minimum, current));
  }

  function setOfferQuantity(offer, nextQuantity) {
    const offerId = offer?.id;

    if (!offerId) {
      return;
    }

    const { minimum, maximum } = getOfferQuantityBounds(offer);

    const parsed = Number(nextQuantity);

    const normalized = Number.isFinite(parsed)
      ? Math.min(maximum, Math.max(minimum, Math.floor(parsed)))
      : minimum;

    setQuantityByOfferId((current) => ({
      ...current,
      [offerId]: normalized,
    }));

    return normalized;
  }

  const canonicalPackId = useMemo(
    () =>
      product?.pack?.id ||
      product?.pack?._id ||
      product?.packId ||
      product?.canonicalPackId ||
      null,
    [product]
  );
  const hostListingId = product?.isHostListing && !canonicalPackId
    ? String(product?.hostSubmission?.id || "") : "";
  const lookupIdentity = hostListingId ? `host:${hostListingId}` : canonicalPackId || "";
  const currentLookupKey = `${lookupIdentity}:${pincode.trim()}:${fulfillmentType}`;
  const packId = hostListingId
    ? (hostQuote?.key === currentLookupKey ? hostQuote.packId : null)
    : canonicalPackId;

  async function syncExistingCartQuantity(offer, nextQuantity) {
    const floatingCart = readFloatingMarketplaceCart();

    if (!floatingCart?.cartId || !packId) {
      return;
    }

    const existingItem = floatingCart.items.find(
      (item) =>
        String(item?.packId || "") === String(packId) &&
        (!item?.offerId || String(item.offerId) === String(offer?.id || ""))
    );

    if (
      !existingItem?.id ||
      Number(existingItem.quantity || 0) === Number(nextQuantity)
    ) {
      return;
    }

    setError(null);

    try {
      const result = await updateDirectMarketplaceCartItem({
        cartId: floatingCart.cartId,
        itemId: existingItem.id,
        operation: "set_quantity",
        quantity: nextQuantity,
      });

      const nextItems = mapMarketplaceCartItems(result);

      saveFloatingMarketplaceCart({
        cartId: result?.cart?.id || floatingCart.cartId,
        items: nextItems.length > 0 ? nextItems : floatingCart.items,
        pincode:
          result?.cart?.pincode || floatingCart.pincode || pincode.trim(),
        fulfillmentType:
          result?.cart?.fulfillmentType ||
          floatingCart.fulfillmentType ||
          fulfillmentType,
      });
    } catch (quantityError) {
      setError(
        getCommerceErrorMessage(
          quantityError,
          "Unable to update the Marketplace Cart quantity."
        )
      );
    }
  }

  function handleQuantityStep(offer, nextQuantity) {
    const normalized = setOfferQuantity(offer, nextQuantity);

    if (normalized !== undefined) {
      void syncExistingCartQuantity(offer, normalized);
    }
  }

  // The public offers endpoint already checks each Host's delivery service
  // areas, active listing, valid price and available stock for this exact PIN.
  // Auto-check the detected PIN and re-check whenever a different PIN or Pack
  // is selected. Ignore responses from superseded requests.
  useEffect(() => {
    let cancelled = false;
    const lookupPincode = pincode.trim();
    const lookupKey = `${lookupIdentity}:${lookupPincode}:${fulfillmentType}`;

    setOffers([]);
    setHostQuote(null);
    setError(null);
    setChecked(false);
    setCheckedPincode("");

    if (!lookupIdentity || !/^\d{6}$/.test(lookupPincode)) {
      setLoading(false);
      onOffersResolved?.({ offer: null, pincode: lookupPincode });
      return () => { cancelled = true; };
    }

    setLoading(true);

    async function checkDelivery() {
      try {
        let result;
        let resolvedPackId = canonicalPackId;
        if (hostListingId) {
          const response = await apiClient.get(`/public/host-listings/${encodeURIComponent(hostListingId)}/pincode-quote`, {
            params: { pincode: lookupPincode },
          });
          result = response?.data?.data ?? response?.data;
          if (cancelled) return;
          resolvedPackId = result?.purchasable === true ? result?.packId : null;
          setHostQuote({ key: lookupKey, packId: resolvedPackId, declaredCoverage: result?.declaredCoverage === true, pickupOnly: result?.pickupOnly === true });
        } else {
          result = await getPublicPackOffers({ packId: canonicalPackId, pincode: lookupPincode, fulfillmentType });
        }
        if (cancelled) return;

        const nextOffers = resolvedPackId && Array.isArray(result?.offers) ? result.offers.filter(offer => offer?.id && (!offer.packId || String(offer.packId) === String(resolvedPackId))) : [];
        setOffers(nextOffers);
        setQuantityByOfferId((current) => {
          const next = {};
          const floatingCart = readFloatingMarketplaceCart();
          const floatingItem = floatingCart?.items?.find(
            (item) => String(item?.packId || "") === String(resolvedPackId)
          );
          for (const offer of nextOffers) {
            const minimum = Math.max(1, Number(offer?.minimumOrderQuantity || 1));
            const rawMax = offer?.maximumOrderQuantity;
            const maximum = Math.max(
              minimum,
              rawMax === null || rawMax === undefined || !Number.isFinite(Number(rawMax))
                ? 100000 : Math.floor(Number(rawMax))
            );
            const cartQuantity = Number(floatingItem?.quantity);
            const existing = Number.isInteger(cartQuantity)
              ? cartQuantity : Number(current[offer.id]);
            next[offer.id] = Number.isInteger(existing)
              ? Math.min(maximum, Math.max(minimum, existing)) : minimum;
          }
          return next;
        });
        setCheckedPincode(lookupKey);
        setChecked(true);
        onOffersResolved?.({ offer: nextOffers[0] || null, pincode: lookupPincode });
      } catch (nextError) {
        if (cancelled) return;
        setOffers([]);
        setCheckedPincode(lookupKey);
        setChecked(true);
        onOffersResolved?.({ offer: null, pincode: lookupPincode });
        setError(nextError?.message || "Unable to check availability.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void checkDelivery();
    return () => { cancelled = true; };
    // Only the Pack ID and chosen PIN determine when availability is rechecked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookupIdentity, canonicalPackId, hostListingId, pincode, fulfillmentType]);

  const verifiedForCurrentPin =
    checked && checkedPincode === currentLookupKey;
  const visibleOffers = verifiedForCurrentPin && !error ? offers : [];
  // Every row comes from the same canonical pack ID and selected PIN.
  // Rank by the known item price only; delivery charges are not yet quoted.
  const comparisonOffers = [...visibleOffers].sort((left, right) => {
    const leftPrice = Number(left.price?.effectiveAmountMinor);
    const rightPrice = Number(right.price?.effectiveAmountMinor);
    const safeLeft = Number.isFinite(leftPrice) && left.price?.effectiveAmountMinor != null
      ? leftPrice : Number.POSITIVE_INFINITY;
    const safeRight = Number.isFinite(rightPrice) && right.price?.effectiveAmountMinor != null
      ? rightPrice : Number.POSITIVE_INFINITY;
    return safeLeft - safeRight || String(left.seller?.name || "").localeCompare(String(right.seller?.name || ""));
  });
  // A comparison is useful only when another Host sells this same canonical pack.
  // Multiple offers from one Host do not count as competing sellers.
  const distinctSellerKeys = new Set(
    comparisonOffers.map((offer) =>
      String(offer.seller?.slug || offer.seller?.name || "unknown-seller")
        .trim()
        .toLowerCase()
    )
  );
  const hasCompetingSellers = distinctSellerKeys.size > 1;
  const purchaseOffers = hasCompetingSellers
    ? comparisonOffers
    : comparisonOffers.slice(0, 1);

  const needsManualPin = !pincode || manualEditorOpen;

  function handleManualPinCheck(event) {
    event.preventDefault();
    const nextPin = manualDraft.replace(/\s/g, "");
    if (!/^\d{6}$/.test(nextPin)) {
      setPinEntryError("Enter a valid 6-digit PIN code.");
      return;
    }
    setPinEntryError("");
    setManualPincode(nextPin);
    setManualEditorOpen(false);
  }

  function openManualPinEditor() {
    setManualDraft(pincode);
    setPinEntryError("");
    setManualEditorOpen(true);
  }

  async function handleAddToCart(offer, sourceElement) {
    if (!packId || !offer?.id || !/^\d{6}$/.test(pincode.trim()) ||
        !verifiedForCurrentPin || !visibleOffers.some((item) => item.id === offer.id) || addingOfferId) {
      return;
    }

    const quantity = getOfferQuantity(offer);

    setAddingOfferId(offer.id);

    setError(null);

    try {
      const existingFloatingCart = readFloatingMarketplaceCart();

      const result = await createDirectMarketplaceCart({
        cartId: existingFloatingCart?.fulfillmentType === fulfillmentType
          ? (existingFloatingCart?.cartId || null) : null,

        packId,

        offerId: offer.id,

        quantity,

        pincode: pincode.trim(),

        fulfillmentType,

        idempotencyKey: createCommerceIdempotencyKey("direct-product-cart"),
      });

      const cartId = result?.cart?.id;

      if (!cartId) {
        throw new Error("Marketplace Cart identity was not returned.");
      }

      const cartItemName = product?.displayName || product?.name || "Product";

      const mappedItems = mapMarketplaceCartItems(result);

      const floatingItems =
        mappedItems.length > 0
          ? mappedItems
          : [
              {
                id: packId,
                packId,
                name: cartItemName,
                quantity,
              },
            ];

      saveFloatingMarketplaceCart({
        cartId,
        items: floatingItems,
        pincode: result?.cart?.pincode || pincode.trim(),
        fulfillmentType: result?.cart?.fulfillmentType || fulfillmentType,
      });

      notifyFloatingCartFly({
        name: cartItemName,
        sourceElement,
      });
    } catch (cartError) {
      const errorCodes = Array.isArray(cartError?.response?.data?.errors)
        ? cartError.response.data.errors.map((entry) => entry?.code)
        : [];

      const becameUnavailable = [
        "DIRECT_CART_OFFER_NOT_ELIGIBLE",
        "DIRECT_CART_PRODUCT_STALE",
        "DIRECT_CART_INVENTORY_CHANGED",
        "DIRECT_CART_ITEM_OFFER_STALE",
      ].some((code) => errorCodes.includes(code));

      if (becameUnavailable) {
        openAvailabilityNotifyModal({
          query: product?.displayName || product?.name || "Product",
          displayName: product?.displayName || product?.name || "Product",
          packId,
          source: "product",
        });
      }

      setError(
        getCommerceErrorMessage(
          cartError,
          "Unable to add this Offer to the Marketplace Cart."
        )
      );
    } finally {
      setAddingOfferId("");
    }
  }

  return (
    <section className="ep-product-offers min-w-0 rounded-lg border border-[#D7DDCF] bg-white p-3 sm:p-4 max-sm:p-2.5">
      <div className="flex flex-wrap items-center gap-2 border-b border-[#D7DDCF] pb-2.5 sm:flex-nowrap max-sm:gap-2 max-sm:pb-2">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#D7DDCF] text-[#173F35]">
          <Store size={21} aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-[18px] font-bold tracking-[-0.025em] text-[#173F35] sm:text-xl max-sm:leading-tight">
            {fulfillmentType === "pickup" ? "Pickup availability" : "Delivery availability"}
          </h2>
          <p className="mt-0.5 text-sm text-[#202421]/70">
            {pincode ? `PIN ${pincode}` : "Enter your PIN to check availability"}
          </p>
        </div>
        {pincode && !manualEditorOpen && (
          <button
            type="button"
            onClick={openManualPinEditor}
            className="focus-ring ml-auto min-h-9 shrink-0 rounded-lg border border-[#173F35]/30 bg-[#F7F6F2] px-4 text-sm font-semibold text-[#173F35] transition hover:border-[#C56C42] hover:text-[#C56C42] max-sm:px-2.5 max-sm:text-[13px]"
          >
            Change PIN
          </button>
        )}
      </div>

      {pincode && !manualEditorOpen && (
        <div className="py-1.5">
          {!lookupIdentity ? (
            <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
              Delivery details are not available for this product yet.
            </p>
          ) : loading || !verifiedForCurrentPin ? (
            <p role="status" className="rounded-lg bg-white px-3 py-2 text-xs font-semibold text-stone-600">
              Checking delivery to {pincode}...
            </p>
          ) : !error && visibleOffers.length > 0 ? (
            <p role="status" className="inline-flex items-center gap-2 rounded-md bg-[#D7DDCF]/55 px-2.5 py-1.5 text-sm font-semibold text-[#173F35]">
              <span className="h-2 w-2 shrink-0 rounded-full bg-[#173F35]" aria-hidden="true" />
              {fulfillmentType === "pickup" ? "Pickup available" : "Delivery available"}
            </p>
          ) : !error ? (
            <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
              {hostQuote?.pickupOnly ? "Pickup only" : hostQuote?.declaredCoverage ? "Delivery area covered. No purchasable stock at the moment." : "Not available at this PIN."}
            </p>
          ) : null}
        </div>
      )}

      {needsManualPin && (
        <form
          onSubmit={handleManualPinCheck}
          className="space-y-2 pb-2 pt-2.5"
        >
          <label htmlFor="product-delivery-pincode" className="block text-xs font-semibold text-stone-700">
            Delivery PIN
          </label>
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="relative min-w-0">
              <MapPin
                size={16}
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400"
                aria-hidden="true"
              />
              <input
                id="product-delivery-pincode"
                required
                inputMode="numeric"
                autoComplete="postal-code"
                maxLength={6}
                pattern="[0-9]{6}"
                value={manualDraft}
                onFocus={() => {
                  setManualEditorOpen(true);
                  if (!detectedPincode && locationStatus !== "requesting") {
                    void requestCurrentLocation();
                  }
                }}
                onChange={(event) => {
                  setManualDraft(event.target.value.replace(/\D/g, "").slice(0, 6));
                  setPinEntryError("");
                }}
                className="focus-ring h-12 w-full rounded-lg border border-[#A9C8C4] bg-white pl-10 pr-3 text-[15px] font-medium text-[#202421] outline-none transition focus:border-[#174E49] focus:ring-2 focus:ring-[#CFE4E1]"
                placeholder="Enter 6-digit pincode"
              />
            </div>
            <button
              type="submit"
              className="focus-ring inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-[#173F35] px-4 py-2 text-[15px] font-semibold text-white transition hover:bg-[#286C62]"
            >
              <Search size={15} aria-hidden="true" />
              Check delivery
            </button>
          </div>
          {detectedPincode && (
            <button
              type="button"
              onClick={() => {
                setManualDraft(detectedPincode);
                setManualPincode(null);
                setManualEditorOpen(false);
                setPinEntryError("");
              }}
              className="focus-ring inline-flex rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
            >
              Use current PIN {detectedPincode}
            </button>
          )}
          {!detectedPincode && locationStatus === "requesting" && (
            <p className="text-xs text-stone-500">Finding your location PIN...</p>
          )}
          {pinEntryError && (
            <p role="alert" className="text-xs font-bold text-rose-700">{pinEntryError}</p>
          )}
          {pincode && manualEditorOpen && (
            <button
              type="button"
              onClick={() => { setManualEditorOpen(false); setPinEntryError(""); }}
              className="text-xs font-bold text-stone-600 underline"
            >
              Cancel
            </button>
          )}
        </form>
      )}

      {error && verifiedForCurrentPin && (
        <p role="alert" className="mb-3 border-l-[3px] border-rose-500 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">
          {error}
        </p>
      )}

      {!manualEditorOpen && visibleOffers.length > 0 && (
        <div className="mt-2 min-w-0">
          {hasCompetingSellers && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-bold tracking-[-0.03em] text-[#173F35]">
                Available sellers
              </h3>
              <span className="rounded-full bg-[#D7DDCF] px-3 py-1 text-xs font-semibold text-[#173F35]">
                {distinctSellerKeys.size} sellers
              </span>
            </div>
          )}

          <div
            className={hasCompetingSellers
              ? "max-h-[420px] space-y-3 overflow-y-auto overscroll-contain pr-1 [scrollbar-width:thin]"
              : ""}
            role={hasCompetingSellers ? "region" : undefined}
            aria-label={hasCompetingSellers ? "Eligible EPANTRY sellers for this product" : undefined}
            tabIndex={hasCompetingSellers ? 0 : undefined}
          >
            {purchaseOffers.map((offer) => (
              <article
                key={offer.id}
                className="min-w-0 overflow-hidden rounded-lg border border-[#D7DDCF] bg-white"
              >
                <div className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:px-2.5">
                  <div className="min-w-0">
                    <p className="break-words text-[16px] font-bold leading-6 text-[#173F35]">
                      {offer.seller?.name || "EPANTRY Host"}
                    </p>
                    <p className="mt-1 flex items-center gap-2 text-xs font-medium text-[#173F35]">
                      <span className="h-2 w-2 rounded-full bg-[#173F35]" aria-hidden="true" />
                      In stock
                    </p>
                  </div>

                  <div className="text-left sm:text-right">
                    <div className="flex flex-wrap items-baseline gap-2 sm:justify-end max-sm:justify-end max-sm:gap-1">
                      <span className="whitespace-nowrap text-[24px] font-bold leading-none tracking-[-0.045em] text-[#202421] max-sm:text-[22px]">
                        {formatMoney(
                          offer.price?.effectiveAmountMinor,
                          offer.price?.currency || "INR"
                        )}
                      </span>
                      {offer.price?.saleAmountMinor != null &&
                        offer.price?.listAmountMinor !== offer.price?.saleAmountMinor && (
                          <span className="text-sm font-medium text-[#202421]/55 line-through">
                            {formatMoney(
                              offer.price?.listAmountMinor,
                              offer.price?.currency || "INR"
                            )}
                          </span>
                        )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-end justify-between gap-2 border-t border-[#D7DDCF] px-3 py-2.5 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] max-sm:gap-2 max-sm:px-2.5 max-[350px]:!grid-cols-1">
                  <div>
                    <label
                      htmlFor={`ep-offer-quantity-${offer.id}`}
                      className="mb-1.5 block text-xs font-semibold text-[#173F35]"
                    >
                      Quantity
                    </label>
                    <div className="inline-flex h-11 items-center overflow-hidden rounded-lg border border-[#D7DDCF] bg-[#F7F6F2] max-sm:flex max-sm:w-full max-sm:min-w-0">
                      <button
                        type="button"
                        aria-label="Decrease quantity"
                        disabled={Boolean(addingOfferId) ||
                          getOfferQuantity(offer) <= getOfferQuantityBounds(offer).minimum}
                        onClick={() => handleQuantityStep(offer, getOfferQuantity(offer) - 1)}
                        className="focus-ring grid h-11 w-10 place-items-center text-[#173F35] transition hover:bg-[#D7DDCF] disabled:cursor-not-allowed disabled:opacity-40 max-sm:w-9 max-sm:shrink-0"
                      >
                        <Minus size={16} aria-hidden="true" />
                      </button>
                      <input
                        id={`ep-offer-quantity-${offer.id}`}
                        type="number"
                        inputMode="numeric"
                        min={getOfferQuantityBounds(offer).minimum}
                        max={getOfferQuantityBounds(offer).maximum}
                        value={getOfferQuantity(offer)}
                        disabled={Boolean(addingOfferId)}
                        onChange={(event) => setOfferQuantity(offer, event.target.value)}
                        onBlur={() => void syncExistingCartQuantity(offer, getOfferQuantity(offer))}
                        className="h-11 w-14 border-x border-[#D7DDCF] bg-[#F7F6F2] text-center text-sm font-semibold text-[#202421] outline-none disabled:opacity-50 max-sm:w-0 max-sm:min-w-0 max-sm:flex-1 max-sm:[appearance:textfield] max-sm:[&::-webkit-inner-spin-button]:appearance-none"
                      />
                      <button
                        type="button"
                        aria-label="Increase quantity"
                        disabled={Boolean(addingOfferId) ||
                          getOfferQuantity(offer) >= getOfferQuantityBounds(offer).maximum}
                        onClick={() => handleQuantityStep(offer, getOfferQuantity(offer) + 1)}
                        className="focus-ring grid h-11 w-10 place-items-center text-[#173F35] transition hover:bg-[#D7DDCF] disabled:cursor-not-allowed disabled:opacity-40 max-sm:w-9 max-sm:shrink-0"
                      >
                        <Plus size={16} aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={Boolean(addingOfferId)}
                    onClick={(event) => handleAddToCart(offer, event.currentTarget)}
                    className="focus-ring inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#C56C42] px-5 py-2.5 text-sm font-bold text-[#F7F6F2] transition hover:bg-[#AD5934] disabled:cursor-not-allowed disabled:opacity-50 max-[390px]:w-full max-sm:w-full max-sm:px-2 max-sm:gap-1.5 max-sm:leading-tight"
                  >
                    <ShoppingCart size={17} aria-hidden="true" />
                    {addingOfferId === offer.id ? "Adding..." : "Add to Cart"}
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function productDetailLabel(value) {
  return String(value || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function ProductDetailsSheet({ product }) {
  const scrollAreaRef = useRef(null);

  const nutrients = Array.isArray(product?.nutrition?.nutrients)
    ? product.nutrition.nutrients
    : [];

  const allergens = Array.isArray(product?.allergens) ? product.allergens : [];

  const detailRows = [
    ["Brand", visibleProductBrand(product) || "Not declared"],
    ["Category", product?.category?.name || "Not declared"],
    ["Net quantity", formatQuantity(product?.netQuantity)],
    ["Pack", product?.pack?.name || product?.pack?.type || "Not declared"],
    [
      "Barcode",
      <ProductBarcode
        key="product-barcode"
        value={product?.gtin || product?.barcode}
        compact
      />,
    ],
    ["Country of origin", product?.countryOfOrigin || "Not declared"],
    ["Manufacturer / supplier", product?.manufacturerName || "Not declared"],
    [
      "Serving size",
      product?.nutrition?.servingSize
        ? formatQuantity(product.nutrition.servingSize)
        : "Not declared",
    ],
  ];

  return (
    <div className="flex h-full min-h-0 w-full items-stretch justify-center bg-[#E9EFF5] p-3 sm:p-4">
      <div className="flex h-full min-h-0 w-full max-w-[760px] flex-col overflow-hidden border border-[#CEDCE5] bg-[#FFFCF8]">
        <div className="shrink-0 border-b border-[#C9DDD7] bg-[#DDECE6] px-4 py-3 text-[#173F35] sm:px-5 sm:py-3">
          <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[#2D665B]">
            EPANTRY · Product details sheet
          </p>
          <h2 className="mt-1 text-[19px] font-semibold leading-[1.2] sm:text-[25px] sm:leading-[1.22]">
            {product?.displayName || "Product"}
          </h2>
          {!product?.isHostListing && (
            <p className="mt-1.5 text-[13px] font-medium leading-[1.5] text-[#536D65]">
              Published listing details · generated from governed product data
            </p>
          )}
        </div>

        <div
          ref={scrollAreaRef}
          className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain touch-auto p-4 sm:p-5 [scrollbar-width:thin]"
        >
          <dl className="grid gap-x-5 gap-y-3 sm:grid-cols-2">
            {detailRows.map(([label, value]) => (
              <div key={label} className="border-b border-stone-100 pb-2">
                <dt className="text-[13px] font-semibold uppercase tracking-[0.06em] text-stone-500">
                  {label}
                </dt>
                <dd className="mt-1 min-w-0 break-words text-[14px] font-semibold leading-[1.45] text-stone-900">
                  {value}
                </dd>
              </div>
            ))}
          </dl>

          <div className="mt-5 border-t border-stone-200 pt-4">
            <p className="text-[13px] font-semibold uppercase tracking-[0.06em] text-emerald-700">
              Ingredients
            </p>
            <p className="mt-2 text-[14px] font-medium leading-[1.55] text-stone-700">
              {product?.ingredientDeclarationText ||
                (product?.ingredients?.length
                  ? product.ingredients
                      .map((ingredient) => ingredient?.displayName)
                      .filter(Boolean)
                      .join(", ")
                  : "Not declared")}
            </p>
          </div>

          <div className="mt-4 border-t border-stone-200 pt-4">
            <p className="text-[13px] font-semibold uppercase tracking-[0.06em] text-emerald-700">
              Allergens
            </p>
            <p className="mt-2 text-[14px] font-medium leading-[1.55] text-stone-700">
              {product?.allergenStatement ||
                (allergens.length
                  ? allergens
                      .map(
                        (allergen) =>
                          `${productDetailLabel(
                            allergen?.allergenKey
                          )} (${productDetailLabel(allergen?.relationType)})`
                      )
                      .join(", ")
                  : "Not declared")}
            </p>
          </div>

          <div className="mt-4 border-t border-stone-200 pt-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[13px] font-semibold uppercase tracking-[0.06em] text-emerald-700">
                Nutrition
              </p>
              <span className="text-[13px] font-semibold text-stone-500">
                {product?.nutrition?.basis
                  ? productDetailLabel(product.nutrition.basis)
                  : "Declared basis"}
              </span>
            </div>

            {nutrients.length ? (
              <div className="mt-2 grid grid-cols-2 gap-x-5 gap-y-1 sm:grid-cols-3">
                {nutrients.map((nutrient, index) => (
                  <div
                    key={`${nutrient?.nutrientKey || "nutrient"}-${index}`}
                    className="flex items-center justify-between gap-2 border-b border-stone-100 py-1.5 text-[13px]"
                  >
                    <span className="font-bold text-stone-500">
                      {productDetailLabel(nutrient?.nutrientKey)}
                    </span>
                    <span className="font-black text-stone-950">
                      {nutrient?.amount ?? "—"} {nutrient?.unit || ""}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-[14px] font-medium text-stone-500">
                Nutrition not declared.
              </p>
            )}
          </div>

          {product?.claims?.length || product?.certifications?.length ? (
            <div className="mt-4 border-t border-stone-200 pt-4">
              <p className="text-[13px] font-semibold uppercase tracking-[0.06em] text-emerald-700">
                Claims & certifications
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {[
                  ...(product?.claims || []),
                  ...(product?.certifications || []),
                ].map((item, index) => (
                  <span
                    key={`${item?.key || item?.label || "detail"}-${index}`}
                    className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[13px] font-semibold text-emerald-800"
                  >
                    {item?.label || productDetailLabel(item?.key)}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const PRODUCT_RECOMMENDATION_LIMIT = 5;

const PRODUCT_BROWSE_CATEGORY_RULES = [
  {
    slug: "vegetables",
    pattern:
      /(tomato|okra|bhindi|bottle gourd|lauki|broccoli|bell pepper|capsicum|potato|onion|garlic|carrot|cabbage|cauliflower|spinach|cucumber|brinjal|eggplant|green beans|peas|vegetable)/i,
  },
  {
    slug: "fruits",
    pattern:
      /(banana|mango|pomegranate|avocado|kiwi|apple|orange|grape|guava|papaya|pineapple|pear|peach|plum|berry|berries|watermelon|melon|fruit)/i,
  },
  {
    slug: "beverages",
    pattern:
      /(energy drink|soft drink|beverage|juice|soda|sparkling water|tonic water)/i,
  },
  {
    slug: "rice-grains",
    pattern: /(rice|basmati|jasmine rice|grain|quinoa|oats|wheat|cereal)/i,
  },
  {
    slug: "spices-condiments",
    pattern: /(spice|masala|turmeric|chilli|pepper|sauce|condiment|paste)/i,
  },
  {
    slug: "tea-coffee",
    pattern: /(tea|coffee|matcha)/i,
  },
  {
    slug: "oils-fats",
    pattern: /(oil|ghee|butter|fat)/i,
  },
  {
    slug: "sweeteners-syrups",
    pattern: /(honey|sugar|sweetener|syrup|jaggery)/i,
  },
];

function getProductRecommendationKey(product) {
  return String(
    product?.productVersionId || product?.id || product?.slug || ""
  ).trim();
}

function inferProductRecommendationCategory(product) {
  const categorySlug = String(product?.category?.slug || "").trim();

  const knownBrowseCategory = PRODUCT_BROWSE_CATEGORY_RULES.find(
    (rule) => rule.slug === categorySlug
  );

  if (knownBrowseCategory) {
    return categorySlug;
  }

  const searchableText = [
    product?.displayName,
    product?.family?.name,
    product?.variant?.name,
    product?.category?.name,
  ]
    .filter(Boolean)
    .join(" ");

  const matchedRule = PRODUCT_BROWSE_CATEGORY_RULES.find((rule) =>
    rule.pattern.test(searchableText)
  );

  return matchedRule?.slug || categorySlug;
}

function visibleProductBrand(product) {
  const name = String(product?.brand?.name || "").trim();
  return /^host kitchen(?:\s+[a-f0-9]+)?$/i.test(name) ? "" : name;
}

function recommendationDietary(product) {
  const value = String(product?.hostSubmission?.dietary || product?.recommendationDietary || (typeof product?.dietary === "string" ? product.dietary : "") || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (["vegetarian", "vegan", "veg"].includes(value)) return "veg";
  if (["non_vegetarian", "nonveg", "non_veg"].includes(value)) return "nonveg";
  return "";
}

function RecommendationProductCard({ product, variant = "basket" }) {
  const path = `/grocery/product/${encodeURIComponent(product?.slug || "")}`;
  const imageUrl = product?.image?.url || "";
  const title = product?.displayName || "Grocery product";
  const quantity = product?.netQuantity?.value != null
    ? `${product.netQuantity.value} ${product.netQuantity.unit || ""}`.trim() : "";
  const diet = recommendationDietary(product);
  const mediaTone = variant === "similar" ? "bg-[#F4F0E8]" : "bg-[#EAF1EB]";
  return (
    <Link to={path} aria-label={`View ${title}`} className="focus-ring group flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-[#D7DDCF] bg-[#FFFEFA] transition-colors hover:border-[#C56C42]">
      <div className={`relative grid aspect-[4/3] min-w-0 place-items-center overflow-hidden max-sm:aspect-square ${mediaTone}`}>
        {imageUrl ? (
          <img {...publicImageProps(imageUrl, { widths: [160, 320, 480], sizes: "(max-width: 640px) 44vw, 20vw" })} alt={product?.image?.alt || title} className="absolute inset-0 h-full w-full object-contain p-3 sm:p-4 max-sm:p-2" loading="lazy" />
        ) : <Package size={36} strokeWidth={1.3} className="text-[#829389]" aria-hidden="true" />}
        {diet && <span role="img" aria-label={diet === "veg" ? "Vegetarian" : "Non-vegetarian"} title={diet === "veg" ? "Vegetarian" : "Non-vegetarian"} className="absolute right-2.5 top-2.5 grid size-6 place-items-center rounded-sm border-2 bg-white max-sm:right-1.5 max-sm:top-1.5" style={{ borderColor: diet === "veg" ? "#16803D" : "#8B3F27" }}>
          {diet === "veg" ? <span className="size-3 rounded-full bg-[#16803D]" /> : <span className="size-0 border-x-[6px] border-b-[11px] border-x-transparent border-b-[#8B3F27]" />}
        </span>}
      </div>
      <div className="min-w-0 px-3 py-3 sm:px-4 max-sm:px-2 max-sm:py-2.5">
        <h3 className="break-words text-[15px] font-semibold leading-snug text-[#202421] sm:text-base [overflow-wrap:anywhere] max-sm:text-[15px] max-sm:leading-[1.35]">{title}</h3>
        {quantity && <p className="mt-1 break-words text-sm text-[#52655A]">{quantity}</p>}
      </div>
    </Link>
  );
}

function CountryListingCard({ listing }) {
  const isRecipe = listing?.type === "recipe";

  const item = listing?.item || {};

  const path = isRecipe
    ? getCountryRecipePath(item)
    : `/grocery/product/${encodeURIComponent(item?.slug || "")}`;

  const title = isRecipe
    ? getCountryRecipeName(item)
    : item?.displayName || "Grocery product";

  const imageUrl = isRecipe
    ? getCountryRecipeImage(item)
    : item?.image?.url || "";

  const meta = isRecipe
    ? recipeCountryCuisine(item) || "Recipe"
    : item?.category?.name || item?.brand?.name || "Grocery";

  return (
    <div className="relative min-w-0">
    <Link
      to={path}
      className="focus-ring group flex min-w-0 items-center gap-3 rounded-2xl border border-stone-200 bg-white p-2.5 shadow-[0_8px_24px_rgba(28,25,23,0.05)] transition hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-[0_12px_28px_rgba(4,120,87,0.10)] motion-reduce:transform-none"
    >
      <div className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-xl bg-[#f3f6f1]">
        {imageUrl ? (
          <img
            src={imageUrl}
            {...publicImageProps(imageUrl, { widths: [320, 480, 720], sizes: "(max-width: 640px) 92vw, 30vw" })}
            alt={title}
            className="h-full w-full object-cover"
          />
        ) : (
          <Package
            size={24}
            className="text-emerald-700/40"
            aria-hidden="true"
          />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[12px] font-black uppercase tracking-[0.12em] text-emerald-800">
            {isRecipe ? "Recipe" : "Grocery"}
          </span>
          <span className="truncate text-[12px] font-bold text-stone-400">
            {meta}
          </span>
        </div>

        <p className="mt-1.5 line-clamp-2 text-xs font-black leading-4 text-stone-900">
          {title}
        </p>
      </div>

      <ArrowRight
        size={15}
        className="shrink-0 text-stone-300 transition group-hover:translate-x-0.5 group-hover:text-emerald-700"
        aria-hidden="true"
      />
    </Link>
    <BookmarkButton kind={isRecipe ? 'recipe' : 'grocery'} slug={path.split('/').pop()} title={title} className="absolute right-2 top-2" />
    </div>
  );
}

function ProductRecommendationShelf({
  eyebrow,
  title,
  description,
  items,
  loading,
  viewAllTo,
  variant = "basket",
}) {
  if (!loading && items.length === 0) {
    return null;
  }

  return (
    <section>
      <div className="mb-4 flex flex-col gap-2 sm:mb-5 sm:flex-row sm:items-end sm:justify-between max-sm:flex-row max-sm:items-end max-sm:justify-between max-sm:mb-3">
        <div>
          <p className="text-[12px] font-bold uppercase tracking-[0.12em] text-[#A75E42]">
            {eyebrow}
          </p>
          <h2 className="mt-2 text-[28px] font-semibold leading-[1.15] tracking-[-0.045em] text-[#173F35] sm:text-[35px] max-sm:mt-1 max-sm:text-[23px]">
            {title}
          </h2>
          {description ? (
            <p className="mt-2 max-w-2xl text-sm leading-6 text-[#68736B]">
              {description}
            </p>
          ) : null}
        </div>

        <Link
          to={viewAllTo}
          className="focus-ring inline-flex min-h-10 w-fit shrink-0 items-center gap-2 rounded-full border border-[#BFCBBE] bg-[#FFFEFC] px-4 py-2 text-[13px] font-semibold text-[#173F35] transition-[border-color,background-color,color] hover:border-[#173F35] hover:bg-[#173F35] hover:text-white"
        >
          View all
          <ArrowRight size={15} strokeWidth={1.7} aria-hidden="true" />
        </Link>
      </div>

      <div className="grid grid-cols-2 items-stretch gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5 max-sm:gap-2">
        {loading ? Array.from({ length: PRODUCT_RECOMMENDATION_LIMIT }).map((_, index) => (
          <div key={index} className="overflow-hidden rounded-xl border border-[#D7DDCF] bg-[#FFFEFA]">
            <div className="aspect-[4/3] animate-pulse bg-[#E8EEE7]" />
            <div className="space-y-2 p-3"><div className="h-4 w-full animate-pulse rounded bg-[#DCE6DD]" /><div className="h-3 w-1/3 animate-pulse rounded bg-[#DCE6DD]" /></div>
          </div>
        )) : items.map(item => <RecommendationProductCard key={getProductRecommendationKey(item)} product={item} variant={variant} />)}
      </div>
    </section>
  );
}

export default function ProductDetailPage() {
  const { slug } = useParams();

  const { product, loading, error } = useProductDetail(slug);
  const seoProductMatches = String(product?.slug || '').toLowerCase() === String(slug || '').toLowerCase() || (product?.isHostListing && `host--${product.hostSubmission?.id}` === slug);
  const seoProductPath = product?.isHostListing
    ? (/^\/grocery\/product\/[a-z0-9_-]+$/i.test(product.hostSubmission?.marketplaceProductPath || '') ? product.hostSubmission.marketplaceProductPath : '')
    : seoPath('/grocery/product', product?.slug);
  useDetailSeo({
    title: product?.displayName ? `${product.displayName} – Grocery` : '',
    description: seoDescription(product?.description, `Explore ${product?.displayName || 'this product'}, pack details and published food information on EPANTRY.`),
    canonical: seoProductPath,
    structuredData: buildProductSchema(product, seoProductPath, visibleProductBrand(product)),
    status: loading || (product && !seoProductMatches && !error) ? 'pending' : error || !product?.displayName || !seoProductPath ? 'unavailable' : 'ready',
  });


  const [zoomPreview, setZoomPreview] = useState(null);

  const [showAllImages, setShowAllImages] = useState(false);
  const [activeProductPhoto, setActiveProductPhoto] = useState(0);
  const mobileHeroGalleryRef = useRef(null);

  // Mobile gallery: index reflects the horizontally visible slide.
  const [gallerySlideIndex, setGallerySlideIndex] = useState(0);
  const galleryTrackRef = useRef(null);

  useEffect(() => {
    if (!showAllImages) setGallerySlideIndex(0);
  }, [showAllImages]);

  useEffect(() => {
    setActiveProductPhoto(0);
    setZoomPreview(null);
  }, [product?.slug]);

  const moveGallerySlide = (delta) => {
    const track = galleryTrackRef.current;
    if (!track) return;
    const slides = Array.from(track.children);
    const nextIndex = Math.max(0, Math.min(slides.length - 1, gallerySlideIndex + delta));
    slides[nextIndex]?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' });
    setGallerySlideIndex(nextIndex);
  };

  const [frequentlyBought, setFrequentlyBought] = useState([]);

  const [similarProducts, setSimilarProducts] = useState([]);

  const [recommendationsLoading, setRecommendationsLoading] = useState(false);

  const [similarCategorySlug, setSimilarCategorySlug] = useState("");

  const [countryPanelOpen, setCountryPanelOpen] = useState(false);

  const [countryListings, setCountryListings] = useState([]);

  const [countryListingsLoading, setCountryListingsLoading] = useState(false);

  useEffect(() => {
    setCountryPanelOpen(false);
    setCountryListings([]);
  }, [product?.slug]);

  useEffect(() => {
    if (!countryPanelOpen) {
      return undefined;
    }

    const previousOverflow = document.body.style.overflow;

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setCountryPanelOpen(false);
      }
    };

    document.body.style.overflow = "hidden";

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;

      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [countryPanelOpen]);

  useEffect(() => {
    const origin = String(product?.countryOfOrigin || "").trim();

    if (!countryPanelOpen || !origin) {
      if (!origin) {
        setCountryListings([]);
      }

      return undefined;
    }

    let active = true;

    async function loadCountryListings() {
      setCountryListingsLoading(true);

      const countryMeta = resolveCountryMeta(origin);

      try {
        const [productsSettled, recipesSettled] = await Promise.allSettled([
          getCatalogProducts({
            page: 1,
            limit: 100,
          }),
          listPublicRecipes({
            page: 1,
            limit: countryMeta.cuisine ? 18 : 50,
            ...(countryMeta.cuisine
              ? {
                  cuisine: countryMeta.cuisine,
                }
              : {}),
          }),
        ]);

        if (!active) {
          return;
        }

        const currentProductKey = getProductRecommendationKey(product);

        const originKey = normalizeCountryKey(origin);

        const productItems =
          productsSettled.status === "fulfilled"
            ? productsSettled.value?.products || []
            : [];

        const matchingProducts = productItems
          .filter(
            (item) =>
              getProductRecommendationKey(item) !== currentProductKey &&
              normalizeCountryKey(item?.countryOfOrigin) === originKey
          )
          .slice(0, 4)
          .map((item) => ({
            type: "product",
            item,
          }));

        const recipeItems =
          recipesSettled.status === "fulfilled"
            ? recipesSettled.value?.recipes || []
            : [];

        const cuisineKey = normalizeCountryKey(countryMeta.cuisine);

        const matchingRecipes = recipeItems
          .filter((item) => {
            const recipeCuisine = normalizeCountryKey(
              recipeCountryCuisine(item)
            );

            if (!recipeCuisine) {
              return false;
            }

            if (cuisineKey) {
              return (
                recipeCuisine === cuisineKey ||
                recipeCuisine.includes(cuisineKey) ||
                cuisineKey.includes(recipeCuisine)
              );
            }

            return (
              recipeCuisine === originKey ||
              recipeCuisine.includes(originKey) ||
              originKey.includes(recipeCuisine)
            );
          })
          .slice(0, 4)
          .map((item) => ({
            type: "recipe",
            item,
          }));

        const combined = [];
        const maxLength = Math.max(
          matchingProducts.length,
          matchingRecipes.length
        );

        for (let index = 0; index < maxLength; index += 1) {
          if (matchingProducts[index]) {
            combined.push(matchingProducts[index]);
          }

          if (matchingRecipes[index]) {
            combined.push(matchingRecipes[index]);
          }
        }

        setCountryListings(combined.slice(0, 6));
      } catch {
        if (active) {
          setCountryListings([]);
        }
      } finally {
        if (active) {
          setCountryListingsLoading(false);
        }
      }
    }

    loadCountryListings();

    return () => {
      active = false;
    };
  }, [countryPanelOpen, product?.slug, product?.countryOfOrigin]);

  useEffect(() => {
    if (!product?.slug) {
      setFrequentlyBought([]);
      setSimilarProducts([]);
      setSimilarCategorySlug("");
      return undefined;
    }

    let active = true;

    async function loadProductRecommendations() {
      setRecommendationsLoading(true);

      const recommendationCategory =
        inferProductRecommendationCategory(product);

      try {
        const [catalogSettled, categorySettled] = await Promise.allSettled([
          getCatalogProducts({
            page: 1,
            limit: 24,
          }),
          recommendationCategory
            ? getCatalogCategoryProducts({
                categorySlug: recommendationCategory,
                page: 1,
                limit: 18,
              })
            : Promise.resolve({
                products: [],
              }),
        ]);

        if (!active) {
          return;
        }

        const catalogResult =
          catalogSettled.status === "fulfilled"
            ? catalogSettled.value
            : { products: [] };

        const categoryResult =
          categorySettled.status === "fulfilled"
            ? categorySettled.value
            : { products: [] };

        const currentKey = getProductRecommendationKey(product);

        const currentSlug = String(product?.slug || "").trim().toLowerCase();
        const uniqueProducts = (items) => {
          const seenKeys = new Set();
          const seenSlugs = new Set();

          return (items || []).filter((item) => {
            const key = getProductRecommendationKey(item);
            const itemSlug = String(item?.slug || "").trim().toLowerCase();
            if (
              !key ||
              key === currentKey ||
              (itemSlug && itemSlug === currentSlug) ||
              seenKeys.has(key) ||
              (itemSlug && seenSlugs.has(itemSlug))
            ) {
              return false;
            }
            seenKeys.add(key);
            if (itemSlug) seenSlugs.add(itemSlug);
            return true;
          });
        };

        const catalogProducts = uniqueProducts(catalogResult?.products);
        const categoryProducts = uniqueProducts(categoryResult?.products);
        const allProducts = uniqueProducts([...catalogProducts, ...categoryProducts]);
        const sourceCategory = String(product?.category?.slug || product?.category?.name || "")
          .trim()
          .toLowerCase();
        const sourceFamily = String(product?.family?.name || "").trim().toLowerCase();

        // Only category/family matches qualify as similar. Do not pad this
        // shelf with unrelated catalog products just to reach five items.
        const relatedCatalogProducts = catalogProducts.filter((item) => {
          const itemCategory = String(item?.category?.slug || item?.category?.name || "")
            .trim()
            .toLowerCase();
          const itemFamily = String(item?.family?.name || "").trim().toLowerCase();
          return (
            (sourceCategory && itemCategory === sourceCategory) ||
            (sourceFamily && itemFamily === sourceFamily) ||
            (recommendationCategory &&
              inferProductRecommendationCategory(item) === recommendationCategory)
          );
        });

        // Reserve space for a separate basket shelf when the catalog is small.
        // This keeps the two sets different without inventing extra products.
        const similarLimit = Math.min(
          PRODUCT_RECOMMENDATION_LIMIT,
          Math.ceil(allProducts.length / 2)
        );
        const nextSimilar = uniqueProducts([
          ...categoryProducts,
          ...relatedCatalogProducts,
        ]).slice(0, similarLimit);
        const similarKeys = new Set(nextSimilar.map(getProductRecommendationKey));
        const similarSlugs = new Set(
          nextSimilar.map((item) => String(item?.slug || "").trim().toLowerCase())
        );

        // Never repeat an item across the two shelves, even if both public
        // endpoints returned different IDs for the same product slug.
        const nextFrequent = allProducts.filter((item) => {
          const key = getProductRecommendationKey(item);
          const itemSlug = String(item?.slug || "").trim().toLowerCase();
          return !similarKeys.has(key) && (!itemSlug || !similarSlugs.has(itemSlug));
        }).slice(0, PRODUCT_RECOMMENDATION_LIMIT);

        setFrequentlyBought(nextFrequent);
        setSimilarProducts(nextSimilar);
        setSimilarCategorySlug(recommendationCategory);
        // Catalog list rows omit dietary data. Look up the exact approved Host listing,
        // never infer food preference from a name, image or category.
        const listingIdFor = item => String(item?.hostSubmission?.id || "") || /^epantry-listing-([a-f0-9]{24})(?:--|$)/i.exec(String(item?.slug || ""))?.[1] || "";
        const ids = [...new Set([...nextFrequent, ...nextSimilar].filter(item => !recommendationDietary(item)).map(listingIdFor).filter(id => /^[a-f0-9]{24}$/i.test(id)))];
        if (ids.length) {
          void Promise.allSettled(ids.map(async id => {
            const response = await getPublicHostListing(id);
            return [id, response?.listing?.dietary || ""];
          })).then(results => {
            if (!active) return;
            const byId = new Map(results.filter(result => result.status === "fulfilled").map(result => result.value));
            const enrich = items => items.map(item => byId.has(listingIdFor(item)) ? { ...item, recommendationDietary: byId.get(listingIdFor(item)) } : item);
            setFrequentlyBought(enrich);
            setSimilarProducts(enrich);
          });
        }
      } catch {
        if (active) {
          setFrequentlyBought([]);
          setSimilarProducts([]);
          setSimilarCategorySlug("");
        }
      } finally {
        if (active) {
          setRecommendationsLoading(false);
        }
      }
    }

    loadProductRecommendations();

    return () => {
      active = false;
    };
  }, [
    product?.slug,
    product?.displayName,
    product?.category?.name,
    product?.category?.slug,
    product?.family?.name,
    product?.variant?.name,
  ]);

  if (loading) {
    return (
      <main className="min-h-screen bg-[linear-gradient(180deg,#dcefe9_0%,#edf5f2_24%,#f4efe5_58%,#deedf1_100%)] sm:bg-[#f5f4ef]">
        <div className="page-shell py-10">
          <div className="h-[560px] animate-pulse rounded-[24px] border border-stone-200 bg-white" />
        </div>
      </main>
    );
  }

  if (error || !product) {
    return (
      <main className="min-h-screen bg-[#f5f4ef]">
        <div className="page-shell py-12">
          <EmptyState
            title="Product unavailable"
            description={error || "This published product could not be found."}
          />
        </div>
      </main>
    );
  }

  const productImages = (
    product.images?.length
      ? product.images
      : product.image?.url
      ? [product.image]
      : []
  ).filter((image) => Boolean(image?.url));

  const productGalleryItems = productImages.length
    ? [
        {
          type: "image",

          image: productImages[0],
        },
        {
          type: "details",
        },
        ...productImages.slice(1).map((image) => ({
          type: "image",

          image,
        })),
      ]
    : [
        {
          type: "details",
        },
      ];

  const imageCount = productGalleryItems.length;
  const selectedProductPhoto = productImages[activeProductPhoto] || productImages[0] || null;

  const hostFacts = product.hostFoodFacts || product.hostSubmission?.foodFacts || null;
  const catalogNutrition = product.nutrition || {};
  const declaredNutrition = hostFacts?.nutrition || null;
  const hasCatalogNutrition = Boolean(catalogNutrition.nutrients?.length);
  const hasDeclaredNutrition = Boolean(declaredNutrition?.nutrients?.length);
  const factsNutrition = hasCatalogNutrition || !declaredNutrition ? catalogNutrition : declaredNutrition;
  const usesDeclaredNutrition = Boolean(product.isHostListing || (declaredNutrition && !hasCatalogNutrition));
  const extraDeclaredNutrition = !product.isHostListing && hasCatalogNutrition && Boolean(declaredNutrition && (hasDeclaredNutrition || declaredNutrition.basis || declaredNutrition.servingSize));
  const declaredAllergens = hostFacts?.allergens || [];
  const catalogAllergens = product.allergens || [];
  const factsAllergens = catalogAllergens.length ? catalogAllergens : declaredAllergens;
  const factsIngredients = product.ingredientDeclarationText || hostFacts?.ingredientDeclarationText || "";
  const allergenFacts = {
    catalog: catalogAllergens,
    seller: declaredAllergens,
    statements: [
      { text: product.allergenStatement, source: "Catalog" },
      { text: hostFacts?.allergenStatement, source: "Seller" },
    ],
  };
  const dietaryDeclaration = String(hostFacts?.dietary || product.hostSubmission?.dietary || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const dietaryLabels = { vegetarian: "Vegetarian", vegan: "Vegan", non_vegetarian: "Non-vegetarian", nonveg: "Non-vegetarian", other: "Other / mixed" };
  const declaredDietaryLabel = dietaryLabels[dietaryDeclaration] || (dietaryDeclaration && dietaryDeclaration !== "not_declared" ? productDetailLabel(dietaryDeclaration) : "");
  const renderServingSize = value => typeof value === "string" ? value.trim() : value ? formatQuantity(value) : "";

  const hasClaimsOrCertifications =
    product.claims?.length > 0 || product.certifications?.length > 0;

  const countryMeta = resolveCountryMeta(product.countryOfOrigin);

  const countryCopy = countryDescription(product.countryOfOrigin);

  return (
    <main className="ep-product-page min-h-screen bg-[#FDFDFA] text-[#202421] max-sm:min-w-0 max-sm:w-full">
      <div className="mx-auto w-full max-w-[1480px] px-5 pb-14 pt-0 sm:px-9 lg:px-14 max-sm:min-w-0 max-sm:px-2.5 max-sm:pb-6">
        <div className="flex items-center justify-between gap-4 border-b border-[#E7E9E4] py-0.5 max-sm:flex-wrap max-sm:gap-x-3 max-sm:gap-y-0 max-sm:py-1">
          <Link to="/grocery" className="focus-ring inline-flex min-h-11 items-center gap-2 text-sm font-medium text-[#35463B] transition hover:text-[#C86C42] sm:min-h-9">
            <ArrowLeft size={17} aria-hidden="true" /> Back to Grocery
          </Link>
          <div className="flex flex-wrap items-center justify-end gap-4 max-sm:min-w-0 max-sm:gap-x-3 max-sm:gap-y-0">
            <Link
              to={`/report-listing?listingUrl=${encodeURIComponent(`/grocery/product/${product.slug}`)}`}
              className="focus-ring inline-flex min-h-11 items-center text-sm font-semibold text-[#955338] hover:underline sm:min-h-9"
            >Report listing</Link>
          <a href="#ep-product-facts" className="focus-ring inline-flex min-h-11 items-center gap-2 text-sm font-medium text-[#35463B] transition hover:text-[#C86C42] sm:min-h-9">
            Product information <ArrowRight size={16} aria-hidden="true" />
          </a>
          </div>
        </div>

        <section className="ep-product-hero relative grid min-w-0 gap-0 border-b border-[#E2E5DE] lg:min-h-[calc(100svh-120px)] lg:items-stretch lg:grid-cols-[minmax(0,1.07fr)_minmax(0,0.93fr)] max-sm:grid-cols-[minmax(0,1fr)]">
          <div className="min-w-0 lg:flex lg:min-h-0 lg:flex-col lg:pr-10 xl:pr-16">
            <div className="relative flex min-h-[390px] flex-col justify-center overflow-hidden bg-[#EEF2EC] sm:min-h-[540px] lg:min-h-0 lg:flex-1 max-sm:min-h-0 max-sm:justify-start max-sm:pb-2">
              <div className="absolute left-5 top-6 z-10 text-xs font-semibold tracking-[0.08em] text-[#5C6A60] sm:left-8 sm:top-8 max-sm:left-3 max-sm:top-3 max-sm:text-[13px]">
                {product.category?.name || "EPANTRY grocery"}
              </div>
              <div ref={mobileHeroGalleryRef} className="flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain px-4 pb-6 pt-16 [scrollbar-width:thin] lg:hidden max-sm:relative max-sm:w-full max-sm:min-w-0 max-sm:gap-0 max-sm:px-0 max-sm:pb-0 max-sm:pt-9 max-sm:[scrollbar-width:none]" aria-label="Swipe product images and details">
                {productGalleryItems.map((item, index) => (
                  <div
                    key={item.type === "details" ? "mobile-product-details-sheet" : `mobile-${item.image?.url}-${index}`}
                    className="h-[340px] w-[88%] shrink-0 snap-center overflow-hidden border border-[#E4E8E0] bg-[#fffefa] sm:h-[470px] max-sm:h-auto max-sm:aspect-square max-sm:w-full max-sm:min-w-0 max-sm:snap-start"
                  >
                    {item.type === "details" ? (
                      <ProductDetailsSheet product={product} />
                    ) : (
                      <img {...publicImageProps(item.image.url, { widths: [480, 720, 960], sizes: "(max-width: 640px) 88vw, 45vw" })} alt={item.image.alt || product.displayName} className="h-full w-full object-contain p-5 max-sm:p-2.5" />
                    )}
                  </div>
                ))}
              </div>
              <div
                className="relative mx-auto hidden h-[575px] w-full items-center justify-center overflow-hidden px-5 pb-7 pt-12 lg:flex lg:h-full lg:min-h-0 xl:px-7"
                onMouseMove={(event) => {
                  if (!selectedProductPhoto?.url) return;
                  const bounds = event.currentTarget.getBoundingClientRect();
                  const x = Math.max(0, Math.min(100, ((event.clientX - bounds.left) / bounds.width) * 100));
                  const y = Math.max(0, Math.min(100, ((event.clientY - bounds.top) / bounds.height) * 100));
                  setZoomPreview({ url: selectedProductPhoto.url, alt: selectedProductPhoto.alt || product.displayName, x, y });
                }}
                onMouseLeave={() => setZoomPreview(null)}
              >
                {selectedProductPhoto?.url ? (
                  <img {...publicImageProps(selectedProductPhoto.url, { widths: [640, 960, 1280], sizes: "(max-width: 1280px) 52vw, 48vw", priority: true })} alt={selectedProductPhoto.alt || product.displayName} className="h-full w-full object-contain drop-shadow-[0_15px_25px_rgba(20,54,42,0.10)] transition-opacity duration-300" />
                ) : (
                  <span className="flex flex-col items-center gap-3 text-[#849187]"><Package size={72} strokeWidth={1.1} aria-hidden="true" /><span className="text-sm">Product image not available</span></span>
                )}
              </div>
              {productImages.length > 1 && (
                <span className="pointer-events-none absolute bottom-7 left-7 z-10 hidden rounded-full border border-[#D2DED4] bg-white/90 px-3 py-1.5 text-[13px] font-semibold text-[#173F35] lg:block">
                  {String(Math.min(activeProductPhoto, productImages.length - 1) + 1).padStart(2, "0")} / {String(productImages.length).padStart(2, "0")}
                </span>
              )}
              <button type="button" onClick={() => setShowAllImages(true)} className="focus-ring absolute bottom-5 right-5 z-10 inline-flex min-h-11 items-center gap-2 rounded-full border border-[#D8DED4] bg-white/95 px-4 text-sm font-semibold text-[#173F35] transition hover:border-[#173F35] sm:bottom-8 sm:right-8 max-sm:static max-sm:mr-2 max-sm:mt-2 max-sm:self-end">
                <ZoomIn size={17} aria-hidden="true" /> View gallery
              </button>
            </div>
            <div className="flex items-center gap-2.5 overflow-x-auto border-b border-[#DDE6DB] py-3 sm:gap-3 sm:py-4 lg:h-[108px] lg:flex-none lg:py-2 max-sm:min-w-0 max-sm:gap-2 max-sm:px-1 max-sm:py-2.5 max-sm:[scrollbar-width:thin]" role="group" aria-label="Select product photos or open the product information gallery">
              {productGalleryItems.map((item, index) => (
                <button
                  key={item.type === "details" ? "product-facts-gallery-tile" : `product-tile-${item.image?.url}-${index}`}
                  type="button"
                  onClick={() => {
                    if (item.type === "details") {
                      setShowAllImages(true);
                    } else {
                      // ProductGalleryItems has one details tile at index 1.
                      setActiveProductPhoto(index === 0 ? 0 : index - 1);
                      setZoomPreview(null);
                      const mobileTrack = mobileHeroGalleryRef.current;
                      const mobileSlide = mobileTrack?.children[index];
                      if (mobileTrack && mobileSlide && window.innerWidth < 1024) {
                        mobileTrack.scrollTo({
                          left: mobileSlide.offsetLeft - mobileTrack.offsetLeft,
                          behavior: "smooth",
                        });
                      }
                    }
                  }}
                  aria-pressed={item.type === "image" ? (index === 0 ? 0 : index - 1) === activeProductPhoto : undefined}
                  className={`focus-ring flex h-[75px] w-[75px] shrink-0 items-center justify-center overflow-hidden rounded-[10px] border bg-[#FFFEFA] text-[#173F35] transition hover:border-[#173F35] sm:h-[88px] sm:w-[88px] max-sm:h-[60px] max-sm:w-[60px] ${item.type === "image" && (index === 0 ? 0 : index - 1) === activeProductPhoto ? "border-[#C86C42] ring-2 ring-[#C86C42]/30" : "border-[#DBDFD7]"}`}
                  aria-label={item.type === "details" ? "Open full product information sheet" : `Show ${item.image?.alt || "product photograph"}`}
                >
                  {item.type === "details" ? (
                    <div className="flex h-full w-full flex-col overflow-hidden bg-[#FFFCF7] text-left" aria-hidden="true">
                      <div className="bg-[#DDECE6] px-2 py-1.5 text-[8px] font-semibold tracking-wide text-[#174E49]">EPANTRY</div>
                      <div className="flex flex-1 flex-col justify-center gap-1 px-2.5">
                        <span className="line-clamp-2 text-[9px] font-semibold leading-tight text-[#173F35]">{product.displayName}</span>
                        <span className="h-px bg-[#D6DDD5]" />
                        <span className="text-[8px] text-[#617269]">{visibleProductBrand(product) || "Product"}</span>
                        <span className="h-px bg-[#D6DDD5]" />
                        <span className="text-[8px] text-[#617269]">{formatQuantity(product.netQuantity)}</span>
                      </div>
                    </div>
                  ) : (
                    <img {...publicImageProps(item.image.url, { widths: [160, 320], sizes: "88px" })} alt={item.image.alt || product.displayName} className="h-full w-full object-contain p-1.5" />
                  )}
                </button>
              ))}
            </div>
          </div>

          <div className="min-w-0 px-1 pb-10 pt-9 sm:px-4 sm:pt-14 lg:pb-4 lg:pl-8 lg:pt-6 xl:pl-14 xl:pt-8 max-sm:px-1 max-sm:pb-5 max-sm:pt-4">
            <div className="flex flex-wrap items-center gap-3 text-sm font-medium text-[#173F35]">
              <span className="h-[2px] w-7 bg-[#C86C42]" aria-hidden="true" />
              {visibleProductBrand(product) || "EPANTRY grocery"}
            </div>
            <h1 className="mt-5 max-w-[650px] break-words text-[38px] font-medium leading-[1.09] tracking-[-0.055em] text-[#202421] sm:text-[50px] xl:text-[clamp(44px,4.4vw,66px)] max-sm:mt-2 max-sm:text-[30px] max-sm:leading-[1.15] max-sm:[overflow-wrap:anywhere]">
              {product.displayName}
            </h1>
            {product.variant?.name && product.variant.name !== product.displayName && (
              <p className="mt-2 text-xl font-medium text-[#6E806B] sm:text-2xl">{product.variant.name}</p>
            )}
            <div className="mt-7 flex flex-wrap items-center gap-x-3 gap-y-2 border-y border-[#E0E6DF] py-4 max-sm:mt-3 max-sm:gap-y-1 max-sm:py-2.5">
              {product.category?.name && (
                <span className="text-[14px] font-medium text-[#34685C]">{product.category.name}</span>
              )}
              {product.category?.name && <span className="h-1 w-1 rounded-full bg-[#9CAEA5]" aria-hidden="true" />}
              <span className="text-[16px] font-semibold text-[#202421]">{formatQuantity(product.netQuantity)}</span>
              {product.pack?.name &&
                product.pack.name !== product.displayName &&
                String(product.pack.name).replace(/\s+/g, "").toLowerCase() !==
                  String(formatQuantity(product.netQuantity)).replace(/\s+/g, "").toLowerCase() && (
                  <span className="text-[14px] font-medium text-[#637267]">{product.pack.name}</span>
                )}
            </div>
            {product.description && product.description.trim() !== "Created through governed M14 NPI to M04 catalog handoff." && <p className="mt-5 max-w-xl whitespace-pre-line text-[15px] leading-[1.75] text-[#495149] sm:text-base max-sm:mt-3 max-sm:leading-6">{product.description}</p>}
            {(!product.description || product.description.trim() === "Created through governed M14 NPI to M04 catalog handoff.") && product.ingredientDeclarationText && (
              <p className="mt-5 max-w-xl text-[15px] leading-[1.75] text-[#495149] sm:text-base max-sm:mt-3 max-sm:leading-6">{product.ingredientDeclarationText}</p>
            )}
            {product.countryOfOrigin && (
              <button type="button" onClick={() => setCountryPanelOpen(true)} className="focus-ring mt-7 inline-flex items-center gap-2 border-b border-[#C2CDC2] pb-2 text-sm font-medium text-[#173F35] transition hover:border-[#173F35] max-sm:mt-3 max-sm:max-w-full">
                <span aria-hidden="true">{countryMeta.flag}</span> Origin: {product.countryOfOrigin} <ArrowRight size={15} aria-hidden="true" />
              </button>
            )}
            <div className="mt-5 sm:mt-6">
              <MarketplaceOffers key={product.slug} product={product} />
            </div>
            <a href="#ep-product-facts" className="focus-ring mt-8 inline-flex min-h-11 items-center gap-3 border-b border-[#173F35] text-sm font-semibold text-[#173F35] transition hover:text-[#C86C42] max-sm:mt-3">
              See complete product details <ArrowRight size={17} aria-hidden="true" />
            </a>
          </div>
          {zoomPreview && (
            <div
              className="pointer-events-none absolute inset-y-0 right-0 z-30 hidden w-[46.5%] overflow-hidden border-l border-[#D7DDCF] bg-[#FDFDFA] shadow-[-16px_0_36px_rgba(23,63,53,0.10)] lg:block"
              role="img"
              aria-label={`Zoomed preview of ${zoomPreview.alt}`}
            >
              <div
                className="h-full w-full bg-white bg-no-repeat"
                style={{
                  backgroundImage: `url(${zoomPreview.url})`,
                  backgroundPosition: `${zoomPreview.x}% ${zoomPreview.y}%`,
                  backgroundSize: "235%",
                }}
              />
            </div>
          )}
        </section>
        <SponsoredCampaignSlot
          placement="product_detail"
          slotKey="product_overview"
          embedded
        />

        {showAllImages && (
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-stone-950/65 p-2 backdrop-blur-sm sm:p-8"
            role="dialog"
            aria-modal="true"
            aria-label="All product images"
            onClick={() => setShowAllImages(false)}
          >
            <div
              className="relative flex max-h-[92dvh] w-full max-w-6xl flex-col overflow-hidden rounded-[20px] border border-white/20 bg-[#F5F8F8] shadow-2xl max-sm:h-[min(88dvh,760px)] max-sm:rounded-[17px] max-sm:border-[#D7DDCF] max-sm:bg-[#F7F6F2]"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex shrink-0 items-center justify-between border-b border-[#D7E3E5] bg-[#F8FBFA] px-5 py-4 sm:px-6 max-sm:bg-[#F7F6F2] max-sm:px-4 max-sm:py-3">
                <div>
                  <p className="text-[12px] font-black uppercase tracking-[0.14em] text-emerald-700 max-sm:text-[#C86C42]">
                    Product gallery
                  </p>
                  <h2 className="mt-1 max-w-[240px] truncate text-lg font-bold text-[#202421] sm:font-black">
                    <span className="sm:hidden">{product.displayName}</span>
                    <span className="hidden sm:inline">All images ({imageCount})</span>
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={() => setShowAllImages(false)}
                  className="focus-ring grid h-10 w-10 place-items-center rounded-full border border-stone-200 bg-white text-stone-700 transition hover:bg-stone-100"
                  aria-label="Close product gallery"
                >
                  <X size={19} aria-hidden="true" />
                </button>
              </div>

              <div className="min-h-0 flex-1 p-2 sm:overflow-y-auto sm:overscroll-y-auto sm:p-5 sm:[scrollbar-width:thin]">
                <div
                  ref={galleryTrackRef}
                  onScroll={(event) => {
                    if (window.matchMedia('(min-width: 640px)').matches) return;
                    const track = event.currentTarget;
                    const width = track.clientWidth;
                    if (width > 0) setGallerySlideIndex(Math.min(imageCount - 1, Math.max(0, Math.round(track.scrollLeft / width))));
                  }}
                  className="max-sm:flex max-sm:h-full max-sm:snap-x max-sm:snap-mandatory max-sm:gap-0 max-sm:overflow-x-auto max-sm:overflow-y-hidden max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden sm:grid sm:auto-rows-auto sm:items-stretch sm:gap-4 sm:grid-cols-2"
                  aria-label="Product images and details, swipe horizontally"
                >
                  {productGalleryItems.map((item, index) =>
                    item.type === "details" ? (
                      <div
                        key="all-product-details-sheet"
                        className="h-[min(53dvh,420px)] min-h-[280px] self-start overflow-hidden rounded-[14px] border border-[#CDDFE2] bg-white max-sm:h-full max-sm:min-h-0 max-sm:w-full max-sm:flex-none max-sm:snap-start max-sm:rounded-[12px]"
                      >
                        <ProductDetailsSheet product={product} />
                      </div>
                    ) : (
                      <div
                        key={`all-${item.image.url}-${index}`}
                        className="flex h-[min(67dvh,560px)] min-h-[340px] items-center justify-center overflow-hidden rounded-[14px] border border-[#CDDFE2] bg-white max-sm:h-full max-sm:min-h-0 max-sm:w-full max-sm:flex-none max-sm:snap-start max-sm:rounded-[12px]"
                      >
                        <img
                          src={item.image.url}
                          {...publicImageProps(item.image.url, { widths: [480, 720, 960, 1280], sizes: "(max-width: 640px) 94vw, 50vw" })}
                          alt={item.image.alt || product.displayName}
                          className="h-full w-full object-contain p-5 sm:p-8"
                        />
                      </div>
                    )
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[#D7DDCF] bg-[#F7F6F2] px-4 py-2.5 sm:hidden">
                <div className="min-w-0">
                  <span className="text-xs font-bold tracking-[0.08em] text-[#173F35]">
                    {String(gallerySlideIndex + 1).padStart(2, '0')} / {String(imageCount).padStart(2, '0')}
                  </span>
                  <p className="mt-0.5 text-xs text-[#69766C]">
                    {productGalleryItems[gallerySlideIndex]?.type === 'details' ? 'Product information' : 'Product photo'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => moveGallerySlide(-1)} disabled={gallerySlideIndex === 0} aria-label="Previous image" className="focus-ring grid size-10 place-items-center rounded-full border border-[#D7DDCF] bg-white text-[#173F35] disabled:opacity-35"><ArrowLeft size={19} /></button>
                  <button type="button" onClick={() => moveGallerySlide(1)} disabled={gallerySlideIndex === imageCount - 1} aria-label="Next image" className="focus-ring grid size-10 place-items-center rounded-full border border-[#D7DDCF] bg-white text-[#173F35] disabled:opacity-35"><ArrowRight size={19} /></button>
                </div>
              </div>
            </div>
          </div>
        )}

        {countryPanelOpen && product.countryOfOrigin ? (
          <div
            className="fixed inset-0 z-[140] bg-stone-950/10 backdrop-blur-[1px]"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) {
                setCountryPanelOpen(false);
              }
            }}
          >
            <aside
              className="absolute right-4 top-[96px] flex max-h-[min(78dvh,660px)] w-[min(400px,calc(100vw-32px))] flex-col overflow-hidden rounded-[20px] border border-[#D6D9E9] bg-[#FCFBFF] text-[#202421] shadow-[0_24px_70px_rgba(28,25,23,0.22)] sm:right-6 sm:top-[104px]"
              role="dialog"
              aria-modal="true"
              aria-label={`About ${product.countryOfOrigin}`}
            >
              <div className="relative shrink-0 overflow-hidden border-b border-[#D4D6E8] bg-[#E6DFF8] px-5 pb-5 pt-6 text-[#242638]">
                <button
                  type="button"
                  onClick={() => setCountryPanelOpen(false)}
                  className="focus-ring absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full border border-[#BDB5D4] bg-white/80 text-[#292C3E] transition hover:bg-white"
                  aria-label="Close country panel"
                >
                  <X size={18} aria-hidden="true" />
                </button>

                <div className="flex items-center gap-3 pr-11">
                  <span
                    className="text-[42px] leading-none drop-shadow-sm"
                    aria-hidden="true"
                  >
                    {countryMeta.flag}
                  </span>

                  <div className="min-w-0 pb-1">
                    <p className="text-[13px] font-semibold uppercase tracking-[0.07em] text-[#5E567E]">
                      Country of origin
                    </p>
                    <h2 className="mt-1 break-words text-[27px] font-semibold tracking-[-0.03em] text-[#242638]">
                      {product.countryOfOrigin}
                    </h2>
                  </div>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-auto bg-[#FCFBFF] px-5 py-5 [scrollbar-width:thin]">
                <section>
                  <p className="text-[12px] font-black uppercase tracking-[0.16em] text-emerald-700">
                    About the origin
                  </p>

                  <div className="mt-3 space-y-3 text-[15px] font-normal leading-6 text-[#424351]">
                    {countryCopy.map((paragraph) => (
                      <p key={paragraph}>{paragraph}</p>
                    ))}
                  </div>
                </section>

                <section className="mt-5 border-t border-stone-200 pt-5">
                  <div>
                    <p className="text-[12px] font-black uppercase tracking-[0.16em] text-emerald-700">
                      More from {product.countryOfOrigin}
                    </p>
                    <h3 className="mt-1 text-xl font-semibold tracking-[-0.025em] text-[#242638]">
                      Grocery & recipes on EPANTRY
                    </h3>
                  </div>

                  {countryListingsLoading ? (
                    <div className="mt-3 grid gap-2.5">
                      {Array.from({ length: 4 }).map((_, index) => (
                        <div
                          key={index}
                          className="h-[74px] animate-pulse rounded-2xl border border-stone-200 bg-white"
                        />
                      ))}
                    </div>
                  ) : countryListings.length > 0 ? (
                    <div className="mt-3 grid gap-2.5">
                      {countryListings.map((listing, index) => (
                        <CountryListingCard
                          key={`${listing.type}-${
                            listing.type === "recipe"
                              ? getCountryRecipePath(listing.item)
                              : getProductRecommendationKey(listing.item)
                          }-${index}`}
                          listing={listing}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="mt-3 rounded-2xl border border-dashed border-stone-300 bg-white px-4 py-4 text-[13px] font-semibold leading-5 text-stone-500">
                      No other published grocery or recipe listing from this
                      country is available yet.
                    </div>
                  )}
                </section>
              </div>
            </aside>
          </div>
        ) : null}

        <SponsoredCampaignSlot
          placement="product_detail"
          slotKey="product_details"
          embedded
        />

        <section id="ep-product-facts" className="scroll-mt-20 border-t border-[#D7DBD3] pt-10 sm:pt-14 max-sm:pt-5">
          <div className="grid gap-0 border-b border-[#DDE0D9] lg:grid-cols-[minmax(260px,0.64fr)_minmax(0,1.36fr)]">
            <div className="bg-[#E9E3F5] px-6 py-9 sm:px-9 sm:py-11 max-sm:px-4 max-sm:py-4">
              <p className="text-sm font-semibold text-[#65567B]">01 / Product information</p>
              <h2 className="mt-4 text-3xl font-semibold leading-tight tracking-[-0.045em] text-[#242638] sm:text-[42px] max-sm:mt-1.5 max-sm:text-[24px]">Everything about<br className="max-sm:hidden" /><span className="sm:hidden"> </span>this product.</h2>
            </div>
            <div className="min-w-0 bg-[#FFFDF9] px-6 py-7 sm:px-9 sm:py-9 max-sm:px-4 max-sm:py-2">
              {!product.isHostListing && product.description && product.description.trim() !== "Created through governed M14 NPI to M04 catalog handoff." && (
                <div className="border-b border-[#DDE0D9] pb-7">
                  <h3 className="text-lg font-semibold text-[#173F35]">About this product</h3>
                  <p className="mt-3 whitespace-pre-line text-[15px] leading-7 text-[#4C554D]">{product.description}</p>
                </div>
              )}
              <dl className="grid gap-x-10 sm:grid-cols-2 max-sm:grid-cols-2 max-sm:gap-x-4">
                {[
                  ["Brand", visibleProductBrand(product) || "Not declared"],
                  ["Product family", product.family?.name || "Not declared"],
                  ["Variant", product.variant?.name || "Not declared"],
                  ["Category", product.category?.name || "Not declared"],
                  ["Net quantity", formatQuantity(product.netQuantity)],
                  ["Pack", product.pack?.name || product.pack?.type || "Not declared"],
                  ["Pack type", product.pack?.type || "Not declared"],
                  ["Units per pack", product.pack?.multipackCount != null ? String(product.pack.multipackCount) : "Not declared"],
                  ["Manufacturer / packer", product.manufacturerName || "Not declared"],
                  ["Serving size", product.nutrition?.servingSize ? formatQuantity(product.nutrition.servingSize) : product.servingSize || "Not declared"],
                ].map(([label, value]) => (
                  <div key={label} className="min-w-0 border-b border-[#DEE4DF] py-4 max-sm:py-2.5">
                    <dt className="text-[13px] font-medium text-[#737970]">{label}</dt>
                    <dd className="mt-1 break-words text-base font-semibold text-[#202421] max-sm:text-[15px] max-sm:[overflow-wrap:anywhere]">{value}</dd>
                  </div>
                ))}
                <div className="min-w-0 border-b border-[#DEE4DF] py-4 max-sm:py-2.5">
                  <dt className="text-[13px] font-medium text-[#737970]">Country of origin</dt>
                  <dd className="mt-1">
                    {product.countryOfOrigin ? (
                      <button type="button" onClick={() => setCountryPanelOpen(true)} className="focus-ring inline-flex items-center gap-2 text-base font-semibold text-[#173F35] hover:underline">
                        {countryMeta.flag} {product.countryOfOrigin} <ArrowRight size={16} aria-hidden="true" />
                      </button>
                    ) : <span className="font-semibold">Not declared</span>}
                  </dd>
                </div>
                <div className="min-w-0 border-b border-[#DEE4DF] py-4 max-sm:py-2.5">
                  <dt className="text-[13px] font-medium text-[#737970]">Barcode / GTIN</dt>
                  <dd className="mt-2 min-w-0"><ProductBarcode value={product.gtin || product.barcode} compact /></dd>
                </div>
              </dl>
            </div>
          </div>
        </section>

        <section className="ep-product-safety-grid" aria-label="Ingredients, safety and nutrition">
          <style>{`
            .ep-product-safety-grid { display:grid; grid-template-columns:minmax(0,1fr); align-items:stretch; gap:20px; padding-top:24px; min-width:0; }
            .ep-product-safety-grid .ep-facts-panel { min-width:0; display:flex; flex-direction:column; border:1px solid #D7DDCF; border-radius:12px; overflow:hidden; background:#F7F6F2; }
            .ep-product-safety-grid .ep-facts-heading { padding:20px 24px; display:flex; align-items:center; gap:14px; min-height:84px; border-bottom:1px solid #D7DDCF; }
            .ep-product-safety-grid .ep-facts-heading--safety { background:#C56C42; color:#202421; }
            .ep-product-safety-grid .ep-facts-heading--nutrition { background:#D7DDCF; color:#173F35; }
            .ep-product-safety-grid .ep-facts-heading > p { margin:0; font-size:16px; font-weight:700; line-height:1.5; color:inherit !important; border-right:1px solid currentColor; padding-right:14px; }
            .ep-product-safety-grid .ep-facts-heading > h2 { margin:0; font-size:clamp(23px,2.1vw,30px) !important; line-height:1.2 !important; letter-spacing:-.035em; font-weight:700; color:inherit !important; }
            .ep-product-safety-grid .ep-facts-content { flex:1; min-width:0; padding:16px 22px 20px; background:#F7F6F2; overflow-wrap:anywhere; }
            .ep-product-safety-grid .ep-facts-content--safety { display:flex; flex-direction:column; }
            .ep-product-safety-grid .ep-facts-content--nutrition { display:flex; flex-direction:column; background:#E9EDE3; }
            .ep-product-safety-grid .ep-facts-accordion { flex:1; background:transparent; border:0; }
            .ep-product-safety-grid .ep-facts-accordion > details { border-bottom:1px solid #D7DDCF; }
            .ep-product-safety-grid .ep-facts-accordion > details:last-child { border-bottom:0; }
            .ep-product-safety-grid .ep-facts-accordion > details > summary { min-height:62px; padding:10px 8px; }
            .ep-product-safety-grid .ep-facts-accordion > details > summary:hover { background:#E9EDE3; }
            .ep-product-safety-grid .ep-facts-accordion > details[open] { border-left-color:#C56C42; }
            .ep-product-safety-grid .ep-facts-accordion > details[open] > summary { background:#F2E2D7; }
            .ep-product-safety-grid .ep-facts-accordion > details > summary > span:first-child > span:first-child { background:#E5E9DF; border:0; color:#173F35; }
            .ep-product-safety-grid .ep-facts-accordion > details[open] > summary > span:first-child > span:first-child { background:#C56C42; color:#202421; }
            .ep-product-safety-grid .ep-facts-accordion > details > summary > span:last-child { background:transparent; border:0; color:#173F35; }
            .ep-product-safety-grid .ep-facts-accordion > details[open] > summary > span:last-child { background:#173F35; color:#F7F6F2; }
            .ep-product-safety-grid .ep-facts-accordion > details > div { padding:12px 12px 16px; background:#F7F6F2; }
            .ep-product-safety-grid .ep-ingredient-content { display:grid; gap:14px; min-width:0; }
            .ep-product-safety-grid .ep-ingredient-declaration { min-width:0; background:#F7F6F2; border-top:2px solid #C56C42; }
            .ep-product-safety-grid .ep-ingredient-source { margin:0; padding:9px 10px; background:#D7DDCF; color:#173F35; font-size:14px; line-height:1.4; font-weight:650; display:flex; align-items:center; justify-content:space-between; gap:8px; }
            .ep-product-safety-grid .ep-ingredient-count { font-variant-numeric:tabular-nums; }
            .ep-product-safety-grid .ep-ingredient-items { list-style:none; margin:0; padding:0; display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,215px),1fr)); column-gap:12px; }
            .ep-product-safety-grid .ep-ingredient-item { min-width:0; display:grid; grid-template-columns:28px minmax(0,1fr); align-items:start; gap:9px; padding:10px 5px; border-bottom:1px solid #D7DDCF; }
            .ep-product-safety-grid .ep-ingredient-item--wide { grid-column:1 / -1; }
            .ep-product-safety-grid .ep-ingredient-index { display:grid; place-items:center; min-height:27px; padding:2px; background:#F2E2D7; color:#202421; border-radius:4px; font-size:12px; font-weight:650; font-variant-numeric:tabular-nums; line-height:1.3; }
            .ep-product-safety-grid .ep-ingredient-text { color:#202421; font-size:15px; line-height:1.5; font-weight:500; white-space:pre-wrap; overflow-wrap:anywhere; padding-top:2px; }
            .ep-product-safety-grid .ep-nutrition-table { display:flex; flex-direction:column; min-width:0; border:1px solid #CCD4C5; border-radius:8px; overflow:hidden; background:#F7F6F2; }
            .ep-product-safety-grid .ep-nutrition-table + .ep-nutrition-table { margin-top:12px; }
            .ep-product-safety-grid .ep-nutrition-caption { background:#173F35; color:#F7F6F2 !important; padding:11px 16px; font-weight:600; font-size:14px; }
            .ep-product-safety-grid .ep-nutrition-basis { background:#F7F6F2; padding:14px 16px; }
            .ep-product-safety-grid .ep-nutrition-rows { display:flex; flex-direction:column; padding:0; }
            .ep-product-safety-grid .ep-nutrition-rows > div { padding:13px 16px; min-height:48px; border-color:#D7DDCF; }
            .ep-product-safety-grid .ep-nutrition-rows > div:nth-child(even) { background:#EDF0E7; }
            .ep-product-safety-grid .ep-nutrition-rows dd { font-size:17px; color:#173F35; max-width:55%; text-align:right; overflow-wrap:anywhere; flex-shrink:1; }
            .ep-product-safety-grid .ep-nutrition-review { border-top:1px solid #CCD4C5; padding:10px 0 0; color:#173F35; }
            .ep-product-safety-grid #product-nutrition-intelligence-slot:not(:empty) { margin-top:12px; }
            .ep-product-safety-grid .ep-allergen-unified:not(:empty) + .ep-allergen-fallback { display:none; }
            .ep-product-safety-grid .ep-allergen-disclosure { display:grid; gap:12px; }
            .ep-product-safety-grid .ep-allergen-statement { border-left:3px solid #C56C42; background:#F2E2D7; padding:12px 14px; }
            .ep-product-safety-grid .ep-allergen-row { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.4fr); gap:10px; padding:11px 0; border-bottom:1px solid #D7DDCF; }
            .ep-product-safety-grid .ep-allergen-status { display:flex; flex-direction:column; align-items:flex-start; color:#173F35; }
            .ep-product-safety-grid .ep-allergen-meta, .ep-product-safety-grid .ep-allergen-caution { font-size:13px; line-height:1.45; color:#53635A; }
            @media(min-width:1024px) {
              .ep-product-safety-grid { grid-template-columns:repeat(2,minmax(0,1fr)); gap:24px; padding-top:36px; }
              .ep-product-safety-grid:not(:has(.ep-facts-accordion details[open])) .ep-nutrition-table:first-child:not(:has(+ .ep-nutrition-table)) { flex:1; }
              .ep-product-safety-grid:not(:has(.ep-facts-accordion details[open])) .ep-nutrition-table:first-child:not(:has(+ .ep-nutrition-table)) .ep-nutrition-rows { flex:1; }
              .ep-product-safety-grid:not(:has(.ep-facts-accordion details[open])) .ep-nutrition-table:first-child:not(:has(+ .ep-nutrition-table)) .ep-nutrition-rows > div { flex:1; }
              .ep-product-safety-grid:not(:has(.ep-facts-accordion details[open])) .ep-facts-accordion { display:flex; flex-direction:column; }
              .ep-product-safety-grid:not(:has(.ep-facts-accordion details[open])) .ep-facts-accordion > details { flex:1; display:flex; flex-direction:column; justify-content:center; }
            }
            @media(max-width:639px) {
              .ep-product-safety-grid { gap:18px; padding-top:20px; }
              .ep-product-safety-grid .ep-facts-heading { padding:16px 12px; min-height:68px; gap:10px; }
              .ep-product-safety-grid .ep-facts-content { padding:10px 10px 14px; }
              .ep-product-safety-grid .ep-facts-accordion > details > summary { min-height:58px; padding:8px 4px; }
              .ep-product-safety-grid .ep-nutrition-caption, .ep-product-safety-grid .ep-nutrition-basis, .ep-product-safety-grid .ep-nutrition-rows > div { padding:11px 12px; }
            }
          `}</style>
          <div className="ep-facts-panel">
            <header className="ep-facts-heading ep-facts-heading--safety">
              <p>02</p>
              <h2>Ingredients & safety</h2>
            </header>
            <div className="ep-facts-content ep-facts-content--safety">
              <div className="ep-facts-accordion min-w-0">
              <DetailCard
                title="Ingredients"
                icon={Package}
              >
                <div className="ep-ingredient-content">
                  {factsIngredients && (
                    <IngredientDeclarationList
                      title={product.isHostListing || (!product.ingredientDeclarationText && hostFacts?.ingredientDeclarationText) ? "Seller declaration" : "Ingredient declaration"}
                      value={factsIngredients}
                    />
                  )}

                  {hostFacts?.ingredientDeclarationText && product.ingredientDeclarationText && hostFacts.ingredientDeclarationText !== product.ingredientDeclarationText && (
                    <IngredientDeclarationList title="Seller-declared ingredients" value={hostFacts.ingredientDeclarationText} />
                  )}
                  {product.ingredients?.length > 0 ? (
                    <div className="ep-ingredient-declaration">
                      <p className="ep-ingredient-source">Ingredients <span className="ep-ingredient-count">{product.ingredients.length}</span></p>
                      <IngredientDisplayList items={product.ingredients.map((ingredient) =>
                        `${ingredient.displayName || "Canonical ingredient"}${ingredient.percentage !== null && ingredient.percentage !== undefined ? ` · ${ingredient.percentage}%` : ""}${ingredient.notes ? ` · ${ingredient.notes}` : ""}`
                      )} />
                    </div>
                  ) : !factsIngredients ? <p className="text-sm text-stone-600">No ingredient list available.</p> : null}
                </div>
              </DetailCard>

              <DetailCard
                title="Product origin"
                icon={Globe2}
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="border-l-[3px] border-[#173F35] bg-[#EDF1EA] px-5 py-4">
                    <div className="flex items-start gap-3">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-700 text-white shadow-sm">
                        <Globe2 size={18} aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[13px] font-black uppercase tracking-[0.12em] text-emerald-700">
                          Country of origin
                        </p>
                        <p className="mt-1.5 break-words text-sm font-black leading-5 text-stone-900">
                          {product.countryOfOrigin || "Not declared"}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="border-l-[3px] border-[#C86C42] bg-[#F8F1E8] px-5 py-4">
                    <div className="flex items-start gap-3">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-stone-900 text-white shadow-sm">
                        <Factory size={18} aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[13px] font-black uppercase tracking-[0.12em] text-stone-500">
                          Manufacturer / packer
                        </p>
                        <p className="mt-1.5 break-words text-sm font-black leading-5 text-stone-900">
                          {product.manufacturerName || "Not declared"}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </DetailCard>

              <DetailCard title="Published claims & certifications" icon={BadgeCheck}>
                {hostFacts?.claimsText && (
                  <div className="mb-3 border-l-[3px] border-[#C56C42] bg-[#F7F6F2] px-4 py-3">
                    <p className="font-semibold">Seller-declared label claims</p>
                    <p className="mt-1 whitespace-pre-wrap">{hostFacts.claimsText}</p>
                  </div>
                )}
                {hasClaimsOrCertifications ? (
                  <div className="flex flex-wrap gap-2">
                    {product.claims?.map((claim, index) => (
                      <span
                        key={`${claim.key}-${index}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-sm font-black text-emerald-800"
                      >
                        <ShieldCheck size={13} aria-hidden="true" />
                        {claim.label || claim.key}
                      </span>
                    ))}

                    {product.certifications?.map((certification, index) => (
                      <span
                        key={`${certification.key}-${index}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-50 px-3 py-1.5 text-sm font-black text-stone-700"
                      >
                        <BadgeCheck
                          size={13}
                          className="text-emerald-700"
                          aria-hidden="true"
                        />
                        {certification.label || certification.key}
                        {certification.certificateReference ? ` · ${certification.certificateReference}` : ""}
                      </span>
                    ))}
                  </div>
                ) : <p className="text-sm text-[#566660]">{hostFacts?.claimsText ? "No separate certifications listed." : "No claims or certifications listed."}</p>}
              </DetailCard>

              <DetailCard
                title="Allergens"
                icon={ShieldCheck}
              >
                <div className="ep-allergen-unified" id="product-allergen-intelligence-slot" data-allergen-facts={JSON.stringify(allergenFacts)} />
                <div className="ep-allergen-fallback"><ProductAllergenDisclosure facts={allergenFacts} /></div>
              </DetailCard>

              <DetailCard title="Dietary" icon={BadgeCheck}>
                {declaredDietaryLabel && <div className="mb-3 flex items-center gap-3 border-l-[3px] border-[#C56C42] bg-[#F7F6F2] px-4 py-3">
                  {["vegetarian", "vegan", "non_vegetarian", "nonveg"].includes(dietaryDeclaration) && <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center rounded-[3px] border-2" style={{ borderColor: ["vegetarian", "vegan"].includes(dietaryDeclaration) ? "#16803D" : "#8B3F27" }}>
                    {["vegetarian", "vegan"].includes(dietaryDeclaration) ? <span className="h-3 w-3 rounded-full bg-[#16803D]" /> : <span className="h-0 w-0 border-x-[6px] border-b-[10px] border-x-transparent border-b-[#8B3F27]" />}
                  </span>}
                  <div><p className="text-sm text-[#536B64]">Seller-declared food preference</p><p className="font-semibold text-[#173F35]">{declaredDietaryLabel}</p></div>
                </div>}
                {product.isHostListing ? (!declaredDietaryLabel && <p>Not declared</p>) : <div id="product-dietary-intelligence-slot" />}
              </DetailCard>
              <DetailCard title="Calculation source & rule lineage" icon={Factory}>
                {(product.isHostListing || hostFacts) && <dl className="mb-3 divide-y divide-[#D2DED9] text-[15px]">
                  <div className="flex flex-wrap justify-between gap-2 py-3"><dt className="font-semibold text-[#173F35]">Listing source</dt><dd>Seller-supplied product details</dd></div>
                  <div className="flex flex-wrap justify-between gap-2 py-3"><dt className="font-semibold text-[#173F35]">Nutrition reference</dt><dd>{(declaredNutrition?.basis || factsNutrition.basis) ? productDetailLabel(declaredNutrition?.basis || factsNutrition.basis) : "Not specified"}</dd></div>
                  <div className="flex flex-wrap justify-between gap-2 py-3"><dt className="font-semibold text-[#173F35]">Allergen source</dt><dd>Product listing</dd></div>
                </dl>}
                {!product.isHostListing && <div id="product-lineage-intelligence-slot" />}
              </DetailCard>
              <DetailCard title="Product Food Intelligence" icon={ShieldCheck}>
                {(product.isHostListing || hostFacts) && <dl className="mb-3 divide-y divide-[#D2DED9]">
                  <div className="flex flex-wrap justify-between gap-2 py-3"><dt className="font-semibold text-[#173F35]">Nutrition</dt><dd>{(declaredNutrition?.nutrients || factsNutrition.nutrients || []).length} seller-declared values</dd></div>
                  <div className="flex flex-wrap justify-between gap-2 py-3"><dt className="font-semibold text-[#173F35]">Allergens</dt><dd>{(hostFacts ? declaredAllergens : factsAllergens).length} seller-declared entries</dd></div>
                  <div className="flex flex-wrap justify-between gap-2 py-3"><dt className="font-semibold text-[#173F35]">Information provided by</dt><dd>Seller</dd></div>
                </dl>}
                {!product.isHostListing && <div id="product-food-intelligence-slot" />}
              </DetailCard>
              </div>
            </div>
          </div>
          <div className="ep-facts-panel">
            <header className="ep-facts-heading ep-facts-heading--nutrition">
              <p>03</p>
              <h2>Nutrition facts</h2>
            </header>
            <div className="ep-facts-content ep-facts-content--nutrition">
            {[
              { key: "primary", data: factsNutrition, label: usesDeclaredNutrition ? "Seller-declared · unverified" : "Published nutrition" },
              ...(extraDeclaredNutrition ? [{ key: "declared", data: declaredNutrition, label: "Seller-declared · unverified" }] : []),
            ].map(({ key, data, label }) => (
              <div key={key} className="ep-nutrition-table">
                <div className="ep-nutrition-caption">{label}</div>
                <dl className="ep-nutrition-basis grid grid-cols-2 gap-3 border-b border-[#D7DDCF]">
                  <div><dt className="text-sm text-[#536B64]">Basis</dt><dd className="mt-1 break-words font-semibold">{data.basis ? productDetailLabel(data.basis) : "Not declared"}</dd></div>
                  <div><dt className="text-sm text-[#536B64]">Serving size</dt><dd className="mt-1 break-words font-semibold">{renderServingSize(data.servingSize) || (key === "primary" ? product.servingSize : "") || "Not declared"}</dd></div>
                </dl>
                {data.nutrients?.length ? <dl className="ep-nutrition-rows divide-y divide-[#D7DDCF]">
                  {data.nutrients.map((nutrient, index) => <div key={`${nutrient.nutrientKey}-${index}`} className="flex items-center justify-between gap-3 py-3 text-sm sm:text-[15px]"><dt className="min-w-0 break-words font-medium text-[#202421]">{productDetailLabel(nutrient.nutrientKey)}</dt><dd className="shrink-0 font-semibold tabular-nums text-[#173F35]">{nutrient.amount == null ? "Not declared" : `${nutrient.amount} ${nutrient.unit || ""}`.trim()}</dd></div>)}
                </dl> : <p className="px-4 py-4 text-sm text-[#536B64]">Nutrition values have not been declared.</p>}
              </div>
            ))}
            <div id="product-nutrition-intelligence-slot" data-seller-nutrition={String(usesDeclaredNutrition && hasDeclaredNutrition)} />
            </div>
          </div>
        </section>
        <SponsoredCampaignSlot
          placement="product_detail"
          slotKey="product_recommendations"
          embedded
        />

        <div className="space-y-6">
          {(recommendationsLoading || frequentlyBought.length > 0) && (
          <div className="bg-[#F6F6F2] px-5 py-8 sm:px-9 sm:py-10 max-sm:px-2 max-sm:py-4">
          <ProductRecommendationShelf
            eyebrow="More for your basket"
            title="Frequently bought"
            items={frequentlyBought}
            loading={recommendationsLoading}
            viewAllTo="/grocery"
          />
          </div>
          )}
          {(recommendationsLoading || similarProducts.length > 0) && (
          <div className="bg-[#F0F3EE] px-5 py-8 sm:px-9 sm:py-10 max-sm:px-2 max-sm:py-4">
          <ProductRecommendationShelf
            eyebrow="Same shelf"
            title="Similar products"
            variant="similar"
            items={similarProducts}
            loading={recommendationsLoading}
            viewAllTo={
              similarCategorySlug
                ? `/grocery/category/${encodeURIComponent(similarCategorySlug)}`
                : "/grocery"
            }
          />
          </div>
          )}
        </div>
      </div>
    </main>
  );
}
