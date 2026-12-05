const BASE = process.env.REACT_APP_BACKEND_URL;

export const BACKEND_URL = BASE;
export const TOKEN_KEY = "bim_token";
const authHeaders = () => {
  const t = localStorage.getItem(TOKEN_KEY);
  return t ? { Authorization: `Bearer ${t}` } : {};
};

export const VIEWER_URL = `${BASE}/api/viewer`;

async function req(path, opts) {
  const r = await fetch(`${BASE}/api${path}`, {
    headers: { "Content-Type": "application/json", ...authHeaders() },
    ...opts,
  });
  if (r.status === 401 && localStorage.getItem(TOKEN_KEY)) {
    // Expired or invalid session: drop it so the UI returns to view-only mode.
    localStorage.removeItem(TOKEN_KEY);
    window.dispatchEvent(new Event("admin-logout"));
  }
  if (!r.ok) {
    let detail;
    try {
      detail = (await r.json()).detail;
    } catch {}
    const e = new Error(r.status === 401 ? "Sesión de administrador caducada: vuelve a iniciar sesión." : detail || `HTTP ${r.status}`);
    e.status = r.status;
    e.detail = detail;
    throw e;
  }
  return r.json();
}

export const fileUrl = (path) => `${BASE}/api/files/${path}`;

export const api = {
  uploadPhoto: async (file) => {
    const fd = new FormData();
    fd.append("file", file);
    const r = await fetch(`${BASE}/api/upload`, { method: "POST", body: fd, headers: authHeaders() });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  },
  getObjects: (p) =>
    req(
      `/objects?search=${encodeURIComponent(p.search || "")}&status=${p.status || "all"}&facade=${p.facade || "all"}&skip=${p.skip || 0}&limit=${p.limit || 50}`
    ),
  getObject: (name) => req(`/object?name=${encodeURIComponent(name)}`),
  getObjectMesh: (name) => req(`/object/mesh?name=${encodeURIComponent(name)}`),
  getAreas: async (names) => {
    const items = [];
    let areaTotal = 0;
    for (let i = 0; i < names.length; i += 100) {
      const chunk = names.slice(i, i + 100);
      const r = await req(`/areas?names=${encodeURIComponent(chunk.join("|"))}`);
      items.push(...(r.items || []));
      areaTotal += r.area_total || 0;
    }
    return { items, area_total: Math.round(areaTotal * 100) / 100 };
  },
  getTags: () => req("/tags"),
  getLastUpdate: () => req("/last-update"),
  getInstallationPlan: () => req("/installation-plan"),
  saveTag: (body) => req("/tags", { method: "PUT", body: JSON.stringify(body) }),
  bulkTag: (body) => req("/tags/bulk", { method: "POST", body: JSON.stringify(body) }),
  getStats: () => req("/stats"),
  getSettings: () => req("/settings"),
  updateSettings: (body) => req("/settings", { method: "PUT", body: JSON.stringify(body) }),
  getTeams: () => req("/teams"),
  getTeamsStats: () => req("/teams/stats"),
  getTeamPanels: (id) => req(`/teams/${id}/panels`),
  createTeam: (body) => req("/teams", { method: "POST", body: JSON.stringify(body) }),
  updateTeam: (id, body) => req(`/teams/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteTeam: (id) => req(`/teams/${id}`, { method: "DELETE" }),
  getReport: (p) =>
    req(`/report?from=${p.from}&to=${p.to}&status=${p.status || "all"}&facade=${p.facade || "all"}&team=${p.team || "all"}`),
  getPhotos: (p) =>
    req(`/photos?facade=${p.facade || "all"}&from=${p.from || ""}&to=${p.to || ""}`),
  updatePhoto: (body) => req("/photos", { method: "PUT", body: JSON.stringify(body) }),
  deletePhoto: (objectName, photo) =>
    req(`/photos?object_name=${encodeURIComponent(objectName)}&photo=${encodeURIComponent(photo)}`, { method: "DELETE" }),
  me: () => req("/auth/me"),
  verifyAdmin: async (password) => {
    const res = await req("/admin/verify", { method: "POST", body: JSON.stringify({ password }) });
    if (res.ok && res.token) localStorage.setItem(TOKEN_KEY, res.token);
    return res;
  },
};
