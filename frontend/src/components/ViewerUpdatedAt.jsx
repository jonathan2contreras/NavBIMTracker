import React, { useEffect, useState } from "react";

import { api } from "../lib/api";

const formatStamp = (iso) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString("es-PE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

// Título sobre la maqueta con la fecha y hora del último cambio registrado.
export function ViewerUpdatedAt() {
  const [stamp, setStamp] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await api.getLastUpdate();
        if (!cancelled) setStamp(formatStamp(res?.updated_at));
      } catch {
        // sin conexión: se mantiene el último valor conocido
      } finally {
        if (!cancelled) setReady(true);
      }
    };
    load();
    const id = setInterval(load, 60000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  if (!ready) return null;

  return (
    <div
      className="pointer-events-none absolute left-2 top-[64px] z-20 rounded-xl bg-white/70 px-3 py-2 backdrop-blur-xl sm:left-4 sm:top-[80px]"
      data-testid="viewer-last-update"
    >
      <p className="text-[10px] font-bold tracking-wide text-[#8E8E93]">MAQUETA 3D</p>
      <p className="text-[12px] font-bold text-[#111111]" data-testid="viewer-last-update-value">
        {stamp ? `Última actualización: ${stamp}` : "Sin actualizaciones registradas"}
      </p>
    </div>
  );
}

export default ViewerUpdatedAt;
