import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, Compass, Eye, Info, Loader2, MessageSquare, UserCheck, Users, X, XCircle } from "lucide-react";

import { api, fileUrl } from "../lib/api";
// three.js is ~40% of the app: load it only when a panel preview is actually shown.
const PanelPreview = React.lazy(() => import("./panel3d/PanelPreview").then((m) => ({ default: m.PanelPreview })));
import { useRole } from "../context/RoleContext";
import { FACADE_LABELS, NO_STATUS_COLOR, STATUSES, displayName, formatArea, formatDate, formatDims, formatM2, statusMeta } from "../lib/theme";

const STAGE_ORDER = ["fabricado", "enviado", "instalado", "entregable"];

export const TagSheet = ({ obj, onClose, onSaved }) => {
  const { isAdmin } = useRole();
  const readOnly = !isAdmin;
  const [status, setStatus] = useState(obj.status);
  const [observation, setObservation] = useState("");
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(null);
  const fileInputRef = useRef(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const stageEvent = (key) => {
    const evs = (obj.history || []).filter((h) => h.status === key && h.team_id);
    return evs.length ? evs[evs.length - 1] : null;
  };
  const [teams, setTeams] = useState([]);
  const [teamsLoading, setTeamsLoading] = useState(false);
  const initialStage = obj.status === "fabricado" ? "fabricado" : "instalado";
  const [teamId, setTeamId] = useState(() => stageEvent(initialStage)?.team_id || "");
  const [operarios, setOperarios] = useState(() => stageEvent(initialStage)?.operarios || []);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [teamStats, setTeamStats] = useState(null);

  // Cada marca tiene su tipo de equipo: los de instalación no valen para fabricado y viceversa.
  const stageTeams = useMemo(
    () => teams.filter((t) => (t.tipo || "instalacion") === (status === "fabricado" ? "fabricacion" : "instalacion")),
    [teams, status]
  );

  // Si el equipo elegido no es del tipo de la marca, se limpia para no guardar un equipo equivocado.
  useEffect(() => {
    if (teamId && !stageTeams.some((t) => t.id === teamId)) {
      setTeamId("");
      setOperarios([]);
      setDetailsOpen(false);
    }
  }, [stageTeams, teamId]);

  useEffect(() => {
    if (readOnly) return;
    setTeamsLoading(true);
    api
      .getTeams()
      .then(setTeams)
      .catch(() => setTeams([]))
      .finally(() => setTeamsLoading(false));
  }, [readOnly]);

  const timeline = useMemo(() => {
    const hist = [...(obj.history || [])].sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    const groups = hist.map((h) => ({ status: h.status, date: h.date, team: h.team_name, operarios: h.operarios || [], obs: [] }));
    const pre = { status: null, date: "", obs: [] };
    for (const ob of obj.observations || []) {
      let target = pre;
      for (const g of groups) {
        if ((g.date || "") <= (ob.date || "")) target = g;
        else break;
      }
      target.obs.push(ob);
    }
    const all = pre.obs.length ? [pre, ...groups] : groups;
    return all.reverse();
  }, [obj]);

  const doneStatuses = useMemo(() => new Set((obj.history || []).map((h) => h.status)), [obj]);
  const labelOf = useCallback((key) => STATUSES.find((x) => x.key === key)?.label || key, []);
  const missingFor = useCallback(
    (key) => {
      const idx = STAGE_ORDER.indexOf(key);
      if (idx <= 0) return [];
      return STAGE_ORDER.slice(0, idx).filter((s) => !doneStatuses.has(s));
    },
    [doneStatuses]
  );
  const isAllowed = useCallback(
    (key) => key === "observaciones" || missingFor(key).length === 0,
    [missingFor]
  );

  const handlePhotoPick = useCallback((e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
  }, []);

  const clearPhoto = useCallback(() => {
    setPhotoFile(null);
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoPreview(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [photoPreview]);

  const toggleDetails = useCallback(async () => {
    const next = !detailsOpen;
    setDetailsOpen(next);
    if (!next || !teamId) return;
    setTeamStats(null);
    try {
      const stats = await api.getTeamsStats();
      const row = (stats?.teams || []).find((t) => t.id === teamId);
      setTeamStats(row ? { instalados: row.instalados || 0, fabricados: row.fabricados || 0 } : null);
    } catch {
      setTeamStats(null);
    }
  }, [detailsOpen, teamId]);

  const toggleOperario = useCallback((name) => {
    setOperarios((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  }, []);

  const handleSave = useCallback(async () => {
    if (status === "instalado" && !teamId) {
      setError("Selecciona el equipo que instaló el panel.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const newObs = observation.trim();
      let photoPath = null;
      if (photoFile) {
        const up = await api.uploadPhoto(photoFile);
        photoPath = up.path;
      }
      const withTeam = status === "fabricado" || status === "instalado";
      const team = withTeam ? teams.find((t) => t.id === teamId) : null;
      await api.saveTag({
        object_name: obj.name,
        status,
        observation: newObs,
        photo: photoPath,
        team_id: team ? team.id : null,
        team_name: team ? team.nombre : null,
        operarios: team ? operarios : [],
      });
      const prevList = obj.observations || [];
      const latest = newObs || (prevList.length ? prevList[prevList.length - 1].text : "") || "";
      onSaved?.({ ...obj, status, observation: latest });
      onClose();
    } catch (err) {
      setError(err?.detail || "No se pudo guardar. Inténtalo de nuevo.");
      setSaving(false);
    }
  }, [obj, status, observation, photoFile, teamId, teams, operarios, onSaved, onClose]);

  const dims = formatDims(obj.dimensions);
  const area = obj.area_m2 != null ? formatM2(obj.area_m2) : formatArea(obj.dimensions);
  const selectedTeam = teams.find((t) => t.id === teamId) || null;

  return (
    <div className="fixed inset-0 z-50" data-testid="tag-sheet">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} data-testid="tag-sheet-backdrop" />
      <div className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col bg-white shadow-2xl sm:rounded-l-2xl overflow-y-auto animate-in slide-in-from-right duration-200">
        <div className="flex items-center gap-3 p-5 pb-4">
          <React.Suspense fallback={<div className="h-20 w-20 shrink-0 animate-pulse rounded-xl bg-[#F2F2F7]" data-testid="panel-preview-loading" />}><PanelPreview obj={obj} /></React.Suspense>
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-bold text-[#111111]" data-testid="tag-sheet-object-name">
              {displayName(obj.name)}
            </p>
            {!!obj.facade && FACADE_LABELS[obj.facade] && (
              <p className="mt-0.5 flex items-center gap-1 text-xs font-bold text-[#007AFF]" data-testid="tag-sheet-facade">
                <Compass size={13} /> Fachada {FACADE_LABELS[obj.facade]}
              </p>
            )}
            <p className="mt-0.5 text-xs text-[#8E8E93]" data-testid="tag-sheet-mark">
              Pieza: {obj.mark || obj.name.split(" ")[0]}
            </p>
            {!!dims && (
              <p className="mt-0.5 text-xs text-[#8E8E93]" data-testid="tag-sheet-dimensions">
                Dimensiones: {dims} (ancho × alto)
              </p>
            )}
            {!!area && (
              <p className="mt-0.5 text-xs text-[#8E8E93]" data-testid="tag-sheet-area">
                Superficie: {area}
              </p>
            )}
          </div>
          <button onClick={onClose} data-testid="tag-sheet-close" className="rounded-full p-1.5 hover:bg-[#F2F2F7]">
            <X size={18} className="text-[#8E8E93]" />
          </button>
        </div>

        <div className="px-5">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#636366]">Estado</p>
          <div className="grid grid-cols-2 gap-2">
            {STATUSES.map((s) => {
              const selected = status === s.key;
              const allowed = selected || isAllowed(s.key);
              const disabled = readOnly || !allowed;
              const miss = missingFor(s.key);
              return (
                <button
                  key={s.key}
                  data-testid={`status-pill-${s.key}`}
                  disabled={disabled}
                  title={!allowed && !readOnly ? `Primero marca: ${miss.map(labelOf).join(", ")}` : undefined}
                  onClick={() => {
                    if (disabled) return;
                    const next = selected ? null : s.key;
                    setStatus(next);
                    if (next === "fabricado" || next === "instalado") {
                      const ev = stageEvent(next);
                      setTeamId(ev?.team_id || "");
                      setOperarios(ev?.operarios || []);
                    }
                    setDetailsOpen(false);
                    if (error) setError("");
                  }}
                  className={`flex h-11 items-center justify-center gap-1.5 rounded-full border-[1.5px] text-sm font-semibold transition-colors ${disabled && !selected ? "cursor-not-allowed opacity-45" : ""}`}
                  style={{
                    borderColor: s.key === "entregable" ? "#C7C7CC" : s.color,
                    backgroundColor: selected ? s.color : "#FFFFFF",
                    color: selected ? s.textOn : "#111111",
                  }}
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: selected ? s.textOn : s.accent }} />
                  {s.label}
                </button>
              );
            })}
          </div>
          {!readOnly && (
            <p className="mt-2 text-[11px] leading-snug text-[#8E8E93]" data-testid="status-order-hint">
              Orden obligatorio: Fabricado → Enviado → Instalado → Recepcionado. Observaciones es libre.
            </p>
          )}
          {status !== null && !readOnly && (
            <button
              data-testid="status-clear-button"
              onClick={() => setStatus(null)}
              className="mt-2 flex items-center gap-1 py-1 text-[13px] font-medium text-[#8E8E93]"
            >
              <XCircle size={16} style={{ color: NO_STATUS_COLOR }} /> Quitar estado
            </button>
          )}

          {(status === "fabricado" || status === "instalado") && !readOnly && (
            <div className="mt-4" data-testid="team-selector">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#636366]">
                <Users size={14} /> {status === "fabricado" ? "Equipo que fabricó" : "Equipo que instaló"}
                {status === "instalado" && <span className="text-[#FF3B30]">*</span>}
              </p>
              {teamsLoading ? (
                <div className="flex h-11 items-center gap-2 rounded-xl bg-[#F2F2F7] px-3 text-[13px] text-[#8E8E93]">
                  <Loader2 size={14} className="animate-spin" /> Cargando equipos...
                </div>
              ) : stageTeams.length === 0 ? (
                <div className="rounded-xl bg-[#FFF4E5] px-3 py-3 text-[13px] text-[#8A5A00]" data-testid="team-empty-note">
                  No hay equipos de {status === "fabricado" ? "fabricación" : "instalación"} creados. Crea uno en la sección{" "}
                  <span className="font-bold">Equipos</span> (Progreso → Equipos) para poder registrar el equipo.
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {stageTeams.map((t) => {
                    const selected = teamId === t.id;
                    return (
                      <button
                        key={t.id}
                        data-testid={`team-option-${t.id}`}
                        onClick={() => {
                          setTeamId(t.id);
                          setOperarios([]);
                          setDetailsOpen(false);
                          setTeamStats(null);
                          if (error) setError("");
                        }}
                        className={`flex flex-col items-start rounded-xl border-[1.5px] px-3 py-2.5 text-left transition-colors ${
                          selected ? "border-[#34C759] bg-[#E8F8EE]" : "border-[#E5E5EA] bg-white hover:bg-[#F2F2F7]"
                        }`}
                      >
                        <span className="text-[13px] font-bold text-[#111111]">{t.nombre}</span>
                        {t.integrantes?.length > 0 && (
                          <span className="mt-0.5 line-clamp-1 text-[11px] text-[#8E8E93]">
                            {t.integrantes.join(", ")}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
              {!!selectedTeam && (
                <div className="mt-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      data-testid="team-details-button"
                      onClick={toggleDetails}
                      className="flex h-8 items-center gap-1.5 rounded-full border border-[#E5E5EA] bg-white px-3 text-[12px] font-semibold text-[#3A3A3C] hover:bg-[#F2F2F7]"
                    >
                      <Info size={14} /> Ver detalles del equipo
                    </button>
                    {operarios.length > 0 && (
                      <span className="text-[11px] font-semibold text-[#34C759]" data-testid="team-operarios-count">
                        {operarios.length} seleccionado{operarios.length === 1 ? "" : "s"}
                      </span>
                    )}
                  </div>
                  {detailsOpen && (
                    <div className="mt-2 rounded-xl border border-[#E5E5EA] bg-[#F9F9FB] px-3 py-2.5" data-testid="team-details-panel">
                      <p className="text-[13px] font-bold text-[#111111]">{selectedTeam.nombre}</p>
                      <p className="mt-0.5 text-[11px] text-[#8E8E93]">
                        {selectedTeam.integrantes?.length || 0} operarios
                        {teamStats
                          ? status === "fabricado"
                            ? ` · ${teamStats.fabricados} paneles fabricados`
                            : ` · ${teamStats.instalados} paneles instalados`
                          : ""}
                      </p>
                      {selectedTeam.integrantes?.length > 0 && (
                        <p className="mt-1 text-[12px] text-[#3A3A3C]">{selectedTeam.integrantes.join(", ")}</p>
                      )}
                    </div>
                  )}
                  <p className="mb-1.5 mt-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#636366]">
                    <UserCheck size={14} /> Operarios
                  </p>
                  {selectedTeam.integrantes?.length ? (
                    <div className="flex flex-wrap gap-1.5" data-testid="team-operarios-list">
                      {selectedTeam.integrantes.map((op) => {
                        const on = operarios.includes(op);
                        return (
                          <button
                            key={op}
                            type="button"
                            data-testid={`team-operario-${op}`}
                            onClick={() => toggleOperario(op)}
                            className={`h-8 rounded-full border-[1.5px] px-3 text-[12px] font-semibold transition-colors ${
                              on ? "border-[#34C759] bg-[#E8F8EE] text-[#111111]" : "border-[#E5E5EA] bg-white text-[#3A3A3C]"
                            }`}
                          >
                            {on ? "✓ " : ""}{op}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#8E8E93]">Este equipo no tiene operarios. Añádelos en Equipos.</p>
                  )}
                </div>
              )}
            </div>
          )}

          {!readOnly && (
            <>
              <p className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-[#636366]">Notas</p>
              <textarea
                data-testid="observation-input"
                value={observation}
                onChange={(e) => setObservation(e.target.value)}
                placeholder="Añadir nueva nota..."
                className="min-h-[80px] w-full resize-y rounded-xl bg-[#F2F2F7] px-3 py-3 text-sm text-[#111111] outline-none placeholder:text-[#8E8E93]"
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handlePhotoPick}
                data-testid="photo-file-input"
              />
              {photoPreview ? (
                <div className="mt-2 flex items-center gap-3" data-testid="photo-preview">
                  <img src={photoPreview} alt="Foto adjunta" className="h-16 w-16 rounded-lg border border-[#E5E5EA] object-cover" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[#111111]">{photoFile?.name}</p>
                    <p className="text-[11px] text-[#8E8E93]">Se adjuntará al guardar</p>
                  </div>
                  <button onClick={clearPhoto} data-testid="photo-remove-button" className="rounded-full p-1.5 hover:bg-[#F2F2F7]">
                    <X size={16} className="text-[#8E8E93]" />
                  </button>
                </div>
              ) : (
                <button
                  data-testid="photo-attach-button"
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-2 flex h-9 items-center gap-1.5 rounded-full border border-[#E5E5EA] bg-white px-3.5 text-[13px] font-semibold text-[#3A3A3C] transition-colors hover:bg-[#F2F2F7]"
                >
                  <Camera size={15} /> Adjuntar foto de obra
                </button>
              )}
            </>
          )}

          {!!error && (
            <p className="mt-2 text-[13px] text-[#FF3B30]" data-testid="tag-sheet-error">
              {error}
            </p>
          )}

          {timeline.length > 0 && (
            <>
              <p className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-[#636366]">
                Historial de estados
              </p>
              <div className="max-h-[190px] overflow-y-auto rounded-xl bg-[#F2F2F7] px-3 py-2" data-testid="tag-sheet-history">
                {timeline.map((g, gi) => {
                  const meta = statusMeta(g.status);
                  return (
                    <div key={`g-${g.date}-${gi}`} className="mb-0.5">
                      <div className="flex items-center gap-2 py-1.5">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta ? meta.accent : NO_STATUS_COLOR }} />
                        <span className="flex-1 text-[13px] font-semibold text-[#111111]">
                          {meta ? meta.label : "Sin estado"}
                          {!!g.team && (
                            <span className="ml-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#34C759]">
                              · <Users size={11} /> {g.team}
                            </span>
                          )}
                        </span>
                        <span className="text-xs text-[#8E8E93]">{formatDate(g.date)}</span>
                      </div>
                      {!!(g.operarios && g.operarios.length) && (
                        <p className="pb-1 pl-4 text-[11px] text-[#8E8E93]" data-testid={`timeline-operarios-${gi}`}>
                          <UserCheck size={11} className="mr-1 inline" /> {g.operarios.join(", ")}
                        </p>
                      )}
                      {g.obs.map((ob, i) => (
                        <div key={`ob-${ob.date}-${i}`} className="flex items-start gap-2 py-1 pl-4" data-testid={`timeline-obs-${gi}-${i}`}>
                          <MessageSquare size={13} className="mt-0.5 shrink-0 text-[#8E8E93]" />
                          <div className="min-w-0 flex-1">
                            {!!ob.text && <span className="block text-[13px] text-[#3A3A3C]">{ob.text}</span>}
                            {!!ob.photo && (
                              <a
                                href={fileUrl(ob.photo)}
                                target="_blank"
                                rel="noopener noreferrer"
                                data-testid={`timeline-photo-${gi}-${i}`}
                                className="mt-1 inline-block"
                              >
                                <img
                                  src={fileUrl(ob.photo)}
                                  alt="Foto de obra"
                                  loading="lazy"
                                  className="h-16 w-16 rounded-lg border border-[#E5E5EA] object-cover transition-opacity hover:opacity-80"
                                />
                              </a>
                            )}
                          </div>
                          <span className="text-xs text-[#8E8E93]">{formatDate(ob.date)}</span>
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="mt-auto p-5">
          {readOnly ? (
            <div className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#F2F2F7] text-[13px] font-semibold text-[#8E8E93]" data-testid="tag-sheet-readonly-note">
              <Eye size={16} /> Modo usuario — solo visualización
            </div>
          ) : (
            <button
              data-testid="tag-sheet-save-button"
              onClick={handleSave}
              disabled={saving}
              className="flex h-12 w-full items-center justify-center rounded-xl bg-[#1C1C1E] text-base font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-70"
            >
              {saving ? <Loader2 size={18} className="animate-spin" /> : "Guardar"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
