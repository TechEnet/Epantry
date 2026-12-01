import SavedFoodPreferenceGate from "../../account/components/SavedFoodPreferenceGate";
import {
  ChefHat,
  ChevronRight,
  ChevronDown,
  ArrowDown,
  ArrowUpRight,
  ArrowLeft,
  ArrowRight,
  SlidersHorizontal,
  Search,
  X,
} from "lucide-react";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Link } from "react-router-dom";
import { publicImageProps } from "../../../lib/publicMediaDelivery";
import BookmarkButton from "../../bookmarks/components/BookmarkButton";

import { listPublicRecipes } from "../services/recipe.service";
import { getLocalMeal, getSmartRecipes, getCuisineOptions, editorialEvidence } from "../utils/smartDiscovery";

import { getRecipeFoodIntelligence } from "../../foodIntelligence/services/foodIntelligence.service";

import { recordCustomerSearchDemand } from "../../search/services/search.service";
import { recordWebsiteAction } from "../../websiteAnalytics/websiteAnalytics.client";

import SponsoredCampaignSlot from "../../retailMedia/components/SponsoredCampaignSlot";
import { listPublicHostListings } from "../../host/services/hostUnifiedListing.service";
import { hostDetailPath } from "../../host/services/approvedHostDetail.adapter";

function recipeKey(item, index = 0) {
  return (
    item?.recipe?.id || item?.dish?.id || item?.dish?.slug || `recipe-${index}`
  );
}

function recipeName(item) {
  return item?.dish?.name || item?.recipe?.title || "Recipe";
}

function recipePath(item) {
  return item?.path || `/recipes/${item?.dish?.slug || ""}`;
}

function recipeCuisine(item) {
  return item?.dish?.cuisine || item?.recipe?.cuisine || "";
}

function recipeCourse(item) {
  return (
    item?.dish?.course ||
    item?.recipe?.course ||
    item?.dish?.mealType ||
    item?.recipe?.mealType ||
    "Recipe"
  );
}

function recipeDietaryKindFromIntelligence(foodIntelligence) {
  const dietary = Array.isArray(foodIntelligence?.dietary)
    ? foodIntelligence.dietary
    : [];

  const eligibleKeys = dietary
    .filter((item) => {
      const status = String(item?.status || "")
        .trim()
        .toLowerCase();

      return item?.eligible === true || status === "eligible";
    })
    .map((item) =>
      String(item?.key || "")
        .trim()
        .toLowerCase()
        .replace(/[-\s]+/g, "_")
    )
    .filter(Boolean);

  if (
    eligibleKeys.includes("non_vegetarian") ||
    eligibleKeys.includes("eggitarian")
  ) {
    return "nonveg";
  }

  if (eligibleKeys.includes("vegetarian") || eligibleKeys.includes("vegan")) {
    return "veg";
  }

  return "unknown";
}

function recipeDietaryKind(item, foodIntelligence = null) {
  const values = [
    item?.dish?.dietaryType,
    item?.recipe?.dietaryType,
    item?.dish?.dietaryClassification,
    item?.recipe?.dietaryClassification,
    ...(Array.isArray(item?.dish?.tags) ? item.dish.tags : []),
    ...(Array.isArray(item?.recipe?.tags) ? item.recipe.tags : []),
  ]
    .filter(Boolean)
    .map((value) => String(value).trim().toLowerCase().replace(/[_-]+/g, " "));

  if (
    values.some(
      (value) =>
        value === "non veg" ||
        value === "non vegetarian" ||
        value === "eggitarian" ||
        value.includes("non vegetarian") ||
        value.includes("non veg")
    )
  ) {
    return "nonveg";
  }

  if (
    values.some(
      (value) =>
        value === "veg" ||
        value === "vegetarian" ||
        value === "vegan" ||
        value.includes("vegetarian")
    )
  ) {
    return "veg";
  }

  return recipeDietaryKindFromIntelligence(foodIntelligence);
}

// The main browsing categories remain visible even if a category has no
// published recipes yet. Extra course labels from real backend records are
// appended without duplicating these common groups.
const PRIMARY_RECIPE_TABS = [
  { id: "all", label: "All Recipes" },
  { id: "restaurant", label: "Restaurant Picks" },
  { id: "course:breakfast", label: "Breakfast" },
  { id: "course:brunch", label: "Brunch" },
  { id: "course:lunch", label: "Lunch" },
  { id: "course:dinner", label: "Dinner" },
  { id: "course:snacks", label: "Snacks" },
  { id: "course:starters", label: "Starters" },
  { id: "course:mains", label: "Main Course" },
  { id: "course:sides", label: "Side Dishes" },
  { id: "course:soups", label: "Soups" },
  { id: "course:salads", label: "Salads" },
  { id: "course:street-food", label: "Street Food" },
  { id: "course:bakery", label: "Bakery" },
  { id: "drinks", label: "Drinks" },
  { id: "desserts", label: "Desserts & Sweets" },
];

// Match only genuine category metadata; don't guess a course just because
// a dish title happens to include a word such as "lunch" or "tea".
const COLLECTION_TERMS = {
  "course:breakfast": ["breakfast", "morning meal"],
  "course:brunch": ["brunch"],
  "course:lunch": ["lunch", "midday meal"],
  "course:dinner": ["dinner", "supper", "evening meal"],
  "course:snacks": ["snack", "snacks", "quick bites", "tiffin"],
  "course:starters": [
    "starter",
    "starters",
    "appetizer",
    "appetizers",
    "appetiser",
    "appetisers",
  ],
  "course:mains": [
    "main course",
    "main dish",
    "main dishes",
    "mains",
    "entree",
    "entrees",
  ],
  "course:sides": [
    "side",
    "sides",
    "side dish",
    "side dishes",
    "accompaniment",
  ],
  "course:soups": ["soup", "soups", "broth"],
  "course:salads": ["salad", "salads"],
  "course:street-food": ["street food", "streetfood", "chaat"],
  "course:bakery": [
    "bakery",
    "baking",
    "bread",
    "breads",
    "pastry",
    "pastries",
  ],
  drinks: [
    "drink",
    "drinks",
    "beverage",
    "beverages",
    "mocktail",
    "mocktails",
    "cocktail",
    "cocktails",
    "smoothie",
    "smoothies",
    "juice",
    "juices",
    "shake",
    "shakes",
    "tea",
    "coffee",
  ],
  desserts: [
    "dessert",
    "desserts",
    "sweet",
    "sweets",
    "mithai",
    "cake",
    "cakes",
    "pudding",
    "puddings",
  ],
};

