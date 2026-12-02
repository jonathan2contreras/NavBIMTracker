import React, { useEffect, useMemo, useState } from "react";
import { Hammer, Loader2, UserRound, Wrench, X } from "lucide-react";

import { api } from "../lib/api";
import { FACADE_LABELS, displayName, formatDate, formatM2 } from "../lib/theme";

const TABS = [
  { key: "instalados", label: "Instalados", icon: Wrench, tipo: "instalacion" },
  { key: "fabricados", label: "Fabricados", icon: Hammer, tipo: "fabricacion" },
];

// m2 totales de los paneles de un operario.
const groupM2 = (panels) => panels.reduce((s, p) => s + (p.area_m2 || 0), 0);

export default function TeamPanelsSheet({ team, onClose }) {
  const [data, setData] = useState(null);
  const tabs = TABS.filter((t) => t.tipo === (team.tipo || "instalacion"));
  const [tab, setTab] = useState(tabs[0].key);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .getTeamPanels(team.id)
      .then((d) => alive && setData(d))
      .catch(() => alive && setData(null))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [team.id]);

  const panels = (data && data[tab]) || [];

  // Agrupa los paneles por operario; los que no tienen operario van aparte.
  const groups = useMemo(() => {
    const map = new Map();
    for (const p of panels) {
      const names = p.operarios && p.operarios.length ? p.operarios : ["Sin operario asignado"];
      for (const n of names) {
        if (!map.has(n)) map.set(n, []);
        map.get(n).push(p);
      }
    }
    return Array.from(map.entries())
      .map(([name, list]) => ({ name, panels: list }))
      .sort((a, b) => b.panels.length - a.panels.length || a.name.localeCompare(b.name));
  }, [panels]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center"
      onClick={onClose}
      data-testid="team-panels-sheet"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-white sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#E5E5EA] px-5 py-4">
          <div className="min-w-0">
            <p className="truncate text-base font-bold text-[#111111]">{team.nombre}</p>
            <p className="truncate text-xs text-[#8E8E93]">
              {team.integrantes && team.integrantes.length ? team.integrantes.join(", ") : "Sin integrantes"}
            </p>
          </div>
          <button onClick={onClose} className="rounded-full p-1.5 hover:bg-[#F2F2F7]">
            <X size={18} className="text-[#8E8E93]" />
          </button>
        </div>

        <div className="flex gap-2 px-5 py-3">
          {tabs.map(({ key, label, icon: Icon }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                data-testid={"team-panels-tab-" + key}
                onClick={() => setTab(key)}
                className={
                  "flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-bold transition-colors " +
                  (active ? "bg-[#1C1C1E] text-white" : "bg-[#F2F2F7] text-[#3A3A3C]")
                }
              >
                <Icon size={14} /> {label} ({data ? (data[key] || []).length : 0})
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto border-t border-[#E5E5EA] px-5 py-4">
          {loading ? (
            <div className="flex h-40 items-center justify-center">
              <Loader2 size={28} className="animate-spin text-[#1C1C1E]" />
            </div>
          ) : panels.length === 0 ? (
            <p
              className="rounded-xl bg-[#F2F2F7] px-4 py-6 text-center text-xs text-[#8E8E93]"
              data-testid="team-panels-empty"
            >
              {tab === "instalados"
                ? "Este equipo todavía no ha instalado paneles."
                : "Este equipo todavía no ha fabricado paneles."}
            </p>
          ) : (
            <div className="flex flex-col gap-4" data-testid="team-panels-groups">
              {groups.map((g) => (
                <div key={g.name}>
                  <div className="mb-1.5 flex items-center gap-1.5">
                    <UserRound size={14} className="text-[#636366]" />
                    <p className="text-[13px] font-bold text-[#111111]">{g.name}</p>
                    <span className="rounded-full bg-[#F2F2F7] px-2 py-0.5 text-[11px] font-bold text-[#636366]">
                      {g.panels.length}
                    </span>
                    {groupM2(g.panels) > 0 && (
                      <span className="text-[11px] font-bold text-[#34C759]" data-testid={"team-panels-m2-" + g.name}>
                        {formatM2(groupM2(g.panels))}
                      </span>
                    )}
                  </div>
                  <div className="overflow-hidden rounded-xl border border-[#E5E5EA]">
                    {g.panels.map((p, i) => (
                      <div
                        key={(p.object_name || "") + i}
                        className="flex items-center justify-between gap-2 border-t border-[#F2F2F7] px-3 py-2 first:border-t-0"
                      >
                        {tab === "fabricados" ? (
                          <div className="flex min-w-0 items-baseline gap-1.5">
                            <span className="truncate text-[13px] text-[#111111]">
                              {displayName(p.object_name)}
                            </span>
                            {!!p.facade && FACADE_LABELS[p.facade] && (
                              <span className="shrink-0 text-[11px] font-semibold text-[#007AFF]">
                                {FACADE_LABELS[p.facade]}
                              </span>
                            )}
                            <span className="shrink-0 text-[11px] text-[#8E8E93]">{formatDate(p.date)}</span>
                          </div>
                        ) : (
                          <>
                            <span className="min-w-0">
                              <span className="block truncate text-[13px] text-[#111111]">
                                {displayName(p.object_name)}
                              </span>
                              {!!p.facade && FACADE_LABELS[p.facade] && (
                                <span className="text-[11px] font-semibold text-[#007AFF]">
                                  {FACADE_LABELS[p.facade]}
                                </span>
                              )}
                            </span>
                            <span className="shrink-0 text-[11px] text-[#8E8E93]">{formatDate(p.date)}</span>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
