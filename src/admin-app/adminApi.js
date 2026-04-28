/**
 * adminApi.js — Admin JWT session helpers + API client
 *
 * All admin auth state is stored in localStorage under two keys:
 *   chainiq_admin_token   — raw Bearer token
 *   chainiq_admin_profile — JSON-encoded admin object (for synchronous restore on mount)
 *
 * mapAdminToUser() converts the backend shape { office_id, team_id } to the
 * camelCase shape { officeId, teamId } that the CRM panels expect.
 */

const TOKEN_KEY   = 'chainiq_admin_token';
const PROFILE_KEY = 'chainiq_admin_profile';

// ---------------------------------------------------------------------------
// Storage helpers
// ---------------------------------------------------------------------------

export function getAdminToken() {
  try { return localStorage.getItem(TOKEN_KEY) || null; } catch { return null; }
}

function setAdminToken(token) {
  try { localStorage.setItem(TOKEN_KEY, token); } catch {}
}

export function clearAdminToken() {
  try { localStorage.removeItem(TOKEN_KEY); } catch {}
}

export function getStoredAdminProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function setStoredAdminProfile(admin) {
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify(admin)); } catch {}
}

export function clearAdminSession() {
  clearAdminToken();
  try { localStorage.removeItem(PROFILE_KEY); } catch {}
}

// ---------------------------------------------------------------------------
// Shape conversion
// ---------------------------------------------------------------------------

/**
 * Maps the backend admin object (snake_case) to the frontend user shape
 * (camelCase) that RolePage / panels expect inside data.users.
 */
export function mapAdminToUser(admin) {
  return {
    id:          admin.id,
    name:        admin.name,
    email:       admin.email,
    role:        admin.role,
    officeId:    admin.office_id  ?? null,
    teamId:      admin.team_id    ?? null,
    status:      admin.status     ?? 'Active',
    isLoggedIn:  true,
    lastLoginAt: admin.last_login_at ?? null,
    // password is never stored on the client for real admins — the JWT is the credential
    password:    null,
  };
}

// ---------------------------------------------------------------------------
// Network calls
// ---------------------------------------------------------------------------

/**
 * POST /api/admin/login
 * Stores the token + profile in localStorage on success.
 * Throws an Error with a human-readable message on failure.
 */
export async function adminLogin(email, password) {
  const res = await fetch('/api/admin/login', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ email, password }),
  });
  const body = await res.json();
  if (!res.ok) {
    throw new Error(body.message || 'Login failed. Please try again.');
  }
  setAdminToken(body.token);
  setStoredAdminProfile(body.admin);
  return body.admin;    // raw backend shape { id, name, email, role, office_id, team_id, … }
}

/**
 * POST /api/admin/logout
 * Best-effort: tells the backend to clear its admin cookie pair, then wipes
 * the locally-cached token + profile no matter what (so the UI is logged
 * out even if the network call fails).
 */