function normalizeCollectionText(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[_\-/]+/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function recipeCategoryMetadata(item) {
  const dish = item?.dish || {};
  const recipe = item?.recipe || {};
  return [
    dish.course,
    recipe.course,
    dish.mealType,
    recipe.mealType,
    dish.category,
    recipe.category,
    dish.categoryName,
    recipe.categoryName,
    ...(Array.isArray(dish.categories) ? dish.categories : []),
    ...(Array.isArray(recipe.categories) ? recipe.categories : []),
    ...(Array.isArray(dish.tags) ? dish.tags : []),
    ...(Array.isArray(recipe.tags) ? recipe.tags : []),
  ]
    .filter((value) => typeof value === "string" || typeof value === "number")
    .map(normalizeCollectionText)
    .filter(Boolean);
}

function matchesRecipeCollection(item, collection) {
  if (
    collection === "all" ||
    collection === "veg" ||
    collection === "nonveg" ||
    collection === "restaurant"
  )
    return true;
  const metadata = recipeCategoryMetadata(item);
  const terms =
    COLLECTION_TERMS[collection] ||
    (collection.startsWith("course:")
      ? [collection.slice("course:".length)]
      : []);
  return terms.some((term) => {
    const wanted = normalizeCollectionText(term);
    if (!wanted) return false;
    // Word-boundary comparison lets "breakfast and brunch" match Breakfast,
    // but avoids accidentally matching "tea" inside a word like "steak".
    return metadata.some((value) => ` ${value} `.includes(` ${wanted} `));
  });
}

function recipeImage(item) {
  return item?.dish?.heroImageUrl || item?.recipe?.heroImageUrl || "";
}

// Display the country of origin, not the Host's account name. Only map an
// explicitly stated national cuisine when the listing has no country field.
function recipeCountry(item, host = false) {
  const declared = host
    ? item?.countryOfOrigin || item?.country
    : item?.dish?.countryOfOrigin || item?.dish?.originCountry ||
      item?.dish?.origin?.country || item?.dish?.country ||
      item?.recipe?.countryOfOrigin || item?.recipe?.originCountry ||
      item?.recipe?.origin?.country || item?.recipe?.country;
  const country = String(declared || "").trim();
  const codes = { IN: "India", JP: "Japan", MX: "Mexico", IT: "Italy", TH: "Thailand", TR: "Türkiye", KR: "South Korea", CN: "China", FR: "France", ES: "Spain", US: "United States", GB: "United Kingdom" };
  if (country) return codes[country.toUpperCase()] || country;

  const cuisine = String(host ? item?.cuisine : recipeCuisine(item)).trim().toLowerCase();
  const countryByCuisine = [
    [/^(indian|india)(?:$|[\s-])/, "India"],
    [/^(japanese|japan)(?:$|[\s-])/, "Japan"],
    [/^(mexican|mexico)(?:$|[\s-])/, "Mexico"],
    [/^(italian|italy)(?:$|[\s-])/, "Italy"],
    [/^(thai|thailand)(?:$|[\s-])/, "Thailand"],
    [/^(turkish|türkiye|turkey)(?:$|[\s-])/, "Türkiye"],
    [/^(korean|korea)(?:$|[\s-])/, "South Korea"],
    [/^(chinese|china)(?:$|[\s-])/, "China"],
    [/^(french|france)(?:$|[\s-])/, "France"],
    [/^(spanish|spain)(?:$|[\s-])/, "Spain"],
  ];
  return countryByCuisine.find(([pattern]) => pattern.test(cuisine))?.[1] || "Country not listed";
}

// FSSAI-style symbols: green circle in a square for Veg, brown triangle for
// Non-Veg. No icon for unknown/undeclared diet; never infer it from a title.
function RecipeDietaryMark({ kind }) {
  if (kind === "veg") {
    return (
      <span title="Vegetarian" aria-label="Vegetarian" role="img" className="inline-flex size-[18px] shrink-0 items-center justify-center rounded-[2px] border-[1.5px] border-[#188348] bg-[#FFFCF8]">
        <span className="size-[9px] rounded-full bg-[#188348]" aria-hidden="true" />
      </span>
    );
  }
  if (kind === "nonveg") {
    return (
      <span title="Non-vegetarian" aria-label="Non-vegetarian" role="img" className="inline-flex size-[18px] shrink-0 items-center justify-center rounded-[2px] border-[1.5px] border-[#944529] bg-[#FFFCF8]">
        <span className="size-[11px] bg-[#944529]" style={{ clipPath: "polygon(50% 7%, 94% 91%, 6% 91%)" }} aria-hidden="true" />
      </span>
    );
  }
  return null;
}

// Shared editorial card for approved Host items and established EPANTRY recipes.
// BookmarkButton stays outside the Link, preserving its login prompt and
// keeping the bookmark independently clickable in the top-right corner.
function RecipeTile({ item, host = false, foodIntelligence = null }) {
  const title = host ? String(item.title || "Recipe") : recipeName(item);
  const url = host ? hostDetailPath(item) : recipePath(item);
  const imageUrl = host ? (item.images?.[0] || "") : recipeImage(item);
  const dietaryKind = host
    ? hostDietaryKind(item)
    : recipeDietaryKind(item, foodIntelligence);
  const course = host
    ? String(item.category || "Recipe").replaceAll("_", " ")
    : recipeCourse(item);

  return (
    <article className="relative isolate flex h-full min-w-0 flex-col overflow-hidden rounded-[10px] border border-[#D4D9CA] bg-[#F7F6F2] transition-[border-color,box-shadow] duration-200 hover:border-[#C86C42] hover:shadow-[0_5px_18px_rgba(23,63,53,0.09)] focus-within:border-[#173F35]">
      <Link to={url} className="focus-ring group flex h-full min-w-0 flex-col" aria-label={`Open ${title}`}>
        <div className="relative aspect-[4/3] shrink-0 overflow-hidden bg-[#E6E9DF] sm:aspect-[16/10]">
          {imageUrl ? (
            <img
              src={imageUrl}
              {...publicImageProps(imageUrl, { widths: [240, 360, 560, 760], sizes: "(max-width: 640px) 47vw, (max-width: 1024px) 32vw, 24vw" })}
              alt={title}
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.035] motion-reduce:transform-none"
            />
          ) : (
            <div className="grid h-full w-full place-items-center bg-[#E2E8DE] text-[#173F35]"><ChefHat size={34} aria-label="No image" /></div>
          )}
          {dietaryKind === "veg" || dietaryKind === "nonveg" ? (
            <div className="absolute left-2 top-2 grid size-8 place-items-center rounded-[5px] bg-[#FFFCF8] shadow-[0_2px_8px_rgba(23,63,53,0.12)]">
              <RecipeDietaryMark kind={dietaryKind} />
            </div>
          ) : null}
          <div className="absolute bottom-0 left-0 max-w-[calc(100%-16px)] rounded-tr-[7px] border-l-[3px] border-[#C86C42] bg-[#F7F6F2] px-2.5 py-1.5 text-[13px] font-semibold capitalize leading-tight text-[#173F35] [overflow-wrap:anywhere] sm:px-3">
            {course}
          </div>
        </div>
        <div className="min-w-0 border-t border-[#D4D9CA] px-3 pb-3 pt-2.5 sm:px-3.5 sm:pb-3.5 sm:pt-3">
          <h3 className="min-w-0 whitespace-normal text-[16px] font-semibold leading-[1.35] tracking-[-0.015em] text-[#173F35] [overflow-wrap:anywhere] sm:text-[18px]">
            {title}
          </h3>
        </div>
      </Link>
      <BookmarkButton
        kind="recipe"
        slug={url.split("/").pop()}
        title={title}
        className="!absolute !left-auto !right-2 !top-2 !z-20 !size-9 !border-[#E1E6DC] !bg-[#FFFCF8] !shadow-[0_2px_8px_rgba(23,63,53,0.12)]"
      />
    </article>
  );
}

// Unverified/missing Host diet is never guessed as Veg or Non-Veg.
function hostDietaryKind(item) {
  const raw = String(item?.dietary || "").trim().toLowerCase().replace(/[-\s]+/g, "_");
  if (["non_vegetarian", "nonveg", "non_veg", "eggitarian"].includes(raw)) return "nonveg";
  if (["vegetarian", "vegan", "veg"].includes(raw)) return "veg";
  return "unknown";
}

function matchesHostCollection(item, collection) {
  if (collection === "all") return true;
  if (collection === "restaurant") return ["prepared_food", "kitchen_recipe"].includes(item.type);
  const words = [item.category, item.type].map(normalizeCollectionText).filter(Boolean);
  const aliases = COLLECTION_TERMS[collection] ||
    (collection.startsWith("course:") ? [collection.slice(7)] : []);
  return aliases.some(term => {
    const target = normalizeCollectionText(term);
    return target && words.some(value => ` ${value} `.includes(` ${target} `));
  });
}

function hostGroupId(item) {
  return String(item?.host?.id || "").trim();
}

// Horizontal Host rows intentionally scroll instead of wrapping onto multiple lines.
function HostRecipeRow({ host, items, onViewAll }) {
  const rowRef = useRef(null);
  const scroll = direction => rowRef.current?.scrollBy({ left: direction * 480, behavior: "smooth" });
  return (
    <section className="border-t border-[#D5DDD3] py-7" aria-label={`${host.name} recipes`}>
      <div className="mb-4 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold uppercase tracking-[0.08em] text-[#B75F3E]">From this Host</p>
          <h3 className="mt-1 truncate text-[22px] font-bold text-[#173F35] sm:text-[26px]">{host.name}</h3>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={() => scroll(-1)} aria-label={`Scroll ${host.name} left`} className="focus-ring grid size-10 place-items-center rounded-full border border-[#CAD6CB] text-[#173F35] hover:bg-[#E4EBE2]"><ArrowLeft size={18} /></button>
          <button type="button" onClick={() => scroll(1)} aria-label={`Scroll ${host.name} right`} className="focus-ring grid size-10 place-items-center rounded-full border border-[#CAD6CB] text-[#173F35] hover:bg-[#E4EBE2]"><ArrowRight size={18} /></button>
        </div>
      </div>
      <div ref={rowRef} className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-3 [scrollbar-width:thin] sm:gap-4">
        {items.slice(0, 8).map(item => (
          <div key={`host-row-${item.id}`} className="w-[calc((100%-12px)/2)] shrink-0 snap-start sm:w-[240px] lg:w-[228px]">
            <RecipeTile item={item} host />
          </div>
        ))}
        <button
          type="button"
          onClick={() => onViewAll(host.id)}
          className="focus-ring flex min-h-[250px] w-[calc((100%-12px)/2)] shrink-0 snap-start flex-col items-start justify-end rounded-[12px] border border-[#C86C42] bg-[#E8EEE5] p-4 text-left text-[#173F35] hover:bg-[#DFE8DD] sm:w-[240px] lg:w-[228px]"
        >
          <span className="mb-auto grid size-11 place-items-center rounded-full bg-[#173F35] text-[#F7F6F2]"><ArrowUpRight size={22} /></span>
          <span className="text-[19px] font-bold leading-tight">View all from {host.name}</span>
          <span className="mt-2 text-[13px] font-medium">{items.length} approved listings</span>
        </button>
      </div>
    </section>
  );
}

const STANDARD_PAGE_SIZE = 48;
const RESTAURANT_PAGE_SIZE = 24;
const DESKTOP_REVEAL_SIZE = 12;
const MOBILE_REVEAL_SIZE = 6;

const MORE_TYPE_GROUPS = [
  {
    label: "Meal times",
    ids: ["course:breakfast", "course:brunch", "course:lunch", "course:dinner"],
  },
  {
    label: "Meal courses",
    ids: [
      "course:snacks",
      "course:starters",
      "course:mains",
      "course:sides",
      "course:soups",
      "course:salads",
      "course:street-food",
    ],
  },
  {
    label: "Bakery, drinks & sweets",
    ids: ["course:bakery", "drinks", "desserts"],
  },
];

