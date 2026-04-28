/* ============================================================================
 * src/api.js — Client-portal data layer.
 * ----------------------------------------------------------------------------
 * Talks to the real PHP backend at /api/client/* for everything that has a
 * backend equivalent (auth, balances, transactions, cards, notifications,
 * KYC). Anything without a backend yet (crypto market prices, platform
 * branding, per-user settings) returns app defaults or empty shapes —
 * NEVER mock seed records.
 *
 * No DEMO_* constants. No fake leads, no fake cards, no fake transactions.
 * ==========================================================================*/

// ---------------------------------------------------------------------------
// Local helpers
// ---------------------------------------------------------------------------

const safeStorage = {
  get(key) {
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  },
  set(key, value) {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {}
  },
};

// Resolve immediately — kept async so call sites can `await` without churn.
const ok = (value) => Promise.resolve(value);

// ---------------------------------------------------------------------------
// Asset display metadata (NOT mock data — this is the static lookup that
// converts a backend ticker code into UI-ready name/icon/decimals).
// ---------------------------------------------------------------------------

const ASSET_INFO = {
  BTC:  { name: 'Bitcoin',      decimals: 8, displayDp: 4, icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/btc.png'  },
  ETH:  { name: 'Ethereum',     decimals: 9, displayDp: 4, icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/eth.png'  },
  USDT: { name: 'Tether',       decimals: 2, displayDp: 2, icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/usdt.png' },
  USDC: { name: 'USD Coin',     decimals: 2, displayDp: 2, icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/usdc.png' },
  BNB:  { name: 'Binance Coin', decimals: 8, displayDp: 4, icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/bnb.png'  },
  SOL:  { name: 'Solana',       decimals: 9, displayDp: 4, icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/sol.png'  },
  USD:  { name: 'US Dollar',    decimals: 2, displayDp: 2, icon: '' },
};

// ---------------------------------------------------------------------------
// App defaults (NOT mock data — this is the actual app's bootstrap config:
// brand name, theme colours, supported card tiers). Persisted overrides from
// the SuperAdmin "Platform Settings" tab are merged on top in getPlatformSettings.
// ---------------------------------------------------------------------------

const PLATFORM_DEFAULTS = {
  platformName: 'Chain-IQ',
  platformAbbreviation: 'CIQ',
  platformYear: '2025',
  heroHeader: 'The next-gen\ncrypto wallet.\nPowered by insights.',
  heroStatement: 'Real-time market analytics, DeFi tools, and seamless cross-chain swaps in one non-custodial wallet.',
  primaryColor: '#F0B90B',
  accentColor: '#F0B90B',
  buttonColor: '#F0B90B',
  backgroundColor: '#0a0a0f',
  textColor: '#F9FAFB',
  cardBrandName: 'Chain-IQ',
  cardTypes: {
    platinum: { name: 'Platinum' },
    gold:     { name: 'Gold' },
    premium:  { name: 'Premium' },
    virtual:  { name: 'Virtual' },
    silver:   { name: 'Silver' },
  },
};

// ---------------------------------------------------------------------------
// Crypto market prices — static seed list. Prices start at 0 and are
// replaced within 20 seconds by the live CoinGecko feed in DataContext.js.
// Balances start at 0 and are merged from currentUser.balances once the
// user is authenticated. The id / ticker keys must match COINGECKO_IDS in
// DataContext.js so the live-price effect can find and update each entry.
// ---------------------------------------------------------------------------
const CRYPTO_SEED = [
  { id: 'asset-btc',   asset: 'Bitcoin',      ticker: 'BTC',  icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/btc.png'   },
  { id: 'asset-eth',   asset: 'Ethereum',      ticker: 'ETH',  icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/eth.png'   },
  { id: 'asset-bnb',   asset: 'Binance Coin',  ticker: 'BNB',  icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/bnb.png'   },
  { id: 'asset-sol',   asset: 'Solana',        ticker: 'SOL',  icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/sol.png'   },
  { id: 'asset-xrp',   asset: 'XRP',           ticker: 'XRP',  icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/xrp.png'   },
  { id: 'asset-ada',   asset: 'Cardano',       ticker: 'ADA',  icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/ada.png'   },
  { id: 'asset-doge',  asset: 'Dogecoin',      ticker: 'DOGE', icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/doge.png'  },
  { id: 'asset-avax',  asset: 'Avalanche',     ticker: 'AVAX', icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/avax.png'  },
  { id: 'asset-dot',   asset: 'Polkadot',      ticker: 'DOT',  icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/dot.png'   },
  { id: 'asset-link',  asset: 'Chainlink',     ticker: 'LINK', icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/link.png'  },
  { id: 'asset-matic', asset: 'Polygon',       ticker: 'MATIC',icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/matic.png' },
  { id: 'asset-ltc',   asset: 'Litecoin',      ticker: 'LTC',  icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/ltc.png'   },
  { id: 'asset-usdt',  asset: 'Tether',        ticker: 'USDT', icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/usdt.png'  },
  { id: 'asset-usdc',  asset: 'USD Coin',      ticker: 'USDC', icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/usdc.png'  },
  { id: 'asset-uni',   asset: 'Uniswap',       ticker: 'UNI',  icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/uni.png'   },
  { id: 'asset-atom',  asset: 'Cosmos',        ticker: 'ATOM', icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/atom.png'  },
  { id: 'asset-trx',   asset: 'TRON',          ticker: 'TRX',  icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/trx.png'   },
  { id: 'asset-shib',  asset: 'Shiba Inu',     ticker: 'SHIB', icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/shib.png'  },
  { id: 'asset-ton',   asset: 'Toncoin',       ticker: 'TON',  icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/ton.png'   },
  { id: 'asset-bch',   asset: 'Bitcoin Cash',  ticker: 'BCH',  icon: 'https://raw.githubusercontent.com/atomiclabs/cryptocurrency-icons/master/128/color/bch.png'   },
];

export const getCryptoData = () => ok(
  CRYPTO_SEED.map(a => ({ ...a, price: 0, change: 0, balance: 0 }))
);

// ---------------------------------------------------------------------------
// Transaction asset / amount mapping
// ---------------------------------------------------------------------------
//
// The backend stores transactions with:
//   - `asset`        — short ticker code (e.g. "BTC", "ETH", "USDT")
//   - `amount_minor` — signed integer in the asset's smallest unit
//                      (positive = inflow, negative = outflow)
// The UI iterates over a much richer shape (display name, icon URL, formatted
// signed amount, JS Date). This table is the single boundary that converts
// between the two.

const formatTxAmount = (amountMinor, assetCode) => {
  const info = ASSET_INFO[assetCode] || { decimals: 2, displayDp: 2 };
  const sign  = amountMinor < 0 ? '-' : '+';
  const abs   = Math.abs(amountMinor);
  const value = abs / Math.pow(10, info.decimals);
  const formatted = value.toLocaleString(undefined, {
    minimumFractionDigits: info.displayDp,
    maximumFractionDigits: info.displayDp,
  });
  return `${sign}${formatted} ${assetCode}`;
};

const mapBackendTransaction = (row) => {
  const assetCode = (row.asset || '').toUpperCase();
  const info      = ASSET_INFO[assetCode] || { name: assetCode, icon: '' };
  return {
    id:          row.id,
    type:        row.type,
    asset:       info.name,
    assetCode,
    icon:        info.icon,
    amount:      formatTxAmount(row.amount_minor, assetCode),
    amountMinor: row.amount_minor,
    fee:         '—',
    description: row.description || '',
    status:      row.status,
    date:        new Date(row.created_at),
    createdAt:   row.created_at,
  };
};

// Returns the most-recent 100 backend transactions for the authenticated
// client (or [] if no token). The legacy `userId` argument is accepted but
// ignored — the JWT scopes the query server-side.
export const getTransactionData = async (_legacyUserId = '') => {
  if (!readClientToken()) return [];
  const data = await apiFetch('/api/client/transactions?limit=100', { auth: true });
  return Array.isArray(data?.transactions)
    ? data.transactions.map(mapBackendTransaction)
    : [];
};

// GET /api/client/transactions with server-side pagination + filters.
// Returns: { transactions, total, limit, offset, hasMore }
export const getTransactionsPage = async ({ limit = 20, offset = 0, type = '', asset = '' } = {}) => {
  if (!readClientToken()) {
    return { transactions: [], total: 0, limit, offset, hasMore: false };
  }
  const qs = new URLSearchParams();
  qs.set('limit',  String(limit));
  qs.set('offset', String(offset));
  if (type)  qs.set('type',  type);
  if (asset) qs.set('asset', asset);
  const data = await apiFetch(`/api/client/transactions?${qs.toString()}`, { auth: true });
  return {
    transactions: Array.isArray(data?.transactions) ? data.transactions.map(mapBackendTransaction) : [],
    total:        Number.isFinite(data?.total)  ? data.total  : 0,
    limit:        Number.isFinite(data?.limit)  ? data.limit  : limit,
    offset:       Number.isFinite(data?.offset) ? data.offset : offset,
    hasMore:      !!data?.has_more,
  };
};

// ---------------------------------------------------------------------------
// Card mapping
// ---------------------------------------------------------------------------
//
// The backend `cards` table stores only non-sensitive metadata (id, type,
// status, issued_at, issued_by). PAN/CVV/expiry are never persisted. We
// synthesize the display-only fields here, deterministically, so the UI
// can render an Apple-Wallet-style card face. Nothing here is real card
// data — it's a placeholder surface until a real card-issuer integration
// is wired in.

const CARD_TYPE_BRAND = {
  Platinum: { brand: 'visa',       binPrefix: '4539' },
  Gold:     { brand: 'mastercard', binPrefix: '5325' },
  Premium:  { brand: 'virtual',    binPrefix: '4716' },
};

const hashString = (s) => {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const buildDisplayCardNumber = (id, binPrefix) => {
  const h1 = hashString(id).toString().padStart(10, '0').slice(-6);
  const h2 = hashString(`${id}::salt`).toString().padStart(10, '0').slice(-6);
  return `${binPrefix}${h1}${h2}`;
};

const buildDisplayExpiry = (issuedAtIso) => {
  const issued = new Date(issuedAtIso);
  if (isNaN(issued.getTime())) return '12/29';
  const exp = new Date(issued);
  exp.setUTCFullYear(exp.getUTCFullYear() + 4);
  const mm = String(exp.getUTCMonth() + 1).padStart(2, '0');
  const yy = String(exp.getUTCFullYear()).slice(-2);
  return `${mm}/${yy}`;
};

const mapBackendCard = (row, ctx = {}) => {
  const typeKey = row.type || 'Premium';
  const brand   = CARD_TYPE_BRAND[typeKey] || CARD_TYPE_BRAND.Premium;
  const number  = buildDisplayCardNumber(row.id, brand.binPrefix);
  const expiry  = buildDisplayExpiry(row.issued_at);
  const lower   = String(row.status || 'Active').toLowerCase();
  return {
    id:                 row.id,
    userId:             undefined,
    cardholderName:     ctx.userName || 'Card Holder',
    cardNumber:         number,
    expiry,
    expiryDate:         expiry,
    cvv:                '***',
    type:               typeKey.toLowerCase(),
    balance:            Number(ctx.cardBalance) || 0,
    status:             lower,
    isBlocked:          lower === 'blocked',
    isFrozen:           lower === 'frozen',
    physicalCardStatus: brand.brand,
    issuedAt:           row.issued_at,
    // Backend stores limits as a JSON object on the cards row. Default to the
    // platform's recommended caps when nothing has been set yet so the UI's
    // sliders/preview render meaningful numbers on first open.
    limits: row.limits && typeof row.limits === 'object' ? {
      dailySpending:     Number(row.limits.dailySpending     ?? 1000),
      monthlySpending:   Number(row.limits.monthlySpending   ?? 5000),
      singleTransaction: Number(row.limits.singleTransaction ?? 500),
      atmWithdrawal:     Number(row.limits.atmWithdrawal     ?? 300),
      onlinePurchases:   Number(row.limits.onlinePurchases   ?? 2000),
      international:     Number(row.limits.international     ?? 1000),
    } : {
      dailySpending: 1000, monthlySpending: 5000, singleTransaction: 500,
      atmWithdrawal: 300,  onlinePurchases: 2000, international: 1000,
    },
  };
};

// Returns the authenticated client's cards mapped to UI shape, or [] if no
// token. The legacy `userId` argument is accepted but ignored — the JWT
// scopes the query server-side. `ctx` carries cardholder name + USD card
// balance (DataContext re-runs this once the user is hydrated).
export const getCardData = async (_legacyUserId = '', ctx = {}) => {
  if (!readClientToken()) return [];
  const data = await apiFetch('/api/client/cards', { auth: true });
  return Array.isArray(data?.cards)
    ? data.cards.map((row) => mapBackendCard(row, ctx))
    : [];
};

// Toggle a card between Active ↔ Frozen. Throws ApiError on 401/403/404/409.
export const cardFreeze = async (cardId) => {
  const data = await apiFetch(`/api/client/cards/${encodeURIComponent(cardId)}/freeze`, {
    method: 'POST',
    auth: true,
  });
  return data?.status;
};

// Toggle a card between { Active | Frozen } ↔ Blocked. Unblock lands on Active.
export const cardBlock = async (cardId) => {
  const data = await apiFetch(`/api/client/cards/${encodeURIComponent(cardId)}/block`, {
    method: 'POST',
    auth: true,
  });
  return data?.status;
};

// POST /api/client/cards/{id}/pin — rotate the card PIN. Server requires the
// current PIN as proof of possession plus a 4-6 digit new PIN.
export const cardSetPin = async (cardId, currentPin, newPin) => {
  return apiFetch(`/api/client/cards/${encodeURIComponent(cardId)}/pin`, {
    method: 'POST',
    auth: true,
    body: { current_pin: currentPin, new_pin: newPin },
  });
};

// POST /api/client/cards/{id}/limits — update spending limits. Server merges
// the partial body into the stored JSON; missing keys keep their value.
// Returns the merged limits object so the caller can mirror local state.
export const cardSetLimits = async (cardId, limits) => {
  const data = await apiFetch(`/api/client/cards/${encodeURIComponent(cardId)}/limits`, {
    method: 'POST',
    auth: true,
    body: limits,
  });
  return data?.limits;
};

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

const mapBackendNotification = (row) => ({
  id:        row.id,
  kind:      row.kind || 'info',
  message:   row.message,
  read:      row.read_at !== null && row.read_at !== undefined,
  readAt:    row.read_at || null,
  timestamp: row.created_at,
});

export const getNotifications = async () => {
  if (!readClientToken()) return [];
  const data = await apiFetch('/api/client/notifications', { auth: true });
  return Array.isArray(data?.notifications)
    ? data.notifications.map(mapBackendNotification)
    : [];
};

// POST /api/client/notifications/read-all — idempotent.
export const markAllNotificationsRead = async () => {
  return apiFetch('/api/client/notifications/read-all', {
    method: 'POST',
    auth: true,
  });
};

// ---------------------------------------------------------------------------
// Platform settings + per-user settings (no backend yet — we return defaults
// and merge any locally-saved SuperAdmin overrides on top).
// ---------------------------------------------------------------------------

export const getPlatformSettings = () => {
  const overrides = safeStorage.get('chainiq_platform_settings') || {};
  return ok({ ...PLATFORM_DEFAULTS, ...overrides });
};

export const getUserSettings = (userId) => {
  if (!userId) return Promise.reject(new Error('User ID is required for user settings.'));
  return ok({
    userId,
    name: '',
    email: '',
    currency: 'USD',
    timezone: typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC',
    showCardBalance: true,
    onlineStatus: true,
    priceAlertEnabled: false,
    priceAlertAsset: null,
    priceAlertLastPrice: 0,
  });
};

// ---------------------------------------------------------------------------
// Lead lookup — the `leads` table is admin-only data, but the impersonation
// handoff happens on the *client* SPA (the admin clicks "Enter Lead Account"
// which redirects to /login?impersonateLeadId=...). At that moment the
// admin's bearer token is still in localStorage, so we can hit the admin
// backend directly to fetch the real, fresh lead row. Returns the camelCase
// shape the rest of the client app expects, or null if the token is missing
// (the LoginPage falls back to its sessionStorage stash in that case).
// ---------------------------------------------------------------------------

const ADMIN_TOKEN_KEY = 'chainiq_admin_token';

const readAdminToken = () => {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(ADMIN_TOKEN_KEY) || null;
  } catch (_) {
    return null;
  }
};

// Converts a backend `balances` row (integers in minor / satoshi units)
// into the simple display-unit dict the React UI uses (keyed by lowercase
// ticker). Defined here so it can be used by both mapLeadRow and mapBackendUser.
const mapBackendBalances = (row) => {
  if (!row || typeof row !== 'object') return {};
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return {
    usd:          num(row.fiat_minor) / 100,
    btc:          num(row.btc_sat)    / 1e8,
    eth:          num(row.eth_wei_e9) / 1e9,
    usdt:         num(row.usdt_minor) / 100,
    cardUsd:      num(row.card_minor) / 100,
    fiatCurrency: row.fiat_currency || 'USD',
    updatedAt:    row.updated_at || null,
  };
};

const mapLeadRow = (l) => {
  if (!l) return null;
  const first = l.first_name || '';
  const last  = l.last_name  || '';
  return {
    id:                l.id,
    firstName:         first,
    lastName:          last,
    name:              `${first} ${last}`.trim(),
    email:             l.email || '',
    phone:             l.phone || '',
    country:           l.country || '',
    countryCode:       l.country_code || '',
    stage:             l.stage || '',
    funnel:            l.funnel || '',
    affiliate:         l.affiliate || '',
    clientPassword:    l.client_password || '',
    tradesEnabled:     l.trades_enabled !== false,
    assignedToOffice:  l.assigned_office_id || null,
    assignedToTeam:    l.assigned_team_id   || null,
    assignedToAgent:   l.assigned_agent_id  || null,
    assignedAgentName: l.assigned_agent_name || null,
    registeredDate:    l.registered_date || '',
    createdAt:         l.created_at || null,
    updatedAt:         l.updated_at || null,
    // Map the backend `balance` (minor-unit integers) to display-unit floats
    // so the client-portal polling loop can update the UI without a page refresh.
    balances:          mapBackendBalances(l.balance || null),
  };
};

export const getLead = async (leadId) => {
  if (!leadId) return null;
  const token = readAdminToken();
  if (!token) return null;
  try {
    const res = await fetch(`/api/admin/leads/${encodeURIComponent(leadId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const body = await res.json();
    return mapLeadRow(body.lead);
  } catch (_) {
    return null;
  }
};

export const getLeadByEmail   = (_email)         => ok(null);
export const getSimulatedUsers = ()              => ok([]);

// ---------------------------------------------------------------------------
// Auth (real backend: PHP API at /api/client/*)
// ---------------------------------------------------------------------------

export const CLIENT_TOKEN_KEY = 'chainiq_client_token';

export const readClientToken = () => {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(CLIENT_TOKEN_KEY);
  } catch (_) {
    return null;
  }
};

const writeClientToken = (token) => {
  try {
    if (typeof localStorage === 'undefined') return;
    if (token) localStorage.setItem(CLIENT_TOKEN_KEY, token);
    else localStorage.removeItem(CLIENT_TOKEN_KEY);
  } catch (_) {}
};

export const clearClientToken = () => writeClientToken(null);

// ---- session-expired subscription -----------------------------------------
const sessionExpiredListeners = new Set();

export const onSessionExpired = (cb) => {
  if (typeof cb !== 'function') return () => {};
  sessionExpiredListeners.add(cb);
  return () => sessionExpiredListeners.delete(cb);
};

const emitSessionExpired = (reason) => {
  sessionExpiredListeners.forEach((cb) => {
    try { cb(reason); } catch (_) {}
  });
};


const mapBackendUser = (raw, rawBalances = null) => {
  if (!raw || typeof raw !== 'object') return null;
  return {
    id:        raw.id,
    name:      raw.name || (raw.email ? raw.email.split('@')[0] : 'Account'),
    email:     raw.email || '',
    phone:     raw.phone || '',
    country:   raw.country || '',
    status:    (raw.status || 'Active').toLowerCase(),
    kycStatus: raw.kyc_status || raw.kycStatus || 'Not Submitted',
    balances:  mapBackendBalances(rawBalances),
    tradesEnabled: raw.trades_enabled !== false && raw.tradesEnabled !== false,
    registeredDate: (raw.created_at || '').slice(0, 10),
  };
};

const apiFetch = async (path, { method = 'GET', body, auth = false } = {}) => {
  const headers = { 'Accept': 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) {
    const token = readClientToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
  }

  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (networkErr) {
    throw new Error('Cannot reach the server. Please try again in a moment.');
  }

  let data = null;
  const text = await res.text();
  if (text) {
    try { data = JSON.parse(text); } catch (_) { data = null; }
  }

  if (!res.ok) {
    if (auth && (res.status === 401 || res.status === 403) && readClientToken()) {
      const reason = res.status === 403 ? 'disabled' : 'expired';
      clearClientToken();
      emitSessionExpired(reason);
    }

    const msg = (data && (data.message || data.error)) || `Request failed (${res.status}).`;
    const err = new Error(msg);
    err.status = res.status;
    err.code = data && data.error;
    throw err;
  }

  return data;
};

// POST /api/client/logout-everywhere — server-side revocation (bumps
// token_version, instantly invalidating every JWT for this user).
export const authLogoutEverywhere = async () => {
  const data = await apiFetch('/api/client/logout-everywhere', {
    method: 'POST',
    auth: true,
  });
  clearClientToken();
  return data;
};

export const authMe = async () => {
  if (!readClientToken()) return null;
  try {
    const data = await apiFetch('/api/client/me', { auth: true });
    return mapBackendUser(data?.user, data?.balances || null);
  } catch (err) {
    if (err.status === 401 || err.status === 403) return null;
    throw err;
  }
};

export const authLogin = async (email, password) => {
  const data = await apiFetch('/api/client/login', {
    method: 'POST',
    body: { email, password },
  });
  if (data?.token) writeClientToken(data.token);
  const hydrated = await authMe();
  return hydrated || mapBackendUser(data?.user);
};

export const authRegister = async (name, email, password) => {
  const data = await apiFetch('/api/client/register', {
    method: 'POST',
    body: { name, email, password },
  });
  if (data?.token) writeClientToken(data.token);
  const hydrated = await authMe();
  return hydrated || mapBackendUser(data?.user);
};

export const changeAccountPassword = (_userId, _currentPassword, _newPassword) =>
  ok({ success: true });

// ---------------------------------------------------------------------------
// KYC: real backend bridge
// ---------------------------------------------------------------------------

const KYC_FIELD_FOR = (docType, side) => {
  const t = (docType || '').toLowerCase();
  if (t === 'passport')                                         return 'id_front';
  if (t === 'national id')         return side === 'back' ? 'id_back' : 'id_front';
  if (t === 'driver license')      return side === 'back' ? 'id_back' : 'id_front';
  if (t === 'proof of address')                                 return 'poa';
  if (t === 'selfie with id')                                   return 'selfie';
  return null;
};

const dataUrlToBlob = (dataUrl) => {
  const [meta, b64] = String(dataUrl || '').split(',');
  const mime = (meta.match(/data:(.*?);base64/) || [])[1] || 'application/octet-stream';
  const bin  = atob(b64 || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
};

// POST /api/client/kyc — multipart upload of one or more documents.
// `docs` is the modal's pending[] array: { name, type, docType, side, dataUrl }
export const submitKyc = async (docs) => {
  const list = Array.isArray(docs) ? docs : [];
  if (!list.length) {
    const err = new Error('Please attach at least one document.');
    err.code = 'no_files';
    throw err;
  }

  const fd = new FormData();
  const usedFields = new Set();
  const skipped = [];

  for (const d of list) {
    const field = KYC_FIELD_FOR(d.docType, d.side);
    if (!field) {
      skipped.push(d.name || d.docType || 'document');
      continue;
    }
    if (usedFields.has(field)) fd.delete(field);
    usedFields.add(field);
    fd.append(field, dataUrlToBlob(d.dataUrl), d.name || `${field}.bin`);
  }

  if (![...fd.keys()].length) {
    const err = new Error(
      `No supported document types in your selection${skipped.length ? ` (skipped: ${skipped.join(', ')})` : ''}. ` +
      `Please upload Passport, National ID, Driver License, Selfie with ID, or Proof of Address.`
    );
    err.code = 'no_supported_files';
    throw err;
  }

  const headers = { 'Accept': 'application/json' };
  const token = readClientToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;

  let res;
  try {
    res = await fetch('/api/client/kyc', { method: 'POST', headers, body: fd });
  } catch (_) {
    throw new Error('Cannot reach the server. Please try again in a moment.');
  }

  let data = null;
  const text = await res.text();
  if (text) { try { data = JSON.parse(text); } catch (_) {} }

  if (!res.ok) {
    if ((res.status === 401 || res.status === 403) && token) {
      const reason = res.status === 403 ? 'disabled' : 'expired';
      clearClientToken();
      emitSessionExpired(reason);
    }
    const err = new Error((data && (data.message || data.error)) || `Upload failed (${res.status}).`);
    err.status = res.status;
    err.code = data && data.error;
    throw err;
  }

  return { ...data, skipped };
};

// GET /api/client/kyc — current status + sanitised document index.
export const getKycStatus = async () => {
  return apiFetch('/api/client/kyc', { auth: true });
};

// ---------------------------------------------------------------------------
// Mutations (no-op stubs — there is no backend yet for these)
// ---------------------------------------------------------------------------

export const updateStaffUser   = (_userId, updates) => ok({ ...updates });
export const createCard        = (cardData)         => ok({ ...cardData, id: `card-${Date.now()}` });
export const updateCard        = (cardId, updates)  => ok({ id: cardId, ...updates });
export const deleteCard        = (_cardId)          => ok({ success: true });
export const updateTransaction = (txnId, updates)   => ok({ id: txnId, ...updates });

export const updateLead        = (leadId, updates)  => ok({ id: leadId, ...updates });

export const requestCard = (userId, cardDetails) =>
  ok({ id: `req-${Date.now()}`, userId, cardDetails, status: 'pending' });
export const deposit  = (userId, asset, amount, fee = '0') =>
  ok({ id: `dep-${Date.now()}`, userId, asset, amount, fee, status: 'Completed' });
export const withdraw = (userId, asset, amount, address, fee = '0') =>
  ok({ id: `wd-${Date.now()}`, userId, asset, amount, address, fee, status: 'Pending' });

export const updateUserSettings = (userId, settings) => ok({ userId, ...settings });