export async function adminLogout() {
  const token = getAdminToken();
  try {
    await fetch('/api/admin/logout', {
      method:  'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  } catch (_) {
    /* offline / network blip — local clear below is what actually matters */
  }
  clearAdminSession();
}

/**
 * GET /api/admin/me
 * Validates the stored token and returns a fresh admin profile.
 * Throws if the token is missing, expired, or the account is disabled.
 */
export async function fetchAdminMe() {
  const token = getAdminToken();
  if (!token) throw new Error('no_token');
  const res = await fetch('/api/admin/me', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  if (!res.ok) {
    clearAdminSession();
    throw new Error(body.message || 'Session expired. Please log in again.');
  }
  setStoredAdminProfile(body.admin);
  return body.admin;
}

// ---------------------------------------------------------------------------
// Generic authenticated fetch
// ---------------------------------------------------------------------------

/**
 * Internal helper: every admin API call funnels through here so we get
 * uniform Bearer-token handling and uniform error messaging. JSON-only.
 *
 * Throws Error with .status (HTTP code) and .code (server `error` slug) so
 * callers can distinguish 401 vs 409 vs network failure.
 */
async function adminFetch(path, { method = 'GET', body } = {}) {
  const token = getAdminToken();
  if (!token) {
    const err = new Error('Not signed in.');
    err.status = 401;
    err.code   = 'unauthorized';
    throw err;
  }
  const init = {
    method,
    headers: { Authorization: `Bearer ${token}` },
  };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(path, init);
  let payload = {};
  try { payload = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const err = new Error(payload.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.code   = payload.error || 'request_failed';
    throw err;
  }
  return payload;
}

// ---------------------------------------------------------------------------
// Shape mappers — backend (snake_case) → frontend (camelCase)
// ---------------------------------------------------------------------------

function mapOfficeRow(o) {
  return {
    id:          o.id,
    name:        o.name,
    managerId:   o.manager_id ?? null,
    managerName: o.manager_name ?? null,
    teamCount:   o.team_count ?? 0,
    agentCount:  o.agent_count ?? 0,
    leadCount:   o.lead_count ?? 0,
    createdAt:   o.created_at ?? null,
  };
}

function mapTeamRow(t) {
  return {
    id:         t.id,
    name:       t.name,
    officeId:   t.office_id,
    leaderId:   t.leader_id ?? null,
    leaderName: t.leader_name ?? null,
    maxSize:    t.max_size ?? 10,
    agentCount: t.agent_count ?? 0,
    leadCount:  t.lead_count ?? 0,
    createdAt:  t.created_at ?? null,
  };
}

function mapStaffRow(s) {
  return {
    id:          s.id,
    name:        s.name,
    email:       s.email,
    role:        s.role,
    officeId:    s.office_id ?? null,
    officeName:  s.office_name ?? null,
    teamId:      s.team_id ?? null,
    teamName:    s.team_name ?? null,
    status:      s.status,
    lastLoginAt: s.last_login_at ?? null,
    createdAt:   s.created_at ?? null,
    leadCount:   s.lead_count ?? 0,
    // Frontend convenience: panels render `isLoggedIn` as a coloured dot.
    // Real admins are "logged in" only inside their own browser session, so
    // this is always false from a remote-list perspective.
    isLoggedIn:  false,
    // Real admin passwords live only on the server. The CRM panels expect a
    // string field — populate with a placeholder so they render without a
    // leak risk.
    password:    '••••••••',
  };
}

// ---------------------------------------------------------------------------
// Offices
// ---------------------------------------------------------------------------

export async function listOffices() {
  const { offices } = await adminFetch('/api/admin/offices');
  return (offices || []).map(mapOfficeRow);
}

export async function createOffice({ name, managerName, managerPassword, managerEmail }) {
  const body = { name };
  if (managerName)     body.manager_name     = managerName;
  if (managerPassword) body.manager_password = managerPassword;
  if (managerEmail)    body.manager_email    = managerEmail;
  const res = await adminFetch('/api/admin/offices', { method: 'POST', body });
  return {
    office:  mapOfficeRow(res.office),
    manager: res.manager ? mapStaffRow(res.manager) : null,
  };
}

export async function updateOffice(id, { name }) {
  const res = await adminFetch(`/api/admin/offices/${id}`, {
    method: 'PATCH',
    body: { name },
  });
  return mapOfficeRow(res.office);
}

export async function deleteOffice(id) {
  return adminFetch(`/api/admin/offices/${id}`, { method: 'DELETE' });
}

export async function assignOfficeManagerApi(officeId, managerId) {
  const res = await adminFetch(`/api/admin/offices/${officeId}/manager`, {
    method: 'POST',
    body: { manager_id: managerId },
  });
  return {
    office:  mapOfficeRow(res.office),
    manager: res.manager ? mapStaffRow(res.manager) : null,
  };
}

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

export async function listTeams() {
  const { teams } = await adminFetch('/api/admin/teams');
  return (teams || []).map(mapTeamRow);
}

export async function createTeam({ officeId, name, maxSize, leaderName, leaderPassword, leaderEmail }) {
  const body = { office_id: officeId, name };
  if (maxSize        != null) body.max_size        = Number(maxSize);
  if (leaderName)             body.leader_name     = leaderName;
  if (leaderPassword)         body.leader_password = leaderPassword;
  if (leaderEmail)            body.leader_email    = leaderEmail;
  const res = await adminFetch('/api/admin/teams', { method: 'POST', body });
  return {
    team:   mapTeamRow(res.team),
    leader: res.leader ? mapStaffRow(res.leader) : null,
  };
}

export async function updateTeam(id, { name, maxSize }) {
  const body = {};
  if (name    != null) body.name     = name;
  if (maxSize != null) body.max_size = Number(maxSize);
  const res = await adminFetch(`/api/admin/teams/${id}`, { method: 'PATCH', body });
  return mapTeamRow(res.team);
}

export async function deleteTeam(id) {
  return adminFetch(`/api/admin/teams/${id}`, { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Staff (admin accounts)
// ---------------------------------------------------------------------------

export async function listStaff() {
  const { staff } = await adminFetch('/api/admin/staff');
  return (staff || []).map(mapStaffRow);
}

export async function createAgentApi({ teamId, name, password, email }) {
  const body = { role: 'Agent', team_id: teamId, name, password };
  if (email) body.email = email;
  const res = await adminFetch('/api/admin/staff', { method: 'POST', body });
  return mapStaffRow(res.staff);
}

export async function updateStaffApi(id, { name, password, teamId }) {
  const body = {};
  if (name     != null) body.name     = name;
  if (password != null) body.password = password;
  if (teamId   != null) body.team_id  = teamId;
  const res = await adminFetch(`/api/admin/staff/${id}`, { method: 'PATCH', body });
  return mapStaffRow(res.staff);
}

export async function blockStaffApi(id, reason) {
  const body = reason ? { reason } : undefined;
  const res = await adminFetch(`/api/admin/staff/${id}/block`, { method: 'POST', body });
  return res.staff;
}

export async function unblockStaffApi(id) {
  const res = await adminFetch(`/api/admin/staff/${id}/unblock`, { method: 'POST' });
  return res.staff;
}

export async function deleteStaffApi(id) {
  const res = await adminFetch(`/api/admin/staff/${id}`, { method: 'DELETE' });
  return res.staff;
}

// ---------------------------------------------------------------------------
// Leads (CRM) — snake_case backend ↔ camelCase frontend
//
// The frontend lead shape pre-dates the backend by a long way; it carries
// extra display-only fields (name, assignedToOffice/Team/Agent, etc.). We
// translate both directions below so panels do not have to change.
// ---------------------------------------------------------------------------

function mapLeadRow(l) {
  if (!l) return null;
  const first = l.first_name || '';
  const last  = l.last_name  || '';
  return {
    id:                 l.id,
    firstName:          first,
    lastName:           last,
    name:               `${first} ${last}`.trim(),
    email:              l.email,
    phone:              l.phone || '',
    country:            l.country || '',
    countryCode:        l.country_code || '',
    stage:              l.stage,
    funnel:             l.funnel || '',
    affiliate:          l.affiliate || '',
    clientPassword:     l.client_password || '',
    tradesEnabled:      l.trades_enabled !== false,
    assignedToOffice:   l.assigned_office_id || null,
    assignedToTeam:     l.assigned_team_id   || null,
    assignedToAgent:    l.assigned_agent_id  || null,
    assignedAgentName:  l.assigned_agent_name || null,
    assignedBy:         l.assigned_by || null,
    lastCommentDate:    l.last_comment_date || '',
    registeredDate:     l.registered_date || '',
    deletedAt:          l.deleted_at || null,
    createdAt:          l.created_at,
    updatedAt:          l.updated_at,
    // Status + comment timelines, newest first.
    commentHistory:     (l.comment_history || []).map((c) => ({
      id:   c.id,
      text: c.text,
      by:   c.by_name,
      byId: c.by_admin_id,
      date: (c.created_at || '').slice(0, 10),
      createdAt: c.created_at,
    })),
    statusHistory:      (l.status_history || []).map((s) => ({
      id:     s.id,
      from:   s.from_stage,
      to:     s.to_stage,
      by:     s.by_admin_id,
      byName: s.by_name,
      at:     s.created_at,
    })),
  };
}

/**
 * Build the snake_case payload for a CREATE/UPDATE call. Only includes
 * keys the caller actually supplied — undefined fields are skipped so a
 * partial PATCH doesn't accidentally null out columns.
 */
function leadWritePayload(updates) {
  const map = {
    firstName:        'first_name',
    lastName:         'last_name',
    email:            'email',
    phone:            'phone',
    country:          'country',
    countryCode:      'country_code',
    stage:            'stage',
    funnel:           'funnel',
    affiliate:        'affiliate',
    clientPassword:   'client_password',
    tradesEnabled:    'trades_enabled',
    comment:          'comment',
  };
  const out = {};
  for (const [camel, snake] of Object.entries(map)) {
    if (updates[camel] !== undefined) out[snake] = updates[camel];
  }
  return out;
}

export async function listLeads({
  search, stage, officeId, teamId, agentId,
  unassignedLevel, includeDeleted,
  limit = 500, offset = 0,
} = {}) {
  const params = new URLSearchParams();
  params.set('limit',  String(limit));
  params.set('offset', String(offset));
  if (search)          params.set('search', search);
  if (stage)           params.set('stage', stage);
  if (officeId)        params.set('office_id', officeId);
  if (teamId)          params.set('team_id', teamId);
  if (agentId !== undefined && agentId !== null) params.set('agent_id', String(agentId));
  if (unassignedLevel) params.set('unassigned_level', unassignedLevel);
  if (includeDeleted)  params.set('include_deleted', includeDeleted === 'only' ? 'only' : '1');
  const res = await adminFetch(`/api/admin/leads?${params.toString()}`);
  return {
    leads:   (res.leads || []).map(mapLeadRow),
    total:   res.total ?? 0,
    limit:   res.limit ?? limit,
    offset:  res.offset ?? offset,
    hasMore: !!res.has_more,
  };
}

export async function createLeadApi(updates) {
  const body = leadWritePayload(updates);
  // Assignment fields go in too on create.
  if (updates.assignedToOffice !== undefined) body.assigned_office_id = updates.assignedToOffice;
  if (updates.assignedToTeam   !== undefined) body.assigned_team_id   = updates.assignedToTeam;
  if (updates.assignedToAgent  !== undefined) body.assigned_agent_id  = updates.assignedToAgent;
  const res = await adminFetch('/api/admin/leads', { method: 'POST', body });
  return mapLeadRow(res.lead);
}

export async function updateLeadApi(leadId, updates) {
  const body = leadWritePayload(updates);
  if (Object.keys(body).length === 0) {
    // Nothing to send — short-circuit so we don't 400 on the server.
    return null;
  }
  const res = await adminFetch(`/api/admin/leads/${leadId}`, { method: 'PATCH', body });
  return mapLeadRow(res.lead);
}

export async function assignLeadApi(leadId, { officeId, teamId, agentId } = {}) {
  const body = {};
  // Pass-through nulls to clear; only omit if undefined (= keep current).
  if (officeId !== undefined) body.assigned_office_id = officeId;
  if (teamId   !== undefined) body.assigned_team_id   = teamId;
  if (agentId  !== undefined) body.assigned_agent_id  = agentId;
  const res = await adminFetch(`/api/admin/leads/${leadId}/assign`, { method: 'POST', body });
  return mapLeadRow(res.lead);
}

export async function deleteLeadApi(leadId, { permanent = false } = {}) {
  const path = permanent
    ? `/api/admin/leads/${leadId}?permanent=1`
    : `/api/admin/leads/${leadId}`;
  return adminFetch(path, { method: 'DELETE' });
}

export async function restoreLeadApi(leadId) {
  const res = await adminFetch(`/api/admin/leads/${leadId}/restore`, { method: 'POST' });
  return mapLeadRow(res.lead);
}

export async function importLeadsApi(leads) {
  // Accept the frontend's camelCase shape and map fields the backend expects.
  const payload = leads.map((l) => ({
    first_name:         l.firstName || l.first_name || '',
    last_name:          l.lastName  || l.last_name  || '',
    email:              l.email,
    phone:              l.phone,
    country:            l.country,
    country_code:       l.countryCode || l.country_code,
    stage:              l.stage,
    funnel:             l.funnel,
    affiliate:          l.affiliate,
    client_password:    l.clientPassword || l.client_password,
    assigned_office_id: l.assignedToOffice ?? l.assigned_office_id ?? null,
    assigned_team_id:   l.assignedToTeam   ?? l.assigned_team_id   ?? null,
    assigned_agent_id:  l.assignedToAgent  ?? l.assigned_agent_id  ?? null,
  }));
  return adminFetch('/api/admin/leads/import', { method: 'POST', body: { leads: payload } });
}

export async function bulkAssignLeadsApi(leadIds, { officeId, teamId, agentId } = {}) {
  const body = { lead_ids: leadIds };
  if (officeId !== undefined) body.assigned_office_id = officeId;
  if (teamId   !== undefined) body.assigned_team_id   = teamId;
  if (agentId  !== undefined) body.assigned_agent_id  = agentId;
  return adminFetch('/api/admin/leads/assign-bulk', { method: 'POST', body });
}

// ---------------------------------------------------------------------------
// Real client users (the `users` table — distinct from CRM `leads`)
// ---------------------------------------------------------------------------

function mapClientUserRow(u) {
  if (!u) return null;
  return {
    id:         u.id,
    name:       u.name,
    email:      u.email,
    phone:      u.phone || '',
    country:    u.country || '',
    kycStatus:  u.kyc_status,
    status:     u.status,
    agentId:    u.agent_id ?? null,
    agentName:  u.agent_name ?? null,
    createdAt:  u.created_at,
    updatedAt:  u.updated_at,
    balances:   u.balances || null,
  };
}

/**
 * GET /api/admin/users — paginated, silo-scoped list of real client users.
 * Mainly used by the KYC review queue (filter by kyc_status='Under Review').
 */
export async function listClientUsers({
  search, kycStatus, status, agentId,
  limit = 50, offset = 0,
} = {}) {
  const params = new URLSearchParams();
  params.set('limit',  String(limit));
  params.set('offset', String(offset));
  if (search)    params.set('search',     search);
  if (kycStatus) params.set('kyc_status', kycStatus);
  if (status)    params.set('status',     status);
  if (agentId)   params.set('agent_id',   agentId);
  const res = await adminFetch(`/api/admin/users?${params.toString()}`);
  return {
    users:   (res.users || []).map(mapClientUserRow),
    total:   res.total ?? 0,
    limit:   res.limit ?? limit,
    offset:  res.offset ?? offset,
    hasMore: !!res.has_more,
  };
}

// ---------------------------------------------------------------------------
// KYC review (Super Admin + Office Manager)
// ---------------------------------------------------------------------------

const KYC_KIND_LABEL = {
  ID_FRONT: 'Identity Document (Front)',
  ID_BACK:  'Identity Document (Back)',
  SELFIE:   'Selfie with ID',
  POA:      'Proof of Address',
};

function mapKycDocRow(d) {
  return {
    id:         d.id,
    kind:       d.kind,                              // raw enum
    label:      KYC_KIND_LABEL[d.kind] || d.kind,    // pretty for the UI
    uploadedAt: d.uploaded_at,
    reviewedBy: d.reviewed_by ?? null,
    reviewedAt: d.reviewed_at ?? null,
    decision:   d.decision    ?? null,               // null | 'Approved' | 'Failed'
  };
}

/** GET /api/admin/users/{id}/kyc → user summary + every uploaded doc. */
export async function getUserKyc(userId) {
  const res = await adminFetch(`/api/admin/users/${userId}/kyc`);
  return {
    user:      res.user || null,                       // { id, name, email, kyc_status }
    documents: (res.documents || []).map(mapKycDocRow),
  };
}

/** POST /api/admin/users/{id}/kyc/approve — flips status to Approved. */
export async function approveUserKyc(userId, { note } = {}) {
  const body = note ? { note } : {};
  const res = await adminFetch(`/api/admin/users/${userId}/kyc/approve`, { method: 'POST', body });
  return res.user || null;
}

/** POST /api/admin/users/{id}/kyc/reject — flips status to Failed. */
export async function rejectUserKyc(userId, { reason } = {}) {
  const body = reason ? { reason } : {};
  const res = await adminFetch(`/api/admin/users/${userId}/kyc/reject`, { method: 'POST', body });
  return res.user || null;
}

/**
 * GET /api/admin/users/{id}/kyc/{docId}/file
 *
 * The endpoint streams binary, which a plain <img src> can't request with the
 * Bearer header. We fetch the file ourselves, wrap it in a Blob, and return an
 * object-URL the caller can drop straight into <img>/<a download>.
 *
 * The caller is responsible for revoking the URL when it's no longer needed
 * (URL.revokeObjectURL) — we surface it via the returned `revoke()` helper.
 */
/**
 * POST /api/admin/users/{userId}/balances
 *
 * Injects (or deducts) a balance delta for one asset on a user account.
 * amount_minor is a signed integer — positive credits, negative debits.
 * The backend writes the balances row, a ledger transaction, and an audit
 * entry atomically.
 *
 * asset        — 'USD' | 'BTC' | 'ETH' | 'USDT' | 'CARD'
 * amount_minor — signed integer in the asset's minor unit:
 *                 USD/USDT/CARD → cents (×100)
 *                 BTC           → satoshis (×1e8)
 *                 ETH           → gwei (×1e9)
 * type         — optional: 'Deposit'|'Withdraw'|'Adjustment'|…
 * description  — optional free-form note shown in the client ledger
 *
 * Returns { balances, transaction } on success.
 */
/**
 * POST /api/admin/users/{userId}/cards
 *
 * Issues a card to a user. Super Admin only.
 * type — 'Premium' | 'Gold' | 'Platinum'
 * pin  — 4-6 digit string stored hashed server-side
 * Returns { card: { id, type, status, issued_at, issued_by } }
 */
export async function issueCard(userId, { type, pin } = {}) {
  return adminFetch(`/api/admin/users/${userId}/cards`, {
    method: 'POST',
    body: { type, pin },
  });
}

/**
 * Admin card management — all operations are scoped to a user because
 * `cards.user_id` is unique (one card per user). The userId argument
 * therefore comes from the local card record's `userId` field.
 */

// GET /api/admin/users/{userId}/cards — full card detail (incl. parsed limits).
export async function adminGetUserCard(userId) {
  return adminFetch(`/api/admin/users/${userId}/cards`);
}

// POST /api/admin/users/{userId}/cards/freeze — toggles Active <-> Frozen.
// Returns { card_id, status } where status is the new value.
export async function adminFreezeCard(userId) {
  return adminFetch(`/api/admin/users/${userId}/cards/freeze`, { method: 'POST' });
}

// POST /api/admin/users/{userId}/cards/block — moves to Blocked. `reason`
// is recorded in the audit log. Server requires a non-empty reason.
export async function adminBlockCard(userId, reason) {
  return adminFetch(`/api/admin/users/${userId}/cards/block`, {
    method: 'POST',
    body: { reason },
  });
}

// POST /api/admin/users/{userId}/cards/unblock — Blocked -> Active.
export async function adminUnblockCard(userId) {
  return adminFetch(`/api/admin/users/${userId}/cards/unblock`, { method: 'POST' });
}

// POST /api/admin/users/{userId}/cards/revoke — DELETEs the card row entirely.
// Used by both "revoke" and "delete" UI actions; reason is required.
export async function adminRevokeCard(userId, reason) {
  return adminFetch(`/api/admin/users/${userId}/cards/revoke`, {
    method: 'POST',
    body: { reason },
  });
}

// POST /api/admin/users/{userId}/cards/pin — admin reset (no current_pin
// required, since admins are recovering for clients who forgot theirs).
// Server stores a bcrypt hash, so plaintext can never be retrieved later.
export async function adminSetCardPin(userId, newPin) {
  return adminFetch(`/api/admin/users/${userId}/cards/pin`, {
    method: 'POST',
    body: { new_pin: newPin },
  });
}

// GET /api/admin/users/{userId}/cards/pin-info — returns
// { has_pin, can_reveal: false }. We only show whether one is set; the
// hash is irreversible, so plaintext display is intentionally impossible.
export async function adminGetCardPinInfo(userId) {
  return adminFetch(`/api/admin/users/${userId}/cards/pin-info`);
}

// POST /api/admin/users/{userId}/cards/limits — server merges the partial
// body and returns the merged limits object.
export async function adminSetCardLimits(userId, limits) {
  return adminFetch(`/api/admin/users/${userId}/cards/limits`, {
    method: 'POST',
    body: { limits },
  });
}

export async function injectBalance(userId, { asset, amount_minor, type, description } = {}) {
  const body = { asset, amount_minor };
  if (type)        body.type        = type;
  if (description) body.description = description;
  return adminFetch(`/api/admin/users/${userId}/balances`, { method: 'POST', body });
}

export async function fetchKycFileObjectUrl(userId, docId) {
  const token = getAdminToken();
  if (!token) {
    const err = new Error('Not signed in.');
    err.status = 401; err.code = 'unauthorized';
    throw err;
  }
  const res = await fetch(`/api/admin/users/${userId}/kyc/${docId}/file`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    let payload = {};
    try { payload = await res.json(); } catch {}
    const err = new Error(payload.message || `Request failed (${res.status})`);
    err.status = res.status; err.code = payload.error || 'request_failed';
    throw err;
  }
  const mime = res.headers.get('Content-Type') || 'application/octet-stream';
  const blob = await res.blob();
  const url  = URL.createObjectURL(blob);
  return {
    url,
    mime,
    isImage: mime.startsWith('image/'),
    revoke: () => { try { URL.revokeObjectURL(url); } catch {} },
  };
}