function groupMoreTypes(tabs) {
  const mappedIds = new Set(MORE_TYPE_GROUPS.flatMap((group) => group.ids));
  const groups = MORE_TYPE_GROUPS.map(({ label, ids }) => ({
    label,
    tabs: tabs.filter((tab) => ids.includes(tab.id)),
  })).filter((group) => group.tabs.length > 0);
  const extra = tabs.filter((tab) => !mappedIds.has(tab.id));
  if (extra.length) groups.push({ label: "More categories", tabs: extra });
  return groups;
}

// Native grouped select keeps every existing category available in a compact toolbar.
function RecipeCategorySelect({ groups, currentId, onSelect }) {
  return (
    <div className="erc-select-wrap">
      <select className="erc-select focus-ring" aria-label="Recipe category"
        value={currentId} onChange={(event) => onSelect(event.target.value)}>
        {groups.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.tabs.map(({ id, label }) => (
              <option key={id} value={id}>{label}</option>
            ))}
          </optgroup>
        ))}
      </select>
      <ChevronDown size={15} aria-hidden="true" />
    </div>
  );
}

const SEARCH_SUGGESTIONS = {
  all: [
    "Paneer tikka for tonight...",
    "Easy recipes for a busy day...",
    "What can I cook with rice?",
  ],
  veg: [
    "Paneer and tomato dinner...",
    "Simple vegetable lunch...",
    "Quick plant-based meals...",
  ],
  nonveg: [
    "Chicken curry ideas...",
    "Easy fish dinner...",
    "Weekend egg recipes...",
  ],
  restaurant: [
    "Signature restaurant dishes...",
    "Chef-made favourites...",
    "Explore restaurant recipes...",
  ],
  "course:breakfast": [
    "Start with a warm breakfast...",
    "Oats, eggs or morning favourites...",
    "Something quick before work...",
  ],
  "course:brunch": [
    "Lazy weekend brunch...",
    "Make a savoury brunch...",
    "Brunch ideas for friends...",
  ],
  "course:lunch": [
    "What is for lunch today?",
    "Simple midday meals...",
    "Lunchbox favourites...",
  ],
  "course:dinner": [
    "Dinner for tonight...",
    "Comforting evening meals...",
    "Make a special dinner...",
  ],
  "course:snacks": [
    "Something to snack on...",
    "Easy afternoon bites...",
    "Quick savoury snacks...",
  ],
  "course:starters": [
    "Start the meal beautifully...",
    "Small plates to share...",
    "Party starters...",
  ],
  "course:mains": [
    "A satisfying main course...",
    "One memorable dish...",
    "Family-style meals...",
  ],
  "course:sides": [
    "Sides for your favourite dish...",
    "Complete your plate...",
    "Simple vegetable sides...",
  ],
  "course:soups": [
    "A comforting bowl of soup...",
    "Warming broths...",
    "Fresh seasonal soups...",
  ],
  "course:salads": [
    "Fresh and colourful salads...",
    "A lighter lunch...",
    "Simple salad ideas...",
  ],
  "course:street-food": [
    "Favourite street food...",
    "Make a chaat at home...",
    "Something spicy and fun...",
  ],
  "course:bakery": [
    "Freshly baked favourites...",
    "Bread from your kitchen...",
    "Pastry ideas...",
  ],
  drinks: [
    "A refreshing mango shake...",
    "Cooling summer mocktails...",
    "Coffee and smoothie recipes...",
  ],
  desserts: [
    "Something sweet after dinner...",
    "Easy homemade desserts...",
    "Cakes and festive sweets...",
  ],
};

