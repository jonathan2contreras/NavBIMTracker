import React from "react";
import { Compass } from "lucide-react";

export default function FacadeInstallationCard({ facades, stats, formatPercent }) {
  const available = facades.some(({ key }) => Number.isInteger(stats?.[key]?.instalados));

  return (
    <section className="rounded-xl bg-[#F2F2F7] p-4" data-testid="progress-facade-installation" aria-labelledby="facade-installation-title">
      <div className="mb-3 flex items-center gap-1.5">
        <Compass size={15} className="text-[#636366]" aria-hidden="true" />
        <h2 id="facade-installation-title" className="text-[11px] font-bold tracking-widest text-[#636366]">INSTALACIÓN POR FACHADAS</h2>
      </div>
      {!available ? (
        <p className="text-sm text-[#636366]">Los datos de instalación por fachada aún no están disponibles.</p>
      ) : (
        <div className="flex flex-col gap-2.5">
          {facades.map(({ key, label }) => {
            const { total, instalados } = stats?.[key] || {};
            const percent = total > 0 && Number.isInteger(instalados) ? (instalados / total) * 100 : null;
            return (
              <div key={key} className="rounded-lg bg-white p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[#111111]">{label}</span>
                  <span className="text-right text-xs font-semibold text-[#636366]">
                    {percent === null ? (total === 0 ? "Sin paneles asignados" : "Sin datos de instalación") : <>{instalados}/{total} instalados · {formatPercent(percent)}</>}
                  </span>
                </div>
                {percent !== null && (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#E5E5EA]" aria-hidden="true">
                    <div className="h-full rounded-full bg-[#34C759]" style={{ width: percent + "%" }} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
