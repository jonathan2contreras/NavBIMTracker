import React from "react";
import { Factory } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const format = new Intl.NumberFormat("es-ES");
const axisDate = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("es-ES", { dateStyle: "long", timeZone: "UTC" });

export default function FabricationInstallationChart({ data }) {
  const points = (data?.curva || []).map((point) => ({ ...point, time: Date.parse(point.fecha) }));
  const latest = points.at(-1);
  const gap = latest ? latest.fabricado - latest.instalado : 0;
  const recent = data?.ultimos_7_dias;
  const rate = recent ? recent.fabricado - recent.instalado : 0;
  const recentLabel = rate < 0 ? "La instalación avanza más rápido y reduce el margen." : rate > 0 ? "La fabricación avanza más rápido y amplía el margen." : "Ambas avanzan al mismo ritmo.";

  return (
    <section className="min-w-0 rounded-xl bg-[#F2F2F7] p-4" data-testid="progress-fab-vs-inst" aria-labelledby="fab-inst-title">
      <div className="mb-1 flex items-center gap-1.5">
        <Factory size={15} className="text-[#636366]" aria-hidden="true" />
        <h2 id="fab-inst-title" className="text-[11px] font-bold tracking-widest text-[#636366]">FABRICACIÓN VS INSTALACIÓN</h2>
      </div>
      <p className="mb-3 text-xs text-[#636366]">Paneles de fachada acumulados según su historial de avance real.</p>
      {!latest ? <p className="rounded-lg bg-white p-3 text-sm text-[#636366]">Aún no hay hitos de fabricación o instalación con fecha registrada.</p> : <>
        <div className="h-64 min-w-0 rounded-lg bg-white pt-3 sm:h-72">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={points} margin={{ top: 8, right: 20, left: 2, bottom: 4 }} accessibilityLayer>
              <CartesianGrid vertical={false} stroke="#E5E5EA" />
              <XAxis dataKey="time" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={(value) => axisDate.format(value)} tick={{ fontSize: 11 }} minTickGap={36} />
              <YAxis allowDecimals={false} width={38} tick={{ fontSize: 11 }} domain={[0, "auto"]} />
              <Tooltip labelFormatter={(value) => fullDate.format(Number(value))} formatter={(value, name) => [format.format(value) + " paneles", name]} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Line type="linear" dataKey="fabricado" name="Fabricación" stroke="#0064D2" strokeWidth={3} dot={false} isAnimationActive={false} />
              <Line type="linear" dataKey="instalado" name="Instalación" stroke="#16754A" strokeWidth={3} strokeDasharray="6 3" dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2" data-testid="fab-vs-inst-summary">
          <div className="rounded-lg bg-white p-3"><p className="text-xs font-semibold text-[#636366]">Brecha acumulada</p><p className="mt-1 text-sm font-bold" data-testid="fab-vs-inst-delta">{gap === 0 ? "Sin margen entre ambos" : format.format(Math.abs(gap)) + " paneles de ventaja en " + (gap > 0 ? "fabricación" : "instalación")}</p><p className="mt-1 text-xs text-[#636366]">{format.format(latest.fabricado)} fabricados · {format.format(latest.instalado)} instalados</p></div>
          <div className="rounded-lg bg-white p-3"><p className="text-xs font-semibold text-[#636366]">Ritmo de los últimos 7 días</p><p className="mt-1 text-sm font-bold" data-testid="fab-vs-inst-message">{recent.fabricado || recent.instalado ? recentLabel : "Sin nuevos hitos registrados."}</p><p className="mt-1 text-xs text-[#636366]">{format.format(recent.fabricado)} fabricados · {format.format(recent.instalado)} instalados</p></div>
        </div>
      </>}
    </section>
  );
}