function searchableRecipeText(item) {
  return [
    recipeName(item),
    recipeCuisine(item),
    recipeCourse(item),
    item?.dish?.description,
    item?.recipe?.description,
    ...(Array.isArray(item?.dish?.tags) ? item.dish.tags : []),
    ...(Array.isArray(item?.recipe?.tags) ? item.recipe.tags : []),
    item?.restaurant?.restaurantName,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function hasNextPage(payload, rows, page, limit) {
  const pages = Number(payload?.pagination?.pages);
  if (Number.isFinite(pages)) return page < pages;
  return rows.length >= limit;
}

function mergedById(existing, incoming) {
  const seen = new Set(existing.map((item, index) => recipeKey(item, index)));
  return [
    ...existing,
    ...incoming.filter((item, index) => {
      const key = recipeKey(item, index);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  ];
}


export default function RecipesPage() {
  return (
    <SavedFoodPreferenceGate defaultDiet="all">
      {(initialDiet, accountScope) => (
        <RecipesPageContent key={`${accountScope}:${initialDiet}`} initialDiet={initialDiet} />
      )}
    </SavedFoodPreferenceGate>
  );
}

function RecipesPageContent({ initialDiet }) {
  const [searchInput, setSearchInput] = useState("");
  const [collectionQuery, setCollectionQuery] = useState("");
  const [serverSearch, setServerSearch] = useState("");
  const [hint, setHint] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [selectedCollection, setSelectedCollection] = useState("all");
  const [selectedDiet, setSelectedDiet] = useState(initialDiet);
  // Editorial discovery is a preview of actual approved listings; the original
  // collection/search/diet filters and pagination remain authoritative.
  const [smartMode, setSmartMode] = useState("now");
  const [smartMeal, setSmartMeal] = useState(() => getLocalMeal());
  const [smartRegion, setSmartRegion] = useState("");
  const [recipes, setRecipes] = useState([]);
  const [restaurantRecipes, setRestaurantRecipes] = useState([]);
  const [restaurantCuisineFilter, setRestaurantCuisineFilter] = useState("");
  const [restaurantRegionFilter, setRestaurantRegionFilter] = useState("");
  const [approvedHostListings, setApprovedHostListings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [restaurantError, setRestaurantError] = useState("");
  const [standardPage, setStandardPage] = useState(1);
  const [restaurantPage, setRestaurantPage] = useState(1);
  const [standardHasMore, setStandardHasMore] = useState(false);
  const [restaurantHasMore, setRestaurantHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [modalDietaryByRecipeId, setModalDietaryByRecipeId] = useState({});
  const [dietaryLoading, setDietaryLoading] = useState(false);
  const [revealSize, setRevealSize] = useState(() =>
    typeof window !== "undefined" &&
    window.matchMedia("(max-width: 767px)").matches
      ? MOBILE_REVEAL_SIZE
      : DESKTOP_REVEAL_SIZE
  );
  const [gallery, setGallery] = useState(null); // Host-only gallery; the main collection expands in-page.
  const browseRef = useRef(null);
  const requestGenerationRef = useRef(0);
  const loadMoreInFlightRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const query = window.matchMedia("(max-width: 767px)");
    const apply = () => {
      const step = query.matches ? MOBILE_REVEAL_SIZE : DESKTOP_REVEAL_SIZE;
      setRevealSize(step);
    };
    query.addEventListener?.("change", apply);
    return () => query.removeEventListener?.("change", apply);
  }, []);

  // Changing a filter/search starts the matching collection at its first
  // desktop (12) or mobile (6) batch again.
  useEffect(() => {
    const mobile = typeof window !== "undefined" &&
      window.matchMedia("(max-width: 767px)").matches;
    setRevealSize(mobile ? MOBILE_REVEAL_SIZE : DESKTOP_REVEAL_SIZE);
  }, [selectedCollection, selectedDiet, collectionQuery]);

  // Approved unified Host listings are a separate governed read model; they
  // never pretend to be canonical recipe records or sellable marketplace offers.
  useEffect(() => {
    let active = true;
    listPublicHostListings()
      .then((data) => {
        if (active) setApprovedHostListings(data?.listings || []);
      })
      .catch(() => {
        if (active) setApprovedHostListings([]);
      });
    return () => {
      active = false;
    };
  }, []);
  // Use the approved Host declaration for preference filtering. Unknown stays
  // excluded from Veg/Non-Veg instead of being silently inferred.
  const matchingHostListings = useMemo(() => {
    const query = collectionQuery.trim().toLowerCase();
    return approvedHostListings.filter(item =>
      item.type !== "grocery" &&
      matchesHostCollection(item, selectedCollection) &&
      (selectedDiet === "all" || hostDietaryKind(item) === selectedDiet) &&
      (!query || `${item.title || ""} ${item.description || ""} ${item.host?.name || ""}`.toLowerCase().includes(query))
    );
  }, [approvedHostListings, selectedCollection, selectedDiet, collectionQuery]);

  // Rows are enabled when at least two DISTINCT approved Hosts exist, not
  // merely when a single Host has uploaded two listings.
  const showHostRows = useMemo(() => new Set(
    approvedHostListings.filter(item => item.type !== "grocery").map(hostGroupId).filter(Boolean)
  ).size >= 2, [approvedHostListings]);
  const matchingHostGroups = useMemo(() => {
    const groups = new Map();
    matchingHostListings.forEach(item => {
      const id = hostGroupId(item);
      if (!id) return;
      if (!groups.has(id)) groups.set(id, { id, name: item.host?.name || "EPANTRY Host", items: [] });
      groups.get(id).items.push(item);
    });
    return [...groups.values()];
  }, [matchingHostListings]);

  // Search the selected category, not an unrelated set of recipes.
  // A small debounce avoids an API request for every character typed.
  useEffect(() => {
    const timer = window.setTimeout(
      () => setServerSearch(collectionQuery.trim()),
      380
    );
    return () => window.clearTimeout(timer);
  }, [collectionQuery]);

  useEffect(() => {
    const generation = ++requestGenerationRef.current;
    let cancelled = false;
    setLoading(true);
    setLoadingMore(false);
    loadMoreInFlightRef.current = false;
    setError("");
    setRestaurantError("");

    const standardRequest = listPublicRecipes({
      page: 1,
      limit: STANDARD_PAGE_SIZE,
      search: serverSearch,
      sourceScope: "standard",
    });
    const restaurantRequest = listPublicRecipes({
      page: 1,
      limit: RESTAURANT_PAGE_SIZE,
      search: serverSearch,
      sourceScope: "restaurant",
    });

    Promise.allSettled([standardRequest, restaurantRequest]).then(
      ([standard, restaurant]) => {
        if (cancelled || requestGenerationRef.current !== generation) return;
        if (standard.status === "fulfilled") {
          const rows = Array.isArray(standard.value?.recipes)
            ? standard.value.recipes
            : [];
          setRecipes(rows);
          setStandardHasMore(
            hasNextPage(standard.value, rows, 1, STANDARD_PAGE_SIZE)
          );
        } else {
          setRecipes([]);
          setStandardHasMore(false);
          setError(standard.reason?.message || "Unable to load recipes.");
        }
        if (restaurant.status === "fulfilled") {
          const rows = Array.isArray(restaurant.value?.recipes)
            ? restaurant.value.recipes
            : [];
          setRestaurantRecipes(rows);
          setRestaurantHasMore(
            hasNextPage(restaurant.value, rows, 1, RESTAURANT_PAGE_SIZE)
          );
        } else {
          setRestaurantRecipes([]);
          setRestaurantHasMore(false);
          setRestaurantError(
            restaurant.reason?.message || "Unable to load restaurant recipes."
          );
        }
        setStandardPage(1);
        setRestaurantPage(1);
        setLoading(false);
      }
    );

    return () => {
      cancelled = true;
    };
  }, [serverSearch]);

  const categories = useMemo(() => {
    const counts = new Map();
    recipes.forEach((item) => {
      const course = recipeCourse(item);
      if (!course || course.toLowerCase() === "recipe") return;
      counts.set(course, (counts.get(course) || 0) + 1);
    });
    return [...counts]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [recipes]);

  const recipeTabs = useMemo(() => {
    const known = new Set([
      ...PRIMARY_RECIPE_TABS.map(({ label }) => normalizeCollectionText(label)),
      ...Object.values(COLLECTION_TERMS).flat().map(normalizeCollectionText),
      "dessert",
      "drink",
      "beverage",
      "sweet",
      "bakery",
      "vegetarian",
      "non vegetarian",
      "non veg",
      "veg",
    ]);
    const additional = categories
      .filter(({ name }) => !known.has(normalizeCollectionText(name)))
      .map(({ name }) => ({ id: `course:${name}`, label: name }));
    if (
      selectedCollection.startsWith("course:") &&
      ![...PRIMARY_RECIPE_TABS, ...additional].some(
        (tab) => tab.id === selectedCollection
      )
    ) {
      additional.push({
        id: selectedCollection,
        label: selectedCollection.slice(7),
      });
    }
    return [...PRIMARY_RECIPE_TABS, ...additional];
  }, [categories, selectedCollection]);

  const selectedLabel =
    recipeTabs.find((tab) => tab.id === selectedCollection)?.label || "Recipes";

  // Real dietary evidence only: a Lunch + Vegetarian selection must not
  // silently classify recipes with unknown dietary information as vegetarian.
  useEffect(() => {
    if (selectedDiet === "all") {
      setDietaryLoading(false);
      return undefined;
    }
    const eligible =
      selectedCollection === "restaurant"
        ? restaurantRecipes
        : selectedCollection === "all"
        ? [...recipes, ...restaurantRecipes]
        : recipes;
    const unresolved = eligible
      .map((item) => ({
        item,
        id: String(item?.recipe?.id || "").trim(),
      }))
      .filter(
        ({ item, id }) =>
          id &&
          recipeDietaryKind(item) === "unknown" &&
          !Object.hasOwn(modalDietaryByRecipeId, id)
      );
    if (!unresolved.length) {
      setDietaryLoading(false);
      return undefined;
    }
    let cancelled = false;
    setDietaryLoading(true);
    const check = async () => {
      const collected = {};
      for (let index = 0; index < unresolved.length; index += 3) {
        if (cancelled) break;
        const batch = unresolved.slice(index, index + 3);
        const results = await Promise.allSettled(
          batch.map(async ({ id }) => [id, await getRecipeFoodIntelligence(id)])
        );
        if (cancelled) break;
        results.forEach((result, offset) => {
          const id = batch[offset]?.id;
          if (id)
            collected[id] =
              result.status === "fulfilled" ? result.value[1] : null;
        });
      }
      if (!cancelled && Object.keys(collected).length)
        setModalDietaryByRecipeId((current) => ({ ...current, ...collected }));
    };
    check().finally(() => {
      if (!cancelled) setDietaryLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [
    selectedCollection,
    selectedDiet,
    recipes,
    restaurantRecipes,
    modalDietaryByRecipeId,
  ]);

  const matchedRecipes = useMemo(() => {
    const query = collectionQuery.trim().toLowerCase();
    const source = selectedCollection === "restaurant"
      ? restaurantRecipes.map(item => ({ item, restaurant: true }))
      : selectedCollection === "all"
      ? [
          ...recipes.map(item => ({ item, restaurant: false })),
          ...(standardHasMore ? [] : restaurantRecipes.map(item => ({ item, restaurant: true }))),
        ]
      : recipes.map(item => ({ item, restaurant: false }));
    const catalog = source.filter(({ item }) => {
      if (query && !searchableRecipeText(item).includes(query)) return false;
      if (selectedCollection !== "all" && selectedCollection !== "restaurant" &&
          !matchesRecipeCollection(item, selectedCollection)) return false;
      if (selectedDiet !== "all") {
        const intel = modalDietaryByRecipeId[String(item?.recipe?.id || "")] || null;
        if (recipeDietaryKind(item, intel) !== selectedDiet) return false;
      }
      return true;
    });
    const hosted = matchingHostListings.map(item => ({ item, host: true, restaurant: false }));
    // Interleave old catalogue and new Host submissions in ONE browse grid.
    const mixed = [];
    const max = Math.max(catalog.length, hosted.length);
    for (let i = 0; i < max; i += 1) {
      if (hosted[i]) mixed.push(hosted[i]);
      if (catalog[i]) mixed.push(catalog[i]);
    }
    return mixed;
  }, [recipes, restaurantRecipes, collectionQuery, selectedCollection,
      selectedDiet, modalDietaryByRecipeId, standardHasMore, matchingHostListings]);

  // Restaurant Icons uses the existing public Chef-source endpoint. The API
  // already requires a published version, approved Hospitality overlay and
  // public visibility. Never create a fictitious chef or endorsement here.
  const eligibleRestaurantRecipes = useMemo(() => restaurantRecipes.filter((item) =>
    item?.recipe?.source?.type === "chef" &&
    Boolean(item?.restaurant?.restaurantName) &&
    Boolean(item?.dish?.slug)
  ), [restaurantRecipes]);

  const restaurantCuisines = useMemo(() => [...new Set(
    eligibleRestaurantRecipes.map((item) => recipeCuisine(item).trim()).filter(Boolean)
  )].sort((a, b) => a.localeCompare(b)), [eligibleRestaurantRecipes]);

  // Region is a grouping of the declared cuisine (e.g. Indian -> India),
  // NOT a statement that the individual dish originated in that country.
  const restaurantCuisineRegions = useMemo(() => [...new Set(
    eligibleRestaurantRecipes.map((item) => recipeCountry(item))
      .filter((country) => country && country !== "Country not listed")
  )].sort((a, b) => a.localeCompare(b)), [eligibleRestaurantRecipes]);

  const restaurantSpotlight = useMemo(() => {
    const query = collectionQuery.trim().toLowerCase();
    const matching = eligibleRestaurantRecipes.filter((item) => {
      if (query && !searchableRecipeText(item).includes(query)) return false;
      if (restaurantCuisineFilter && recipeCuisine(item).toLowerCase() !== restaurantCuisineFilter.toLowerCase()) return false;
      if (restaurantRegionFilter && recipeCountry(item) !== restaurantRegionFilter) return false;
      if (selectedDiet !== "all") {
        const intelligence = modalDietaryByRecipeId[String(item?.recipe?.id || "")] || null;
        if (recipeDietaryKind(item, intelligence) !== selectedDiet) return false;
      }
      return true;
    });
    // Put distinct approved restaurant kitchens first, while keeping each
    // actual published recipe link and retaining all results for the main grid.
    const leading = [];
    const remaining = [];
    const restaurants = new Set();
    for (const item of matching) {
      const restaurantId = item.restaurant?.organizationId || item.restaurant?.restaurantName;
      if (!restaurants.has(restaurantId)) {
        restaurants.add(restaurantId);
        leading.push(item);
      } else {
        remaining.push(item);
      }
    }
    return [...leading, ...remaining].slice(0, 4);
  }, [eligibleRestaurantRecipes, collectionQuery, restaurantCuisineFilter,
    restaurantRegionFilter, selectedDiet, modalDietaryByRecipeId]);

  const smartRegions = useMemo(() => getCuisineOptions(matchedRecipes), [matchedRecipes]);
  const smartDiscovery = useMemo(() => getSmartRecipes(matchedRecipes, {
    mode: smartMode,
    meal: smartMeal,
    region: smartRegion,
    limit: 4,
  }), [matchedRecipes, smartMode, smartMeal, smartRegion]);
  // Never label ordinary recipes as seasonal or trending when there is no
  // published, date-valid editorial metadata. The original grid remains visible.
  const smartPreview = smartDiscovery.items;

  const visibleRecipes = matchedRecipes.slice(0, revealSize);

  // The legacy recipe catalogue does not include approved Food Intelligence in
  // its browse response. Resolve it for the legacy cards currently on screen,
  // including the default All Recipes view, so their real Veg/Non-Veg markers
  // do not disappear. Keep unknown/unapproved classifications unmarked.
  const visibleLegacyDietaryIds = [...new Set(
    visibleRecipes
      .filter(({ item, host }) => !host && recipeDietaryKind(item) === "unknown")
      .map(({ item }) => String(item?.recipe?.id || "").trim())
      .filter(Boolean)
  )].join("|");

  useEffect(() => {
    // The dietary-filter flow above already fetches the required evidence.
    if (selectedDiet !== "all" || !visibleLegacyDietaryIds) return undefined;

    const missingIds = visibleLegacyDietaryIds
      .split("|")
      .filter((id) => !Object.hasOwn(modalDietaryByRecipeId, id));
    if (!missingIds.length) return undefined;

    let cancelled = false;
    const loadVisibleDietary = async () => {
      const resultsById = {};
      // Small batches avoid a burst of requests as more cards are revealed.
      for (let index = 0; index < missingIds.length; index += 3) {
        if (cancelled) return;
        const ids = missingIds.slice(index, index + 3);
        const results = await Promise.allSettled(
          ids.map((id) => getRecipeFoodIntelligence(id))
        );
        if (cancelled) return;
        results.forEach((result, offset) => {
          resultsById[ids[offset]] =
            result.status === "fulfilled" ? result.value : null;
        });
      }
      if (!cancelled) {
        setModalDietaryByRecipeId((current) => ({ ...resultsById, ...current }));
      }
    };
    void loadVisibleDietary();
    return () => { cancelled = true; };
  }, [selectedDiet, visibleLegacyDietaryIds, modalDietaryByRecipeId]);

  const galleryItems = gallery && gallery !== "all"
    ? matchingHostGroups.find(group => group.id === gallery.id)?.items.map(item => ({ item, host: true })) || []
    : matchedRecipes;
  const galleryTitle = gallery && gallery !== "all" ? gallery.name : "All recipes";
  const isGalleryOpen = Boolean(gallery);
  useEffect(() => {
    if (!isGalleryOpen || typeof document === "undefined") return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onEscape = event => { if (event.key === "Escape") setGallery(null); };
    document.addEventListener("keydown", onEscape);
    return () => { document.body.style.overflow = previous; document.removeEventListener("keydown", onEscape); };
  }, [isGalleryOpen]);

  const moreFromServer =
    selectedCollection === "restaurant"
      ? restaurantHasMore
      : selectedCollection === "all"
      ? standardHasMore || restaurantHasMore
      : standardHasMore;
  const canViewMore = matchedRecipes.length > revealSize || moreFromServer;

  function chooseCollection(id) {
    if (id !== selectedCollection) recordWebsiteAction("filter_apply", { filterKey: "category" });
    setSelectedCollection(id);
  }

  function chooseDiet(id) {
    if (id !== selectedDiet) recordWebsiteAction("filter_apply", { filterKey: "dietary" });
    setSelectedDiet(id);
  }

  const mainCategoryIds = ["all", "restaurant"];
  const recipeCategoryGroups = [
    { label: "Collections", tabs: recipeTabs.filter((tab) => mainCategoryIds.includes(tab.id)) },
    ...groupMoreTypes(recipeTabs.filter((tab) => !mainCategoryIds.includes(tab.id))),
  ];
  const searchScope =
    selectedLabel +
    (selectedDiet === "veg"
      ? " · Vegetarian"
      : selectedDiet === "nonveg"
      ? " · Non-Vegetarian"
      : "");

  async function handleViewMore() {
    if (loadingMore || loading) return false;
    if (!moreFromServer) return false;
    // Load only the next real API page on demand, never create placeholder duplicates.
    const useRestaurant =
      selectedCollection === "restaurant" ||
      (selectedCollection === "all" && !standardHasMore);
    const nextPage = useRestaurant ? restaurantPage + 1 : standardPage + 1;
    const limit = useRestaurant ? RESTAURANT_PAGE_SIZE : STANDARD_PAGE_SIZE;
    const sourceScope = useRestaurant ? "restaurant" : "standard";
    if (loadMoreInFlightRef.current) return false;
    loadMoreInFlightRef.current = true;
    setLoadingMore(true);
    const generation = requestGenerationRef.current;
    try {
      const payload = await listPublicRecipes({
        page: nextPage,
        limit,
        search: serverSearch,
        sourceScope,
      });
      if (generation !== requestGenerationRef.current) return;
      const rows = Array.isArray(payload?.recipes) ? payload.recipes : [];
      if (useRestaurant) {
        setRestaurantRecipes((previous) => mergedById(previous, rows));
        setRestaurantPage(nextPage);
        setRestaurantHasMore(hasNextPage(payload, rows, nextPage, limit));
      } else {
        setRecipes((previous) => mergedById(previous, rows));
        setStandardPage(nextPage);
        setStandardHasMore(hasNextPage(payload, rows, nextPage, limit));
      }
      return true;
    } catch (loadError) {
      if (generation === requestGenerationRef.current) {
        if (useRestaurant)
          setRestaurantError(
            loadError?.message || "Unable to load more restaurant recipes."
          );
        else setError(loadError?.message || "Unable to load more recipes.");
      }
      return false;
    } finally {
      if (generation === requestGenerationRef.current) setLoadingMore(false);
      loadMoreInFlightRef.current = false;
    }
  }

  async function handleRevealMore() {
    if (loading || loadingMore || !canViewMore) return;
    // Existing items always reveal first; only request another real API page
    // when the currently loaded results are exhausted.
    if (matchedRecipes.length <= revealSize && moreFromServer) {
      const loaded = await handleViewMore();
      if (!loaded) return;
    }
    const mobile = typeof window !== "undefined" &&
      window.matchMedia("(max-width: 767px)").matches;
    setRevealSize((count) => count + (mobile ? MOBILE_REVEAL_SIZE : DESKTOP_REVEAL_SIZE));
  }

  function handleSearch(event) {
    event.preventDefault();
    const query = searchInput.trim();
    if (query.length >= 2) {
      void recordCustomerSearchDemand({ query, surface: "recipes" });
      recordWebsiteAction("search_submit");
    }
    setCollectionQuery(query);
    browseRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function handleCollectionSearch(event) {
    const query = event.target.value;
    setCollectionQuery(query);
  }

  // Type short category-specific suggestions, one at a time, only when idle.
  useEffect(() => {
    if (collectionQuery || searchFocused) {
      setHint("");
      return undefined;
    }
    const suggestions =
      selectedDiet !== "all"
        ? [
            `${
              selectedDiet === "veg" ? "Vegetarian" : "Non-vegetarian"
            } ${selectedLabel.toLowerCase()} ideas...`,
            `Find a ${
              selectedDiet === "veg" ? "vegetarian" : "non-vegetarian"
            } favourite...`,
            `Try something for ${selectedLabel.toLowerCase()}...`,
          ]
        : SEARCH_SUGGESTIONS[selectedCollection] || [
            `Explore ${selectedLabel.toLowerCase()} recipes...`,
            `Find your next ${selectedLabel.toLowerCase()} favourite...`,
            `Search ${selectedLabel.toLowerCase()} ideas...`,
          ];
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setHint(suggestions[0]);
      return undefined;
    }
    let current = 0;
    let characters = 0;
    let removing = false;
    let timeoutId;
    const tick = () => {
      const phrase = suggestions[current % suggestions.length];
      setHint(phrase.slice(0, characters));
      if (!removing && characters < phrase.length) {
        characters += 1;
        timeoutId = window.setTimeout(tick, 65);
        return;
      }
      if (!removing) {
        removing = true;
        timeoutId = window.setTimeout(tick, 1700);
        return;
      }
      if (characters > 0) {
        characters -= 1;
        timeoutId = window.setTimeout(tick, 30);
        return;
      }
      current += 1;
      removing = false;
      timeoutId = window.setTimeout(tick, 320);
    };
    tick();
    return () => window.clearTimeout(timeoutId);
  }, [
    selectedCollection,
    selectedLabel,
    selectedDiet,
    collectionQuery,
    searchFocused,
  ]);

  return (
    <main className="min-h-screen bg-[#D7DDCF] text-[#202421]">
      <section
        className="relative flex h-[100svh] min-h-0 items-center overflow-hidden bg-[#F7F6F2] bg-center bg-cover bg-no-repeat"
        style={{ backgroundImage: "url('/hero/recipe.png')" }}
      >
        <style>{`
          .ep-recipes-hero-panel .ep-recipes-hero-mobile-copy { display: none; }
          @media (max-width: 639px) {
            .ep-recipes-hero-panel { padding: 18px 16px; border-left-width: 4px; }
            .ep-recipes-hero-panel .ep-recipes-hero-desktop-copy { display: none; }
            .ep-recipes-hero-panel .ep-recipes-hero-mobile-copy { display: inline; }
            .ep-recipes-hero-panel .ep-recipes-hero-kicker { font-size: 13px !important; line-height: 18px !important; padding-left: 8px; letter-spacing: .07em; }
            .ep-recipes-hero-panel .ep-recipes-hero-title { margin: 10px 0 0; max-width: none; font-size: 30px !important; line-height: 1.12 !important; letter-spacing: -.04em; }
            .ep-recipes-hero-panel .ep-recipes-hero-description { display: none; }
            .ep-recipes-hero-panel .ep-recipes-hero-search { margin-top: 16px; flex-direction: row; align-items: center; gap: 6px; padding: 4px; border-radius: 12px; box-shadow: none; }
            .ep-recipes-hero-panel .ep-recipes-hero-search label { min-width: 0; }
            .ep-recipes-hero-panel .ep-recipes-hero-search label > svg { left: 10px; width: 17px; height: 17px; }
            .ep-recipes-hero-panel .ep-recipes-hero-search input { height: 48px; min-height: 48px; padding-left: 34px; padding-right: 6px; font-size: 14px !important; border-radius: 8px; }
            .ep-recipes-hero-panel .ep-recipes-hero-submit { display: inline-flex; flex: 0 0 48px; width: 48px; min-width: 48px; min-height: 48px; height: 48px; align-items: center; justify-content: center; padding: 0; border-radius: 8px; }
            .ep-recipes-hero-panel .ep-recipes-hero-action { margin-top: 10px; padding-inline: 12px; min-height: 44px; font-size: 14px !important; gap: 6px; max-width: 100%; }
          }
        `}</style>
        <div className="page-shell relative z-10 w-full">
          {/* Featured Grocery-style SOLID Porcelain reading panel. The image is
              untouched: no gradient, blur, tint or overlay on the photograph. */}
          <div className="ep-recipes-hero-panel w-full max-w-[620px] border-l-[5px] border-[#173F35] bg-[#F7F6F2] px-5 py-6 text-[#202421] shadow-[0_14px_36px_rgba(32,36,33,0.15)] sm:px-8 sm:py-8 lg:px-10 lg:py-10">
            <span className="ep-recipes-hero-kicker inline-flex items-center border-l-[3px] border-[#C86C42] pl-3 text-sm font-semibold uppercase tracking-[0.12em] text-[#173F35]">
              EPANTRY Recipes
            </span>
            <h1 className="ep-recipes-hero-title mt-5 max-w-[15ch] text-[36px] font-semibold leading-[1.08] tracking-[-0.05em] text-[#202421] sm:text-[48px] lg:text-[56px]">
              <span className="ep-recipes-hero-desktop-copy">Discover <span className="text-[#173F35]">something good</span> to cook.</span>
              <span className="ep-recipes-hero-mobile-copy">Discover <span className="text-[#173F35]">what to cook.</span></span>
            </h1>
            <p className="ep-recipes-hero-description mt-4 max-w-lg text-base leading-7 text-[#202421]">
              Explore real recipes, find a favourite and make it your own.
            </p>
            <form
              onSubmit={handleSearch}
              className="ep-recipes-hero-search mt-6 flex max-w-[620px] flex-col gap-2 rounded-[16px] border border-[#DCE0CF] bg-[#F7F6F2] p-2 shadow-[0_16px_40px_rgba(32,36,33,0.11)] sm:flex-row"
            >
              <label className="relative flex-1">
                <span className="sr-only">Search recipes</span>
                <Search
                  size={19}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[#173F35]"
                />
                <input
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  maxLength={160}
                  placeholder="Search recipes and cuisines"
                  className="focus-ring h-[50px] w-full min-w-0 rounded-[12px] bg-[#F7F6F2] pl-12 pr-4 text-base text-[#202421] outline-none placeholder:text-[#202421]/65"
                />
              </label>
              <button
                type="submit"
                aria-label="Search recipes"
                className="ep-recipes-hero-submit focus-ring min-h-[50px] rounded-[12px] bg-[#173F35] px-6 text-[15px] font-semibold text-[#F7F6F2] hover:bg-[#202421]"
              >
                <span className="ep-recipes-hero-desktop-copy">Search recipes</span>
                <Search size={20} aria-hidden="true" className="ep-recipes-hero-mobile-copy" />
              </button>
            </form>
            <Link
              to="/recipes/what-should-we-cook"
              className="ep-recipes-hero-action focus-ring mt-4 inline-flex min-h-11 items-center gap-2 rounded-full border border-[#173F35] bg-[#DCE0CF] px-5 text-[15px] font-semibold text-[#173F35] transition hover:bg-[#F7F6F2]"
            >
              <ChefHat size={18} aria-hidden="true" /> What should we cook?{" "}
              <ChevronRight size={17} aria-hidden="true" />
            </Link>
          </div>
        </div>
        <button
          type="button"
          onClick={() =>
            browseRef.current?.scrollIntoView({
              behavior: window.matchMedia("(prefers-reduced-motion: reduce)")
                .matches
                ? "auto"
                : "smooth",
              block: "start",
            })
          }
          aria-label="Scroll down to explore recipes"
          className="focus-ring absolute bottom-5 right-5 z-20 inline-flex min-h-11 items-center gap-2 rounded-full border border-transparent bg-[#F7F6F2] px-3.5 py-2.5 text-[14px] font-semibold text-[#173F35] shadow-[0_6px_22px_rgba(32,36,33,0.16)] transition-colors hover:border-[#173F35] focus-visible:border-[#173F35] sm:bottom-8 sm:right-8"
        >
          <span className="hidden sm:inline">Scroll to explore</span>
          <ArrowDown size={17} aria-hidden="true" />
        </button>
      </section>

      <SponsoredCampaignSlot placement="recipe" slotKey="recipe_hero" />

      <section
        ref={browseRef}
        className="scroll-mt-[110px] border-t border-[#BCC8B7] bg-[#D7DDCF] pt-5 pb-10 sm:scroll-mt-[120px] sm:pt-7 sm:pb-14"
        aria-label="Explore recipes by type"
      >
        <div className="page-shell">
          <div className="ep-recipe-controls">
            <style>{`
              .ep-recipe-controls{--erc-forest:#173F35;--erc-clay:#C56C42;--erc-sage:#D7DDCF;--erc-ink:#202421;--erc-porcelain:#F7F6F2;min-width:0;background:var(--erc-porcelain);padding:12px 14px 14px}
              .ep-recipe-controls .erc-heading{display:flex;align-items:center;justify-content:space-between;gap:20px;margin-bottom:14px;min-width:0}
              .ep-recipe-controls .erc-eyebrow{display:flex;align-items:center;gap:8px;font-size:13px!important;line-height:1.4!important;font-weight:700;color:#92472B;margin:0 0 5px!important}
              .ep-recipe-controls .erc-eyebrow:before{content:'';width:22px;height:3px;background:var(--erc-clay);flex:none}
              .ep-recipe-controls .erc-heading h2{margin:0!important;font-size:clamp(26px,2.5vw,36px)!important;line-height:1.15!important;font-weight:700;letter-spacing:-.035em;color:var(--erc-ink)}
              .ep-recipe-controls .erc-search{display:flex;align-items:center;gap:9px;width:min(100%,450px);min-width:0;min-height:46px;padding:0 12px;background:#fff;border:1px solid #C8D0C1;border-radius:8px;color:var(--erc-forest)}
              .ep-recipe-controls .erc-search:focus-within{border-color:var(--erc-forest)}
              .ep-recipe-controls .erc-search-input{flex:1;min-width:0;width:100%;min-height:44px;border:0!important;box-shadow:none!important;background:transparent!important;padding:8px 0;font-size:15px;outline:none!important;color:var(--erc-ink)}
              .ep-recipe-controls .erc-clear{display:grid;place-items:center;background:transparent;border:0;padding:5px;flex:none;color:var(--erc-forest);cursor:pointer}
              .ep-recipe-controls .erc-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:10px 12px;padding:10px 12px;background:var(--erc-sage);border-top:3px solid var(--erc-clay);border-bottom:1px solid #C7D0BE;min-width:0}
              .ep-recipe-controls .erc-title{display:flex;align-items:center;gap:7px;flex:none;font-size:15px!important;line-height:1.3!important;font-weight:750!important;margin:0!important;color:var(--erc-forest);white-space:nowrap}
              .ep-recipe-controls .erc-group{display:flex;align-items:center;gap:7px;min-width:0;flex:1 1 185px}
              .ep-recipe-controls .erc-category{flex-basis:205px}
              .ep-recipe-controls .erc-context{flex:1 1 145px}
              .ep-recipe-controls .erc-label{font-size:13px;font-weight:650;color:var(--erc-forest);white-space:nowrap;flex:none}
              .ep-recipe-controls .erc-select-wrap{position:relative;flex:1;min-width:0}
              .ep-recipe-controls .erc-select{box-sizing:border-box;appearance:none;display:block;width:100%;min-width:0;min-height:42px;border:1px solid #BDC8B7;border-radius:6px;background:var(--erc-porcelain);color:var(--erc-ink);padding:8px 29px 8px 10px;font-size:14px;line-height:1.4;text-overflow:ellipsis;cursor:pointer}
              .ep-recipe-controls .erc-select-wrap>svg{position:absolute;right:10px;top:50%;transform:translateY(-50%);pointer-events:none;color:var(--erc-forest)}
              .ep-recipe-controls .erc-diets{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px;flex:1 1 220px;min-width:0;min-height:42px;background:var(--erc-porcelain);border:1px solid #BDC8B7;border-radius:6px;padding:3px}
              .ep-recipe-controls .erc-diets button{border:0;background:transparent;border-radius:4px;padding:6px 8px;color:var(--erc-forest);font-size:14px;line-height:1.35;font-weight:650;white-space:nowrap;cursor:pointer}
              .ep-recipe-controls .erc-diets button[aria-pressed=true]{background:var(--erc-forest);color:#fff}
              .ep-recipe-controls .erc-diets button[aria-pressed=false]:hover{background:#E4E9DE}
              .ep-recipe-controls .erc-suggestions{display:flex;align-items:center;flex-wrap:wrap;gap:7px;margin-top:9px;min-width:0}
              .ep-recipe-controls .erc-suggestion{display:inline-flex;align-items:center;gap:7px;min-height:34px;max-width:100%;min-width:0;border:1px solid #C5D3C3;background:#fff;border-radius:6px;padding:5px 9px;color:var(--erc-forest);font-size:13px;font-weight:600;line-height:1.4}
              .ep-recipe-controls .erc-suggestion-name{min-width:0;overflow-wrap:anywhere}
              .ep-recipe-controls .erc-suggestion:hover{border-color:var(--erc-forest)}
              @media(max-width:1100px){.ep-recipe-controls .erc-toolbar{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}.ep-recipe-controls .erc-title{grid-column:1/-1}.ep-recipe-controls .erc-group{display:flex}.ep-recipe-controls .erc-diets{min-width:0}}
              @media(max-width:767px){.ep-recipe-controls{padding:10px 8px 12px}.ep-recipe-controls .erc-heading{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;margin-bottom:10px}.ep-recipe-controls .erc-search{width:100%}.ep-recipe-controls .erc-toolbar{padding:9px;gap:9px}.ep-recipe-controls .erc-group{display:block}.ep-recipe-controls .erc-label{display:block;margin-bottom:4px}.ep-recipe-controls .erc-category{grid-column:1/-1}.ep-recipe-controls .erc-diets{grid-column:1/-1;grid-row:3}.ep-recipe-controls .erc-discovery:last-of-type{grid-column:1/-1}.ep-recipe-controls .erc-select{min-height:44px}.ep-recipe-controls .erc-diets button{min-height:36px}.ep-recipe-controls .erc-suggestion{max-width:100%}}
              @media(max-width:360px){.ep-recipe-controls .erc-toolbar{grid-template-columns:minmax(0,1fr)}.ep-recipe-controls .erc-group{grid-column:1/-1}.ep-recipe-controls .erc-diets{grid-row:auto}}
            `}</style>
            <header className="erc-heading">
              <div className="min-w-0">
                <p className="erc-eyebrow">EPANTRY recipe collection</p>
                <h2>Find your next favourite.</h2>
              </div>
            <label className="erc-search">
              <Search
                size={21}
                className="shrink-0 text-[#173F35]"
                aria-hidden="true"
              />
              <span className="sr-only">Search in {searchScope}</span>
              <input
                type="search"
                value={collectionQuery}
                onChange={handleCollectionSearch}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setSearchFocused(false)}
                maxLength={160}
                placeholder={hint || `Search ${searchScope.toLowerCase()}...`}
                className="erc-search-input"
                style={{ outline: "none", boxShadow: "none" }}
              />
              {collectionQuery && (
                <button
                  type="button"
                  aria-label="Clear recipe search"
                  onClick={() => {
                    setCollectionQuery("");
                    setSearchInput("");
                                  }}
                  className="focus-ring erc-clear"
                >
                  <X size={17} aria-hidden="true" />
                </button>
              )}
            </label>
            </header>
            <div className="erc-toolbar" role="group" aria-labelledby="recipe-filter-heading">
              <h3 id="recipe-filter-heading" className="erc-title"><SlidersHorizontal size={19} aria-hidden="true" />Explore by type</h3>
              <div className="erc-group erc-category">
                <span className="erc-label">Category</span>
                <RecipeCategorySelect groups={recipeCategoryGroups} currentId={selectedCollection} onSelect={chooseCollection} />
              </div>
              <div className="erc-diets" role="group" aria-label="Food preference">
                {[
                  { id: "all", label: "Any" },
                  { id: "veg", label: "Veg" },
                  { id: "nonveg", label: "Non-Veg" },
                ].map(({ id, label }) => (
                  <button key={id} type="button" className="focus-ring" aria-pressed={selectedDiet === id} onClick={() => chooseDiet(id)}>{label}</button>
                ))}
              </div>
              <div className="erc-group erc-discovery">
                <span className="erc-label">Explore more</span>
                <div className="erc-select-wrap">
                  <select className="erc-select focus-ring" aria-label="Explore more" value={smartMode} onChange={(event) => setSmartMode(event.target.value)}>
                    <option value="now">Meal time</option>
                    <option value="seasonal">Seasonal / festivals</option>
                    <option value="region">Country / cuisine</option>
                    <option value="editorial">Editor picks</option>
                  </select>
                  <ChevronDown size={15} aria-hidden="true" />
                </div>
              </div>
              {smartMode === 'now' && (
                <div className="erc-group erc-context">
                  <span className="erc-label">Meal</span>
                  <div className="erc-select-wrap">
                    <select className="erc-select focus-ring" aria-label="Meal" value={smartMeal} onChange={(event) => setSmartMeal(event.target.value)}>
                      {['Breakfast', 'Lunch', 'Snacks', 'Dinner'].map((meal) => <option key={meal}>{meal}</option>)}
                    </select>
                    <ChevronDown size={15} aria-hidden="true" />
                  </div>
                </div>
              )}
              {(smartMode === 'region' || smartMode === 'seasonal') && smartRegions.length > 0 && (
                <div className="erc-group erc-context">
                  <span className="erc-label">Cuisine</span>
                  <div className="erc-select-wrap">
                    <select className="erc-select focus-ring" aria-label="Country / cuisine" value={smartRegion} onChange={(event) => setSmartRegion(event.target.value)}>
                      <option value="">{smartMode === 'region' ? 'Select one' : 'All regions'}</option>
                      {smartRegions.map((value) => <option key={value} value={value}>{value}</option>)}
                    </select>
                    <ChevronDown size={15} aria-hidden="true" />
                  </div>
                </div>
              )}
              <span className="sr-only">Suggestions use published recipes and respect your search and food preference.</span>
            </div>
              {!loading && smartPreview.length > 0 ? (
                <div className="erc-suggestions" aria-label="Matching recipe suggestions">
                  <span className="mr-1 text-[13px] font-semibold text-[#526B5B]">Suggested:</span>
                  {smartPreview.map(({ item, host }, index) => {
                    const reason = smartMode === 'seasonal'
                      ? editorialEvidence({ item }, new Date(), smartRegion).label
                      : smartMode === 'region' ? smartRegion
                        : smartMode === 'editorial' ? 'Editor pick' : smartMeal;
                    return (
                      <Link key={`smart-${host ? 'host' : 'recipe'}-${recipeKey(item, index)}`}
                        to={host ? hostDetailPath(item) : recipePath(item)}
                        className="focus-ring erc-suggestion"
                        title={reason ? `${reason}: ${host ? item.title : recipeName(item)}` : (host ? item.title : recipeName(item))}>
                        <span className="erc-suggestion-name">{host ? item.title : recipeName(item)}</span>
                        <ArrowUpRight size={15} aria-hidden="true" className="shrink-0" />
                      </Link>
                    );
                  })}
                </div>
              ) : null}
          </div>

          {(selectedCollection === "all" || selectedCollection === "restaurant") && eligibleRestaurantRecipes.length > 0 && (
            <section aria-labelledby="restaurant-icons-heading" className="mt-7 border-y-[3px] border-[#C6A88D] bg-[#FFE9DD] px-4 py-6 sm:px-6 sm:py-8">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-bold text-[#9A4E34]">Restaurant Icons / Approved kitchens</p>
                  <h2 id="restaurant-icons-heading" className="mt-1 text-[24px] font-bold leading-tight tracking-[-0.035em] text-[#173F35] sm:text-[30px]">
                    Recipes shared by restaurants
                  </h2>
                  <p className="mt-2 max-w-[660px] text-[15px] leading-6 text-[#40594B]">
                    Explore recipes submitted by restaurant businesses and approved for public viewing. Restaurant names identify the submitting business, not a celebrity-chef endorsement.
                  </p>
                </div>
                <button type="button" onClick={() => {
                  chooseCollection("restaurant");
                  browseRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                }} className="focus-ring inline-flex min-h-11 items-center gap-2 border-b-2 border-[#173F35] px-1 text-[15px] font-bold text-[#173F35] hover:text-[#2A7A55]">
                  Browse restaurant recipes <ArrowRight size={18} aria-hidden="true" />
                </button>
              </div>
              <div className="mt-5 flex flex-wrap gap-3" role="group" aria-label="Restaurant recipe filters">
                <label className="flex min-w-0 flex-col gap-1 text-[13px] font-semibold text-[#173F35]">
                  Cuisine
                  <select value={restaurantCuisineFilter} onChange={(event) => setRestaurantCuisineFilter(event.target.value)}
                    className="focus-ring min-h-11 max-w-[230px] rounded-[9px] border border-[#C5A797] bg-[#FFFCF8] px-3 text-[15px] font-medium text-[#202421]">
                    <option value="">All cuisines</option>
                    {restaurantCuisines.map((cuisine) => <option key={cuisine} value={cuisine}>{cuisine}</option>)}
                  </select>
                </label>
                <label className="flex min-w-0 flex-col gap-1 text-[13px] font-semibold text-[#173F35]">
                  Cuisine region
                  <select value={restaurantRegionFilter} onChange={(event) => setRestaurantRegionFilter(event.target.value)}
                    className="focus-ring min-h-11 max-w-[230px] rounded-[9px] border border-[#C5A797] bg-[#FFFCF8] px-3 text-[15px] font-medium text-[#202421]">
                    <option value="">All regions</option>
                    {restaurantCuisineRegions.map((region) => <option key={region} value={region}>{region}</option>)}
                  </select>
                </label>
              </div>
              <p className="mt-2 text-[13px] leading-5 text-[#556858]">
                Regions group declared cuisine styles, not verified dish origins. Filters cover the published recipes loaded in this collection.
              </p>
              {restaurantSpotlight.length > 0 ? (
                <div className="mt-5 grid grid-cols-2 items-stretch gap-3 lg:grid-cols-4 lg:gap-4">
                  {restaurantSpotlight.map((item, index) => (
                    <RecipeTile key={`restaurant-icon-${recipeKey(item, index)}`} item={item} restaurant
                      foodIntelligence={modalDietaryByRecipeId[String(item?.recipe?.id || "")] || null} />
                  ))}
                </div>
              ) : (
                <div role="status" className="mt-5 border-t border-[#C5A797] pt-4 text-[15px] text-[#40594B]">
                  No approved restaurant recipes match these filters in the loaded collection.
                  <button type="button" className="focus-ring ml-2 font-bold underline underline-offset-4" onClick={() => {
                    setRestaurantCuisineFilter("");
                    setRestaurantRegionFilter("");
                  }}>Clear restaurant filters</button>
                </div>
              )}
            </section>
          )}

          <SponsoredCampaignSlot
            placement="recipe"
            slotKey="recipe_collection"
          />

          {(error || restaurantError) && (
            <div
              role="alert"
              className="mt-5 rounded-[12px] border border-[#C86C42] bg-[#F7F6F2] p-4 text-sm text-[#202421]"
            >
              {[error, restaurantError].filter(Boolean).join(" ")}
            </div>
          )}
          {!loading && dietaryLoading && selectedDiet !== "all" && visibleRecipes.length > 0 && (
            <p role="status" className="mt-5 flex items-center gap-2 text-[14px] text-[#526B5B]">
              <ChefHat size={17} className="animate-pulse" /> Checking dietary evidence for additional recipes…
            </p>
          )}
          {loading ? (
            <div
              className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 lg:gap-5"
              role="status"
              aria-label="Loading recipes"
            >
              {Array.from({ length: 6 }, (_, index) => (
                <div
                  key={index}
                  className="aspect-[4/3] animate-pulse rounded-[16px] bg-[#DCE0CF] lg:aspect-[3/2]"
                />
              ))}
            </div>
          ) : visibleRecipes.length > 0 ? (
            <>
              <div className="mt-7 flex items-center justify-between border-b border-[#D7DDCF] pb-3">
                <h2 className="text-[22px] font-bold text-[#173F35] sm:text-[26px]">Explore recipes</h2>
              </div>
              <div className="mt-4 grid grid-cols-2 items-stretch gap-3 md:grid-cols-3 lg:grid-cols-4 lg:gap-5">
                {visibleRecipes.map(({ item, restaurant, host }, index) => (
                  <RecipeTile
                    key={host ? `host-${item.id}` : `${restaurant ? "restaurant" : "standard"}-${recipeKey(item, index)}`}
                    item={item}
                    restaurant={restaurant}
                    host={host}
                    foodIntelligence={host ? null : modalDietaryByRecipeId[String(item?.recipe?.id || "")] || null}
                  />
                ))}
              </div>
            </>
          ) : dietaryLoading && selectedDiet !== "all" ? (
            <div className="mt-8 flex min-h-36 items-center gap-3 text-[#173F35]" role="status">
              <ChefHat size={24} className="animate-pulse" /> Checking approved dietary information…
            </div>
          ) : (
            <div className="mt-8 rounded-[16px] border border-dashed border-[#173F35]/30 bg-[#DCE0CF]/45 px-6 py-12 text-center">
              <ChefHat
                size={36}
                className="mx-auto text-[#173F35]"
                aria-hidden="true"
              />
              <h3 className="mt-3 text-xl font-bold text-[#202421]">
                No matching recipes yet
              </h3>
              <p className="mt-2 text-base text-[#202421]">
                Try a different search or browse another category. Future
                collections will show published recipes here.
              </p>
            </div>
          )}
          {!loading && canViewMore && (
            <div className="mt-8 flex flex-col items-center gap-2 border-t border-[#DCE0CF] pt-7">
              <button
                type="button"
                onClick={handleRevealMore}
                disabled={loadingMore}
                aria-label={`Show the next ${typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches ? 6 : 12} recipes on this page`}
                className="focus-ring inline-flex min-h-[48px] items-center gap-2 rounded-full bg-[#173F35] px-8 text-[15px] font-bold text-[#F7F6F2] transition hover:bg-[#202421] disabled:cursor-wait disabled:opacity-60"
              >
                {loadingMore ? "Loading recipes…" : "View all recipes"}{" "}
                <ChevronRight size={19} aria-hidden="true" />
              </button>
            </div>
          )}
          {(selectedCollection === "all" ||
            selectedCollection === "restaurant") && (
            <SponsoredCampaignSlot
              placement="recipe"
              slotKey="recipe_restaurants"
            />
          )}
          {showHostRows && matchingHostGroups.length > 0 && (
            <section aria-label="Browse recipes by Host" className="mt-12 border-t-[3px] border-[#C86C42] bg-[#D7DDCF] pt-7">
              <p className="text-[13px] font-semibold uppercase tracking-[0.10em] text-[#B75F3E]">Meet the Hosts</p>
              <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
                <h2 className="text-[27px] font-bold leading-tight tracking-[-0.035em] text-[#173F35] sm:text-[34px]">Discover food by Host</h2>
                <p className="max-w-md text-[15px] text-[#526258]">Each Host has a single row. Swipe to browse their approved recipes and ready-made food.</p>
              </div>
              <div className="mt-5">
                {matchingHostGroups.map(group => (
                  <HostRecipeRow key={group.id} host={group} items={group.items} onViewAll={id => setGallery({ id, name: group.name })} />
                ))}
              </div>
            </section>
          )}
        </div>
      </section>
      {isGalleryOpen && createPortal(
        <div className="fixed inset-0 z-[990] flex items-center justify-center bg-[#152F28]/65 p-3 backdrop-blur-[10px] sm:p-6" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setGallery(null); }}>
          <section role="dialog" aria-modal="true" aria-label={galleryTitle} className="flex max-h-[94svh] w-full max-w-[1180px] flex-col overflow-hidden rounded-[18px] border border-[#D7DDD3] bg-[#F7F6F2] shadow-[0_32px_90px_rgba(12,31,24,0.3)]">
            <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#DCE0CF] px-4 py-4 sm:px-7">
              <div className="min-w-0">
                <p className="text-[13px] font-semibold uppercase tracking-[0.1em] text-[#C86C42]">EPANTRY recipes</p>
                <h2 className="truncate text-[22px] font-bold text-[#173F35] sm:text-[29px]">{galleryTitle}</h2>
              </div>
              <button type="button" onClick={() => setGallery(null)} aria-label="Close recipe gallery" className="focus-ring grid size-11 shrink-0 place-items-center rounded-full border border-[#D7DDD3] bg-white text-[#173F35] hover:bg-[#E7EEE5]"><X size={21}/></button>
            </header>
            <div className="overflow-y-auto px-3 py-4 sm:px-7 sm:py-6">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 lg:gap-5">
                {galleryItems.map(({ item, host, restaurant }, index) => (
                  <RecipeTile key={host ? `modal-host-${item.id}` : `modal-${restaurant ? 'restaurant' : 'standard'}-${recipeKey(item, index)}`} item={item} host={host} restaurant={restaurant} />
                ))}
              </div>
              {gallery === "all" && moreFromServer && (
                <div className="mt-7 flex justify-center border-t border-[#DCE0CF] pt-5">
                  <button type="button" disabled={loadingMore} onClick={handleViewMore} className="focus-ring min-h-12 rounded-full bg-[#173F35] px-7 text-[15px] font-semibold text-white disabled:opacity-60">
                    {loadingMore ? "Loading more…" : "Load more recipes"}
                  </button>
                </div>
              )}
              {galleryItems.length === 0 && <p className="py-12 text-center text-[15px] text-[#53645A]">No matching approved recipes yet.</p>}
            </div>
          </section>
        </div>, document.body
      )}
    </main>
  );
}
