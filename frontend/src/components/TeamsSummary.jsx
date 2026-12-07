import React, { useEffect, useMemo, useState } from "react";
import { Hammer, Loader2, UserRound, Wrench } from "lucide-react";

import { api } from "../lib/api";
import { FACADE_LABELS, displayName, formatDate } from "../lib/theme";

const TABS = [
  { key: "instalados", label: "Instalados", icon: Wrench, field: "paneles" },
  { key: "fabricados", label: "Fabricados", icon: Hammer, field: "paneles_fabricados" },
];

// Operarios del panel. En fabricados se añaden sus paneles instalados y no se muestra la zona.
function operatorLabel(panel, installed) {
  const names = panel.operarios && panel.operarios.length ? panel.operarios : ["Sin operario"];
  if (!installed) {
    const zone = panel.facade && FACADE_LABELS[panel.facade] ? " · " + FACADE_LABELS[panel.facade] : "";
    return names.join(", ") + zone;
  }
  return names
    .map((n) => (installed[n] ? `${n} (${installed[n]} ${installed[n] === 1 ? "instalado" : "instalados"})` : n))
    .join(", ");
}

export default function TeamsSummary() {
  const [stats, setStats] = useState(null);
  const [tipo, setTipo] = useState("instalados");
  const [operario, setOperario] = useState("all");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    api
      .getTeamsStats()
      .then((d) => alive && setStats(d))
      .catch(() => alive && setStats(null))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  const field = tipo === "instalados" ? "paneles" : "paneles_fabricados";
  // Cada pestaña mira solo su tipo de equipo: los de fabricación no cuentan como instalación y viceversa.
  const teamTipo = tipo === "instalados" ? "instalacion" : "fabricacion";

  const operarios = useMemo(() => {
    if (!stats) return [];
    const names = new Set();
    for (const t of stats.teams || []) {
      if ((t.tipo || "instalacion") !== teamTipo) continue;
      for (const panel of t[field] || []) {
        for (const op of panel.operarios || []) names.add(op);
      }
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [stats, field, teamTipo]);

  // Paneles instalados por cada operario (en todos los equipos).
  const installedByOperator = useMemo(() => {
    const map = {};
    if (!stats) return map;
    const rows = [...(stats.teams || [])];
    if (stats.sin_equipo) rows.push(stats.sin_equipo);
    for (const t of rows) {
      for (const panel of t.paneles || []) {
        for (const op of panel.operarios || []) map[op] = (map[op] || 0) + 1;
      }
    }
    return map;
  }, [stats]);

  const groups = useMemo(() => {
    if (!stats) return [];
    const rows = (stats.teams || []).filter((t) => (t.tipo || "instalacion") === teamTipo);
    if (stats.sin_equipo) {
      rows.push({
        id: "sin-equipo",
        nombre: "Sin equipo",
        tipo: null,
        paneles: stats.sin_equipo.paneles || [],
        paneles_fabricados: stats.sin_equipo.paneles_fabricados || [],
      });
    }
    return rows
      .map((t) => ({
        id: t.id,
        nombre: t.nombre,
        tipo: t.tipo,
        paneles: (t[field] || []).filter(
          (panel) => operario === "all" || (panel.operarios || []).includes(operario)
        ),
      }))
      .filter((t) => t.paneles.length > 0);
  }, [stats, field, operario, teamTipo]);

  const total = groups.reduce((n, g) => n + g.paneles.length, 0);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center" data-testid="teams-summary-loading">
        <Loader2 size={32} className="animate-spin text-[#1C1C1E]" />
      </div>
    );
  }

  return (
    <div data-testid="teams-summary">
      <div className="mb-2 flex gap-2">
        {TABS.map(({ key, label, icon: Icon, field: f }) => {
          const active = tipo === key;
          const tabTipo = key === "instalados" ? "instalacion" : "fabricacion";
          const count = (stats ? stats.teams || [] : [])
            .filter((t) => (t.tipo || "instalacion") === tabTipo)
            .reduce((n, t) => n + (t[f] || []).length, 0);
          return (
            <button
              key={key}
              data-testid={"summary-tab-" + key}
              onClick={() => {
                setTipo(key);
                setOperario("all");
              }}
              className={
                "flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-bold " +
                (active ? "bg-[#1C1C1E] text-white" : "bg-[#F2F2F7] text-[#3A3A3C]")
              }
            >
              <Icon size={14} /> {label} ({count})
            </button>
          );
        })}
      </div>

      <div className="mb-3 flex items-center gap-2 rounded-xl bg-[#F2F2F7] px-3 py-2">
        <UserRound size={15} className="shrink-0 text-[#636366]" />
        <select
          data-testid="summary-operario-select"
          value={operario}
          onChange={(e) => setOperario(e.target.value)}
          className="h-8 flex-1 rounded-lg bg-white px-2 text-[13px] font-semibold text-[#111111] outline-none"
        >
          <option value="all">Todos los operarios</option>
          {operarios.map((op) => (
            <option key={op} value={op}>
              {op}
            </option>
          ))}
        </select>
        <span className="shrink-0 text-[12px] font-bold text-[#636366]" data-testid="summary-total">
          {total} paneles
        </span>
      </div>

      {groups.length === 0 ? (
        <p
          className="rounded-xl bg-[#F2F2F7] px-4 py-6 text-center text-xs text-[#8E8E93]"
          data-testid="summary-empty"
        >
          No hay paneles {tipo === "instalados" ? "instalados" : "fabricados"}
          {operario === "all" ? " todavía." : " para este operario."}
          {tipo === "fabricados" ? " Solo se cuentan equipos de fabricación." : " Solo se cuentan equipos de instalación."}
        </p>
      ) : (
        <div className="flex flex-col gap-2.5">
          {groups.map((g) => (
            <div key={g.id} className="rounded-2xl border border-[#E5E5EA] bg-white p-3" data-testid={"summary-team-" + g.id}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-bold text-[#111111]">{g.nombre}</p>
                  {!!g.tipo && (
                    <p className="text-[10px] font-bold uppercase tracking-wide text-[#8E8E93]">
                      {g.tipo === "fabricacion" ? "Fabricación" : "Instalación"}
                    </p>
                  )}
                </div>
                <span className="shrink-0 rounded-full bg-[#F2F2F7] px-2 py-0.5 text-[11px] font-bold text-[#636366]">
                  {g.paneles.length}
                </span>
              </div>
              <div className="overflow-hidden rounded-xl border border-[#F2F2F7]">
                {g.paneles.map((panel, i) => (
                  <div
                    key={panel.object_name + i}
                    className="border-t border-[#F2F2F7] px-2.5 py-2 first:border-t-0"
                  >
                    {tipo === "fabricados" ? (
                      <>
                        <div className="flex min-w-0 items-baseline gap-1">
                          <span className="truncate text-[13px] text-[#111111]">{displayName(panel.object_name)}</span>
                          {panel.facade && FACADE_LABELS[panel.facade] ? (
                            <span className="shrink-0 text-[11px] text-[#8E8E93]">· {FACADE_LABELS[panel.facade]}</span>
                          ) : null}
                          <span className="shrink-0 text-[11px] text-[#8E8E93]">· {formatDate(panel.date)}</span>
                        </div>
                        <span className="text-[11px] text-[#8E8E93]">{operatorLabel(panel, installedByOperator)}</span>
                      </>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] text-[#111111]">{displayName(panel.object_name)}</span>
                          <span className="text-[11px] text-[#8E8E93]">{operatorLabel(panel)}</span>
                        </span>
                        <span className="shrink-0 text-[11px] text-[#8E8E93]">{formatDate(panel.date)}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
