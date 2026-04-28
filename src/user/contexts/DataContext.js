
import React, { createContext, useState, useEffect, useRef } from 'react';
import { authLogin, authRegister, authMe, authLogoutEverywhere, clearClientToken, readClientToken, onSessionExpired, getCryptoData, getTransactionData, getCardData, cardFreeze as apiCardFreeze, cardBlock as apiCardBlock, cardSetPin as apiCardSetPin, cardSetLimits as apiCardSetLimits, getNotifications, markAllNotificationsRead as apiMarkAllNotificationsRead, getUserSettings, getPlatformSettings, getSimulatedUsers, changeAccountPassword, getLead, submitKyc as apiSubmitKyc, getKycStatus as apiGetKycStatus } from '../../api';

const COINGECKO_IDS = {
  BTC: 'bitcoin', ETH: 'ethereum', BNB: 'binancecoin', SOL: 'solana',
  XRP: 'ripple', ADA: 'cardano', DOGE: 'dogecoin', AVAX: 'avalanche-2',
  DOT: 'polkadot', LINK: 'chainlink', MATIC: 'matic-network', LTC: 'litecoin',
  USDT: 'tether', USDC: 'usd-coin', UNI: 'uniswap', ATOM: 'cosmos',
  TRX: 'tron', SHIB: 'shiba-inu', TON: 'the-open-network', BCH: 'bitcoin-cash',
};

// Centralized default user settings
const DEFAULT_USER_SETTINGS = {
  name: '',
  email: '',
  currency: 'USD',
  timezone: typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC',
  showCardBalance: true,
  onlineStatus: true,
  priceAlertEnabled: false,
  priceAlertAsset: null,
  priceAlertLastPrice: 0,
};

export const DataContext = createContext();

const getBalanceValue = (balances, asset) => {
  if (!balances || !asset) return 0;
  const candidates = [asset.id, asset.ticker, asset.ticker?.toLowerCase(), asset.asset, asset.asset?.toLowerCase()].filter(Boolean);
  for (const key of candidates) {
    if (Object.prototype.hasOwnProperty.call(balances, key)) {
      const value = Number(balances[key]);
      return Number.isFinite(value) ? value : 0;
    }
  }
  return 0;
};

