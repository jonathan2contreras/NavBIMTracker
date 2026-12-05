import React from "react";
import { X } from "lucide-react";

// Leyenda de la capa "Plan de instalación", con la misma estructura que moldes:
// frente (punto de color + nombre + nº piezas) y sus semanas; al pulsar una semana
// sus paneles se pintan en blanco en el modelo.
export function InstallationPlanLegend({ fronts, total, selectedWeek, onSelectWeek, onClose }) {
  return (
    <div
      className="absolute left-2 top-[108px] z-20 flex max-h-[68%] w-max min-w-[7rem] max-w-[9.5rem] flex-col gap-1.5 overflow-y-auto rounded-2xl bg-white/85 p-1.5 shadow-lg backdrop-blur-xl sm:left-4 sm:top-[128px]"
      data-testid="installation-plan-legend"
    >
      <div className="flex items-center justify-between gap-1 px-1.5">
        <p className="text-[10px] font-bold uppercase tracking-wide text-[#8E8E93]">Plan de instalación</p>
        <button onClick={onClose} data-testid="installation-plan-close" title="Ocultar capa">
          <X size={13} className="text-[#8E8E93]" />
        </button>
      </div>
      <p className="px-1.5 text-[11px] font-semibold text-[#636366]" data-testid="installation-plan-total">
        {total} piezas
      </p>
      {!(fronts || []).length && (
        <p className="px-2 py-1 text-[11px] font-semibold text-[#636366]">Sin frentes</p>
      )}
      {(fronts || []).map((f) => (
        <div key={f.id} className="flex flex-col gap-0.5" data-testid={"plan-front-" + f.id}>
          <div className="flex items-center gap-1.5 px-1.5 text-[11px] font-bold text-[#1C1C1E]">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: f.color }} />
            <span className="min-w-0 truncate" title={f.name}>
              {f.name}
            </span>
            <span className="ml-auto shrink-0 pl-1 font-semibold tabular-nums text-[#636366]">{f.count || 0}</span>
          </div>
          {(f.weeks || []).map((w) => {
            const active = selectedWeek === f.id + "|" + w.week;
            return (
              <button
                type="button"
                key={w.week}
                onClick={() => onSelectWeek(f.id, w.week)}
                aria-pressed={active}
                title={"Semana del " + w.label + " · " + w.count + " paneles"}
                className={
                  "flex h-6 w-full items-center gap-1.5 rounded-full px-1.5 text-[11px] font-semibold " +
                  (active ? "bg-[#007AFF] text-white" : "bg-white/70 text-[#3A3A3C]")
                }
                data-testid={"plan-week-" + f.id + "-" + w.week}
              >
                <span className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: w.color }} />
                <span className="whitespace-nowrap">{w.short}</span>
                <span className="ml-auto shrink-0 pl-1 tabular-nums opacity-80">{w.count}</span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export default InstallationPlanLegend;
