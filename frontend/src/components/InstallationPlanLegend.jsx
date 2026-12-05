import React from "react";
import { X } from "lucide-react";

// Leyenda de la capa "Plan de instalación": frente, color y nº de piezas.
export function InstallationPlanLegend({ fronts, counts, total, onClose }) {
  return (
    <div
      className="absolute left-2 top-[108px] z-20 w-[212px] rounded-2xl bg-white/95 p-3 shadow-lg backdrop-blur sm:left-4 sm:top-[128px]"
      data-testid="installation-plan-legend"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-bold tracking-wide text-[#8E8E93]">PLAN DE INSTALACIÓN</p>
          <p className="mt-0.5 text-[11px] font-semibold text-[#636366]" data-testid="installation-plan-total">
            {total} piezas planificadas
          </p>
        </div>
        <button onClick={onClose} data-testid="installation-plan-close" title="Ocultar capa">
          <X size={15} className="text-[#8E8E93]" />
        </button>
      </div>
      <ul className="mt-2 space-y-1">
        {(fronts || []).map((f) => (
          <li key={f.id} className="flex items-center gap-2 text-[11px] font-semibold text-[#3A3A3C]">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: f.color }} />
            <span className="min-w-0 flex-1 truncate">{f.name}</span>
            <span className="text-[#8E8E93]">{(counts && counts[f.id]) || 0}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default InstallationPlanLegend;