export const DataProvider = ({ children }) => {
  const [cryptoDataState, setCryptoDataState] = useState([]);
  const [transactionDataState, setTransactionDataState] = useState([]);
  const [cardDataState, setCardDataState] = useState([]);
  const [notificationsDataState, setNotificationsDataState] = useState([]);
  const [topCardId, setTopCardId] = useState(null);
  const [shuffleMode, setShuffleMode] = useState(null); // 'shuffle', 'reorder', or null
  const [userSettingsState, setUserSettingsState] = useState({});
  const [platformSettingsState, setPlatformSettingsState] = useState(() => {
    try {
      const saved = localStorage.getItem('chainiq_platform_settings');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [simulatedUsersState, setSimulatedUsersState] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);

  const fallbackPlatformSettings = {};

  const loadSavedPlatformSettings = () => {
    try {
      const saved = localStorage.getItem('chainiq_platform_settings');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  };
  const [authError, setAuthError] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  // Set to { kind: 'expired' | 'disabled', at: <ts> } when an authenticated
  // backend call comes back 401/403. The SessionExpiredToast (mounted at the
  // App root) reads this and shows a graceful "please sign in again" toast.
  const [sessionNotice, setSessionNotice] = useState(null);
  const cryptoLoadedRef = useRef(false);

  const dismissSessionNotice = () => setSessionNotice(null);

  // Subscribe to the API client's session-expired channel. Real (non-
  // impersonated) sessions get cleared so the route guard bounces the user
  // to /login. Impersonated sessions are admin-driven and have no JWT, so
  // they're left alone.
  useEffect(() => {
    const off = onSessionExpired((reason) => {
      setCurrentUser((prev) => (prev?.impersonated ? prev : null));
      try { localStorage.removeItem('chainiq_current_user'); } catch (_) {}
      setSessionNotice({ kind: reason || 'expired', at: Date.now() });
    });
    return off;
  }, []);

  // Restore session from localStorage, then revalidate the JWT against the
  // backend so a disabled / expired session is dropped immediately.
  useEffect(() => {
    const storedUsers = localStorage.getItem('chainiq_simulated_users');
    const storedCurrentUser = localStorage.getItem('chainiq_current_user');

    if (storedUsers) {
      try {
        setSimulatedUsersState(JSON.parse(storedUsers));
      } catch {
        localStorage.removeItem('chainiq_simulated_users');
      }
    }

    if (storedCurrentUser) {
      try {
        setCurrentUser(JSON.parse(storedCurrentUser));
      } catch {
        localStorage.removeItem('chainiq_current_user');
      }
    }

    // Best-effort: if there's a client JWT, ask the backend who we are.
    // Don't disturb impersonation sessions (those are admin-driven, no token).
    (async () => {
      try {
        const me = await authMe();
        if (me) {
          setCurrentUser(prev => (prev?.impersonated ? prev : me));
        }
      } catch (_) {
        // Network hiccup — leave whatever is in localStorage alone.
      }
    })();
  }, []);

  // Persist simulated users (guard against localStorage quota errors)
  useEffect(() => {
    if (simulatedUsersState.length === 0) return;
    const trySet = (value) => {
      try {
        localStorage.setItem('chainiq_simulated_users', JSON.stringify(value));
        return true;
      } catch (err) {
        return false;
      }
    };
    if (trySet(simulatedUsersState)) return;
    // Quota exceeded: trim heavy fields (balanceHistory, notes) and retry.
    const trimmed = simulatedUsersState.map(u => {
      const { balanceHistory, notes, activityLog, ...rest } = u || {};
      return rest;
    });
    if (trySet(trimmed)) return;
    // Last resort: drop the key so the app keeps working.
    try { localStorage.removeItem('chainiq_simulated_users'); } catch (_) {}
    console.warn('[DataContext] chainiq_simulated_users exceeded localStorage quota and was cleared.');
  }, [simulatedUsersState]);

  // Persist current user
  useEffect(() => {
    if (currentUser) {
      localStorage.setItem('chainiq_current_user', JSON.stringify(currentUser));
    } else {
      localStorage.removeItem('chainiq_current_user');
    }
  }, [currentUser]);

  // Sync user settings with current user
  useEffect(() => {
    if (currentUser) {
      setUserSettingsState(prev => ({
        ...prev,
        name: currentUser.name,
        email: currentUser.email,
      }));
    }
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser?.balances || cryptoDataState.length === 0) return;
    setCryptoDataState(prev => prev.map(asset => ({
      ...asset,
      balance: getBalanceValue(currentUser.balances, asset),
    })));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, currentUser?.balances, cryptoDataState.length]);

  useEffect(() => {
    if (!currentUser?.id) return;
    let cancelled = false;

    // Users with lead- prefix don't have cards by default
    if (currentUser.id.startsWith('lead-')) {
      setCardDataState([]);
    }

    const refreshCurrentAccount = async () => {
      try {
        if (currentUser.id.startsWith('lead-')) {
          const [lead, transactions, cards] = await Promise.all([
            getLead(currentUser.id),
            getTransactionData(currentUser.id),
            getCardData(currentUser.id),
          ]);
          if (cancelled) return;

          if (!lead) {
            console.warn('Lead data not found for current user:', currentUser.id);
            setTransactionDataState([]);
            setCardDataState([]);
            return;
          }

          const cardsToShow = Array.isArray(cards) ? cards : [];
          const transactionsToShow = Array.isArray(transactions) ? transactions : [];

          if (Array.isArray(cards) && cards.length === 0) {
            console.warn('Lead account has no direct cards; showing no cards for this lead.');
          }

          if (Array.isArray(transactions) && transactions.length === 0) {
            console.warn('Lead account has no direct transactions; showing no transactions for this lead.');
          }

          setCurrentUser(prev => prev?.id === lead.id ? {
            ...prev,
            name: lead.name || prev.name,
            email: lead.email || prev.email,
            phone: lead.phone || prev.phone,
            status: lead.accountStatus || prev.status,
            kycStatus: lead.kycStatus || prev.kycStatus,
            balances: lead.balances || {},
            balanceHistory: lead.balanceHistory || [],
            tradesEnabled: lead.tradesEnabled !== false,
          } : prev);
          setTransactionDataState(Array.isArray(transactionsToShow) ? transactionsToShow : []);
          setCardDataState(prevCards => {
            if (!Array.isArray(cardsToShow)) return [];
            if (prevCards.length === 0) return cardsToShow;
            const cardMap = {};
            cardsToShow.forEach(c => { cardMap[c.id] = c; });
            const updated = prevCards.map(c => cardMap[c.id] ? { ...c, ...cardMap[c.id] } : c).filter(c => cardMap[c.id]);
            const existingIds = new Set(prevCards.map(c => c.id));
            const newCards = cardsToShow.filter(c => !existingIds.has(c.id));
            return [...updated, ...newCards];
          });
        }
      } catch (error) {
        console.error('Failed to refresh current account:', error);
      }
    };

    refreshCurrentAccount();
    const intervalId = window.setInterval(refreshCurrentAccount, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [currentUser?.id]);

  // Fetch platform and app data
  useEffect(() => {
    const fetchData = async () => {
      setIsLoading(true);
      try {
        // If we're already hydrated as a lead user, don't pull global demo
        // cards/transactions — those would otherwise leak demo data into the
        // user's view until the user-specific refresh runs.
        const skipUserScopedFallback = currentUser?.id && currentUser.id.startsWith('lead-');
        const [crypto, transactions, cards, notifications, platformSettings] = await Promise.all([
          getCryptoData(),
          skipUserScopedFallback ? Promise.resolve([]) : getTransactionData(),
          skipUserScopedFallback ? Promise.resolve([]) : getCardData(),
          getNotifications(),
          getPlatformSettings(),
        ]);
        const savedSettings = loadSavedPlatformSettings();
        setCryptoDataState(crypto);
        setTransactionDataState(transactions);
        setCardDataState(cards);
        setNotificationsDataState(notifications);
        setPlatformSettingsState({ ...platformSettings, ...savedSettings });
        setUserSettingsState(DEFAULT_USER_SETTINGS);
      } catch (error) {
        console.error("Failed to fetch data:", error);
        const savedSettings = loadSavedPlatformSettings();
        setCryptoDataState([]);
        setTransactionDataState([]);
        setCardDataState([]);
        setNotificationsDataState([]);
        setPlatformSettingsState({ ...fallbackPlatformSettings, ...savedSettings });
        setUserSettingsState(DEFAULT_USER_SETTINGS);
      } finally {
        setIsLoading(false);
      }
    };
    fetchData();
  }, []);

  // Notifications are per-user, so the global fetch above resolves them to
  // an empty array when no token is set. Re-pull the real list every time the
  // user changes (login, switch via impersonation, or page reload + restore).
  // Impersonated sessions have no JWT, so we skip the fetch there too.
  useEffect(() => {
    if (!currentUser || currentUser.impersonated) {
      if (!currentUser) setNotificationsDataState([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const list = await getNotifications();
        if (!cancelled) setNotificationsDataState(list);
      } catch (err) {
        // 401/403 already cleared the token + fired sessionExpired upstream.
        // For any other failure just leave the existing list in place rather
        // than clobbering it with an empty array on a transient blip.
        if (!cancelled && err?.status !== 401 && err?.status !== 403) {
          console.error('Failed to refresh notifications:', err);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [currentUser?.id, currentUser?.impersonated]);

  // Cards are per-user too. Same pattern as transactions: skip lead-impersonation
  // (handled by the dedicated lead-refresh effect higher up) and re-fetch on
  // every currentUser.id change. We pass `userName` + `cardBalance` from the
  // authenticated user so the card face renders the right name and balance —
  // the backend `cards` table doesn't store either (cardholder = user.name;
  // balance comes from `balances.card_minor`).
  useEffect(() => {
    if (!currentUser || currentUser.impersonated) {
      if (!currentUser) setCardDataState([]);
      return;
    }
    if (currentUser.id && currentUser.id.startsWith('lead-')) return;
    let cancelled = false;
    (async () => {
      try {
        const list = await getCardData('', {
          userName:    currentUser.name,
          cardBalance: currentUser.balances?.cardUsd,
        });
        if (!cancelled) setCardDataState(Array.isArray(list) ? list : []);
      } catch (err) {
        if (!cancelled && err?.status !== 401 && err?.status !== 403) {
          console.error('Failed to refresh cards:', err);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [currentUser?.id, currentUser?.impersonated, currentUser?.name, currentUser?.balances?.cardUsd]);

  // Transactions are per-user too. The global fetch above resolves them to
  // an empty array for unauthenticated visitors, so this effect re-runs the
  // call once the user lands and any time the user-id changes (login,
  // page-reload + restore). Lead impersonation hits its own dedicated
  // refresh effect higher up that pulls demo data, so we skip those here.
  useEffect(() => {
    if (!currentUser || currentUser.impersonated) {
      if (!currentUser) setTransactionDataState([]);
      return;
    }
    if (currentUser.id && currentUser.id.startsWith('lead-')) return;
    let cancelled = false;
    (async () => {
      try {
        const list = await getTransactionData();
        if (!cancelled) setTransactionDataState(Array.isArray(list) ? list : []);
      } catch (err) {
        // 401/403 already cleared the token + fired sessionExpired upstream.
        if (!cancelled && err?.status !== 401 && err?.status !== 403) {
          console.error('Failed to refresh transactions:', err);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [currentUser?.id, currentUser?.impersonated]);

  // Server-side mark-all-as-read. Optimistically flips every entry locally so
  // the badge clears instantly, then reconciles with the backend response. On
  // failure we revert to the snapshot so the UI doesn't lie.
  const markAllNotificationsRead = async () => {
    if (!currentUser || currentUser.impersonated) {
      setNotificationsDataState(prev => prev.map(n => ({ ...n, read: true })));
      return { ok: true, marked: 0 };
    }
    const snapshot = notificationsDataState;
    setNotificationsDataState(prev => prev.map(n => (n.read ? n : { ...n, read: true })));
    try {
      const result = await apiMarkAllNotificationsRead();
      return result;
    } catch (err) {
      setNotificationsDataState(snapshot);
      throw err;
    }
  };

  // Load user-specific settings when user changes
  useEffect(() => {
    if (!currentUser) return;
    const loadUserSettings = async () => {
      try {
        const settings = await getUserSettings(currentUser.id);
        setUserSettingsState(prev => ({
          ...prev,
          ...settings,
          name: currentUser.name,
          email: currentUser.email,
          showCardBalance: Boolean(settings.showCardBalance),
          onlineStatus: Boolean(settings.onlineStatus),
        }));
      } catch (error) {
        console.error('Failed to load user settings:', error);
      }
    };
    loadUserSettings();
  }, [currentUser]);

  // Load simulated users from backend (fallback to localStorage)
  useEffect(() => {
    const loadUsers = async () => {
      if (simulatedUsersState.length === 0) {
        try {
          const users = await getSimulatedUsers();
          setSimulatedUsersState(users);
        } catch (error) {
          console.error('Failed to load users:', error);
        }
      }
    };
    loadUsers();
  }, [simulatedUsersState.length]);

  // Persist platform settings to localStorage
  useEffect(() => {
    if (Object.keys(platformSettingsState).length > 0) {
      localStorage.setItem('chainiq_platform_settings', JSON.stringify(platformSettingsState));
    }
  }, [platformSettingsState]);

  // Listen for storage changes from other tabs/windows
  useEffect(() => {
    const handleStorageChange = (e) => {
      if (e.key === 'chainiq_platform_settings' && e.newValue) {
        try {
          setPlatformSettingsState(JSON.parse(e.newValue));
        } catch (error) {
          console.error('Failed to parse platform settings from storage', error);
        }
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  // Live crypto price updates — 3 calls per minute (every 20 seconds)
  useEffect(() => {
    let cancelled = false;
    const updateLivePrices = async () => {
      try {
        const currentCrypto = cryptoDataState;
        if (currentCrypto.length === 0) return;
        const coinIds = [...new Set(
          currentCrypto.map(a => COINGECKO_IDS[a.ticker]).filter(Boolean)
        )];
        if (coinIds.length === 0) return;
        const res = await fetch(
          `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${coinIds.join(',')}&order=market_cap_desc&per_page=50&page=1&sparkline=false`,
          { headers: { 'Accept': 'application/json' } }
        );
        if (!res.ok || cancelled) return;
        const markets = await res.json();
        const priceMap = {};
        markets.forEach(m => { priceMap[m.id] = m; });
        setCryptoDataState(prev => prev.map(asset => {
          const coinId = COINGECKO_IDS[asset.ticker];
          const live = coinId ? priceMap[coinId] : null;
          if (!live) return asset;
          return {
            ...asset,
            price: live.current_price,
            change: live.price_change_percentage_24h,
          };
        }));
        cryptoLoadedRef.current = true;
      } catch (e) {}
    };
    if (cryptoDataState.length > 0) {
      updateLivePrices();
      const interval = setInterval(updateLivePrices, 20000);
      return () => { cancelled = true; clearInterval(interval); };
    }
  }, [cryptoDataState.length]);

  const shuffleCards = () => {
    setCardDataState(prevCards => {
      const shuffled = [...prevCards];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      return shuffled;
    });
  };

  const reorderCardToTop = (cardId) => {
    setCardDataState(prevCards => {
      const clickedCardIndex = prevCards.findIndex(c => c.id === cardId);
      if (clickedCardIndex === -1) return prevCards;
      
      if (clickedCardIndex === 0) {
        setShuffleMode('shuffle');
        const shuffled = [...prevCards];
        for (let i = shuffled.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        window.setTimeout(() => setShuffleMode(null), 600);
        return shuffled;
      }
      
      // Clicked a different card - trigger reorder animation
      setShuffleMode('reorder');
      const clickedCard = prevCards[clickedCardIndex];
      const reordered = [clickedCard, ...prevCards.filter(c => c.id !== cardId)];
      window.setTimeout(() => setShuffleMode(null), 600);
      return reordered;
    });
  };

  const updateCardState = (updatedCard) => {
    setCardDataState(prevCards => prevCards.map(c => c.id === updatedCard.id ? updatedCard : c));
  };

  // Re-derive the UI flags (`status`, `isFrozen`, `isBlocked`) from a backend
  // status string. The wire format is capitalized (`Frozen`, `Blocked`,
  // `Active`) but the React UI checks the lowercased version, plus the two
  // boolean flags. Centralizing this keeps freezeCard / blockCard from
  // disagreeing on which flags they flip.
  const applyCardStatus = (cardId, backendStatus) => {
    const lower = String(backendStatus || 'Active').toLowerCase();
    setCardDataState(prev => prev.map(c => c.id === cardId
      ? { ...c, status: lower, isFrozen: lower === 'frozen', isBlocked: lower === 'blocked' }
      : c
    ));
  };

  // POST /api/client/cards/{id}/freeze. Server toggles Active ↔ Frozen and
  // returns the new status; we mirror it locally so the UI updates without a
  // refetch round-trip. Errors bubble up so the caller can show a toast —
  // notably 409 ("card is blocked; unblock first"), which is a real user
  // mistake we want to surface, not swallow.
  const freezeCard = async (cardId) => {
    const next = await apiCardFreeze(cardId);
    applyCardStatus(cardId, next);
    return next;
  };

  // POST /api/client/cards/{id}/block. Server toggles { Active | Frozen } ↔
  // Blocked. Unblock always lands on Active by design.
  const blockCard = async (cardId) => {
    const next = await apiCardBlock(cardId);
    applyCardStatus(cardId, next);
    return next;
  };

  // POST /api/client/cards/{id}/pin. Server validates the current PIN before
  // accepting the new one (so a stolen JWT alone can't lock the legitimate
  // user out). Returns the API response or throws ApiError.
  const setCardPin = async (cardId, currentPin, newPin) => {
    return apiCardSetPin(cardId, currentPin, newPin);
  };

  // POST /api/client/cards/{id}/limits. Server merges the partial body and
  // returns the merged limits — we mirror them locally so the UI sliders
  // stay in sync without a refetch.
  const setCardLimits = async (cardId, limits) => {
    const merged = await apiCardSetLimits(cardId, limits);
    if (merged && typeof merged === 'object') {
      setCardDataState(prev => prev.map(c => c.id === cardId
        ? { ...c, limits: { ...(c.limits || {}), ...merged } }
        : c
      ));
    }
    return merged;
  };

  // --- Auth ---

  const login = async (email, password) => {
    setAuthError(null);
    try {
      const matchedUser = await authLogin(email, password);
      if (!matchedUser) throw new Error('Login failed.');
      setCurrentUser(matchedUser);
      return matchedUser;
    } catch (apiError) {
      const errMsg = apiError?.message || 'Invalid email or password.';
      setAuthError(errMsg);
      throw new Error(errMsg);
    }
  };

  // Re-fetches GET /api/client/me and merges the server's view of the user
  // (name, KYC status, balances, account status) into currentUser. Called by
  // the Dashboard on every mount so visiting the dashboard always reflects
  // the latest database state. Skips impersonation sessions (those have no
  // client JWT — they're admin-driven).
  const refreshSession = async () => {
    if (currentUser?.impersonated) return null;
    try {
      const me = await authMe();
      if (me) {
        setCurrentUser(prev => prev ? { ...prev, ...me } : me);
        return me;
      }
      // Server says the session is gone — clear the local session too so the
      // user gets bounced to /login by the route guard.
      if (currentUser && !currentUser.impersonated) {
        setCurrentUser(null);
      }
      return null;
    } catch (_) {
      // Network hiccup — leave currentUser alone; UI will keep the cached view.
      return null;
    }
  };

  // Keep `refreshSession` reachable from effects without re-binding listeners
  // every render. Using a ref avoids tearing the polling interval / focus
  // listener down and rebuilding them on every state change.
  const refreshSessionRef = useRef(refreshSession);
  refreshSessionRef.current = refreshSession;

  // Live propagation for server-side changes the client can't trigger itself
  // — the canonical case is an admin toggling the per-client Trades flag while
  // the client is logged in. We:
  //   • poll /api/client/me every 20s for non-impersonated sessions
  //   • re-fetch immediately when the tab regains focus / becomes visible
  //   • mirror cross-tab updates by listening for storage events on the
  //     persisted currentUser key (fires in *other* tabs of the same browser)
  // Impersonation sessions are admin-driven and have no JWT, so we skip them.
  useEffect(() => {
    if (!currentUser || currentUser.impersonated) return undefined;

    let cancelled = false;
    const tick = () => {
      if (cancelled || document.hidden) return;
      refreshSessionRef.current?.();
    };

    const intervalId = setInterval(tick, 20000);

    const onFocus = () => { if (!cancelled) refreshSessionRef.current?.(); };
    const onVisibility = () => {
      if (!cancelled && !document.hidden) refreshSessionRef.current?.();
    };
    const onStorage = (event) => {
      if (cancelled) return;
      if (event.key !== 'chainiq_current_user' || !event.newValue) return;
      try {
        const next = JSON.parse(event.newValue);
        if (next && next.id === currentUser.id && !next.impersonated) {
          setCurrentUser((prev) => (prev ? { ...prev, ...next } : next));
        }
      } catch (_) { /* ignore malformed payloads */ }
    };

    window.addEventListener('focus', onFocus);
    window.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('storage', onStorage);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('storage', onStorage);
    };
  }, [currentUser?.id, currentUser?.impersonated]);

  const impersonateLead = (lead) => {
    if (!lead || !lead.id) {
      throw new Error('Invalid lead for impersonation.');
    }
    const leadName = lead.name || `${lead.firstName || ''} ${lead.lastName || ''}`.trim() || lead.email || 'Lead';
    const impersonatedUser = {
      id: lead.id,
      name: leadName,
      firstName: lead.firstName || '',
      lastName: lead.lastName || '',
      email: lead.email || '',
      phone: lead.phone || '',
      country: lead.country || '',
      countryCode: lead.countryCode || '',
      password: lead.clientPassword || '',
      status: lead.accountStatus || 'active',
      kycStatus: lead.kycStatus || 'Not Submitted',
      kycDocuments: Array.isArray(lead.kycDocuments) ? lead.kycDocuments : [],
      kycNotes: lead.kycNotes || '',
      balances: lead.balances || {},
      balanceHistory: lead.balanceHistory || [],
      tradesEnabled: lead.tradesEnabled !== false,
      impersonated: true,
    };
    setCurrentUser(impersonatedUser);
    return impersonatedUser;
  };

  const logout = () => {
    clearClientToken();
    setCurrentUser(null);
    setUserSettingsState(prev => ({
      ...prev,
      name: prev.name || 'Guest',
      email: '',
    }));
  };

  // Sign out of *every* device for the current user. Calls the server-side
  // revocation endpoint (which bumps users.token_version → all outstanding
  // JWTs become invalid on their next request) and then runs the same local
  // teardown as logout(). Throws on backend failure so the UI can surface
  // the error and not strand the user.
  const logoutEverywhere = async () => {
    if (currentUser?.impersonated) {
      // Impersonation has no JWT and shouldn't touch the user's revocation
      // counter — silently fall back to a normal local logout.
      logout();
      return { ok: true, impersonated: true };
    }
    const result = await authLogoutEverywhere();
    logout();
    return result;
  };

  const register = async ({ name, email, password }) => {
    setAuthError(null);
    try {
      const newUser = await authRegister(name, email, password);
      if (!newUser) throw new Error('Registration failed.');
      setCurrentUser(newUser);
      return newUser;
    } catch (apiError) {
      const errMsg = apiError?.message || 'Could not create account.';
      setAuthError(errMsg);
      throw new Error(errMsg);
    }
  };

  // Change current user's password
  const changePassword = async (currentPwd, newPwd) => {
    if (!currentUser) throw new Error('Not logged in.');
    const storedRaw = localStorage.getItem('chainiq_simulated_users');
    const localUsers = storedRaw ? JSON.parse(storedRaw) : simulatedUsersState;
    const localUser = localUsers.find(u => u.id === currentUser.id);
    const storedPwd = localUser?.password ?? currentUser.password;
    if (storedPwd && storedPwd !== currentPwd) {
      throw new Error('Current password is incorrect.');
    }
    const updated = { ...currentUser, password: newPwd, passwordLastChanged: new Date().toISOString() };
    await changeAccountPassword(currentUser.id, currentPwd, newPwd);
    setCurrentUser(updated);
    setSimulatedUsersState(prev => prev.map(u => u.id === currentUser.id ? { ...u, password: newPwd, passwordLastChanged: updated.passwordLastChanged } : u));
  };

  // Update current user profile fields
  const updateCurrentUser = (updates) => {
    if (!currentUser) return;
    const updated = { ...currentUser, ...updates };
    setCurrentUser(updated);
    setSimulatedUsersState(prev => prev.map(u => u.id === currentUser.id ? { ...u, ...updates } : u));
    setUserSettingsState(prev => ({
      ...prev,
      ...(updates.name ? { name: updates.name } : {}),
      ...(updates.email ? { email: updates.email } : {}),
    }));
  };

  const submitKycDocuments = async (newDocs, nextStatus = 'Pending') => {
    if (!currentUser?.id) throw new Error('Not logged in.');

    // Real authenticated client → POST /api/client/kyc (multipart). The
    // server is the source of truth for both the document list and the
    // user's kyc_status, so after a successful upload we re-fetch /me to
    // mirror that into currentUser. If the user picked an unsupported doc
    // type ("Other"), the wrapper returns it in `skipped` and we surface
    // a non-fatal warning to the caller.
    if (readClientToken()) {
      const result = await apiSubmitKyc(newDocs);

      // Re-pull the canonical user (kyc_status now 'Under Review') and the
      // server-truth document index so the modal shows what's actually on
      // file — no localStorage cache needed.
      const [hydrated, statusPayload] = await Promise.all([
        authMe(),
        apiGetKycStatus().catch(() => null),
      ]);
      // Pretty-print server kinds for the modal's "Submitted documents" list.
      const KIND_LABEL = {
        ID_FRONT: 'Identity Document (Front)',
        ID_BACK:  'Identity Document (Back)',
        SELFIE:   'Selfie with ID',
        POA:      'Proof of Address',
      };
      const docs = (statusPayload && Array.isArray(statusPayload.documents))
        ? statusPayload.documents.map(d => ({
            id: d.id,
            name: KIND_LABEL[d.kind] || d.kind,   // modal shows .name as the row title
            type: 'image/*',                       // forces the 🖼️ icon path
            docType: KIND_LABEL[d.kind] || d.kind, // shown as the subtitle
            kind: d.kind,                          // raw enum kept for any consumer that wants it
            uploadedAt: d.uploaded_at,
            decision: d.decision,
            reviewedAt: d.reviewed_at,
          }))
        : [];

      const next = hydrated
        ? { ...hydrated, kycDocuments: docs }
        : { ...currentUser, kycStatus: result.kyc_status || nextStatus, kycDocuments: docs };
      setCurrentUser(next);

      // Drop the legacy localStorage mirror — the backend is authoritative now.
      try { localStorage.removeItem(`chainiq_kyc_${currentUser.id}`); } catch (_) {}

      if (result.skipped && result.skipped.length) {
        const e = new Error(`Some files were skipped (server has no slot for: ${result.skipped.join(', ')}).`);
        e.code = 'partial_skip';
        e.uploaded = result.uploaded;
        // Non-fatal: throwing lets the modal show a toast, but the supported
        // files were still uploaded successfully.
        throw e;
      }
      return next;
    }

    // Lead-impersonation path (no JWT) — keep the legacy localStorage flow
    // so the admin "preview client portal as lead" UX still works.
    const existing = Array.isArray(currentUser.kycDocuments) ? currentUser.kycDocuments : [];
    const merged = [...existing, ...newDocs];
    const updated = { ...currentUser, kycDocuments: merged, kycStatus: nextStatus };
    setCurrentUser(updated);
    try {
      localStorage.setItem(`chainiq_kyc_${currentUser.id}`, JSON.stringify({ kycDocuments: merged, kycStatus: nextStatus, updatedAt: new Date().toISOString() }));
    } catch (e) {
      console.warn('Could not persist KYC locally:', e);
    }
    try {
      const apiMod = await import('../../api');
      if (apiMod && typeof apiMod.updateLead === 'function') {
        apiMod.updateLead(currentUser.id, { kycDocuments: merged, kycStatus: nextStatus }).catch(() => {});
      }
    } catch (_) {}
    return updated;
  };

  return (
    <DataContext.Provider value={{
      cryptoDataState,
      transactionDataState,
      cardDataState,
      notificationsDataState,
      userSettingsState,
      platformSettingsState,
      setPlatformSettingsState,
      isLoading,
      simulatedUsersState,
      currentUser,
      authError,
      login,
      logout,
      logoutEverywhere,
      register,
      refreshSession,
      sessionNotice,
      dismissSessionNotice,
      markAllNotificationsRead,
      impersonateLead,
      shuffleCards,
      reorderCardToTop,
      updateCardState,
      freezeCard,
      blockCard,
      setCardPin,
      setCardLimits,
      setUserSettingsState,
      topCardId,
      setTopCardId,
      changePassword,
      updateCurrentUser,
      submitKycDocuments,
      shuffleMode,
    }}>
      {children}
    </DataContext.Provider>
  );
};
