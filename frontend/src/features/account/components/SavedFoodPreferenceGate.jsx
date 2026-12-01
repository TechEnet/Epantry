import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { API_AUTH_SESSION_INVALIDATED_EVENT } from "../../../api/apiClient";

// Only the derived food mode, never the preference payload or personal data.
// One account at a time, in memory, with an authoritative re-read on entry.
let verifiedMode = null;
let modeEpoch = 0;
function invalidateMode() { verifiedMode = null; modeEpoch += 1; }
function getVerifiedMode(accountId, defaultDiet) {
  if (verifiedMode?.accountId === accountId && verifiedMode.defaultDiet === defaultDiet && verifiedMode.expires > Date.now()) {
    return { diet: verifiedMode.diet, failed: false };
  }
  return null;
}
import { useAuth } from "../../auth/context/AuthContext";
import { ACCOUNT_FOOD_PREFERENCES_CHANGED_EVENT, getAccountPreferences } from "../services/account.service";

if (typeof window !== "undefined") {
  window.addEventListener(ACCOUNT_FOOD_PREFERENCES_CHANGED_EVENT, invalidateMode);
  window.addEventListener(API_AUTH_SESSION_INVALIDATED_EVENT, invalidateMode);
  window.addEventListener("epantry:public-food-mode-invalidated", invalidateMode);
  if (import.meta.hot) import.meta.hot.dispose(() => {
    window.removeEventListener(ACCOUNT_FOOD_PREFERENCES_CHANGED_EVENT, invalidateMode);
    window.removeEventListener(API_AUTH_SESSION_INVALIDATED_EVENT, invalidateMode);
    window.removeEventListener("epantry:public-food-mode-invalidated", invalidateMode);
    invalidateMode();
  });
}

// Explicit food mode is independent of recommendation/marketing consent.
export function resolveSavedFoodDiet(preferences, defaultDiet) {
  const values = preferences?.dietaryLifestyles;
  if (!Array.isArray(values)) throw new Error("Invalid saved food preference response.");
  const lifestyles = new Set(values.map((value) => String(value).trim().toLowerCase()));
  if (lifestyles.has("non_vegetarian")) return "nonveg";
  if (lifestyles.has("vegetarian") || lifestyles.has("vegan")) return "veg";
  return defaultDiet;
}

function PreferenceLoading() {
  return (
    <div className="flex min-h-[50svh] items-center justify-center bg-[#F7F6F2] px-5 text-center text-[#173F35]" role="status" aria-live="polite">
      Loading your food preferences...
    </div>
  );
}

function PreferenceError({ retry }) {
  return (
    <div className="flex min-h-[50svh] flex-col items-center justify-center gap-4 bg-[#F7F6F2] px-5 text-center text-[#202421]" role="alert">
      <p>We couldn't load your saved food preferences.</p>
      <button type="button" className="focus-ring rounded-lg bg-[#C56C42] px-5 py-3 font-semibold text-[#202421]" onClick={retry}>Retry</button>
    </div>
  );
}

export default function SavedFoodPreferenceGate({ defaultDiet, children }) {
  const { user, currentUser, isAuthenticated, isBootstrapping, activeMode } = useAuth();
  const location = useLocation();
  const identity = currentUser || user;
  const accountId = String(identity?.id || identity?._id || identity?.uid || "");
  if (isBootstrapping) return <PreferenceLoading />;
  // Account preferences are available to authenticated accounts on the
  // existing account API; don't skip them based on optional capability flags.
  // Keep the existing Host browsing behavior separate.
  if (!isAuthenticated || activeMode === "host") {
    if (verifiedMode) invalidateMode();
    return children(defaultDiet, "public");
  }
  if (!accountId) return <PreferenceLoading />;
  // Every route still revalidates. A recently verified mode for this same
  // account can render immediately instead of blocking all public content.
  if (verifiedMode && verifiedMode.accountId !== accountId) invalidateMode();
  const scope = JSON.stringify([accountId, location.key, location.pathname, defaultDiet]);
  return (
    <CustomerFoodPreference key={scope} scope={scope} accountId={accountId} defaultDiet={defaultDiet}>
      {children}
    </CustomerFoodPreference>
  );
}

function CustomerFoodPreference({ scope, accountId, defaultDiet, children }) {
  const [result, setResult] = useState(() => getVerifiedMode(accountId, defaultDiet));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let generation = 0;
    async function refresh(block = false) {
      const request = ++generation;
      const epoch = modeEpoch;
      if (block) setResult(null);
      try {
        const preferences = await getAccountPreferences();
        const diet = resolveSavedFoodDiet(preferences, defaultDiet);
        if (active && request === generation && epoch === modeEpoch) {
          verifiedMode = { accountId, defaultDiet, diet, expires: Date.now() + 30_000 };
          setResult({ diet, failed: false });
        }
      } catch {
        if (active && request === generation && epoch === modeEpoch) {
          invalidateMode();
          setResult({ failed: true });
        }
      }
    }
    const onSaved = () => { void refresh(true); };
    const onPageShow = (event) => { if (event.persisted) void refresh(true); };
    const onFocus = () => { void refresh(); };
    window.addEventListener(ACCOUNT_FOOD_PREFERENCES_CHANGED_EVENT, onSaved);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("focus", onFocus);
    void refresh(!getVerifiedMode(accountId, defaultDiet));
    return () => {
      active = false;
      window.removeEventListener(ACCOUNT_FOOD_PREFERENCES_CHANGED_EVENT, onSaved);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("focus", onFocus);
    };
  }, [scope, accountId, defaultDiet, attempt]);
  if (!result) return <PreferenceLoading />;
  // Never silently render Veg when a signed-in account's GET failed.
  if (result.failed) return <PreferenceError retry={() => { setResult(null); setAttempt((value) => value + 1); }} />;
  // The actual discovery state is initialized from the resolved mode. A
  // different saved mode remounts the screen, while ordinary focus refreshes
  // of the same preference leave a customer's temporary filters intact.
  return children(result.diet, `${scope}:${result.diet}`);
}
