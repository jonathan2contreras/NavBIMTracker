import React from "react";
import { Eye, Pencil, Trash2, Users } from "lucide-react";

// Fila de un equipo: nombre, tipo y acciones.
export default function TeamRow({ team, onPanels, onEdit, onDelete }) {
  const tipo = team.tipo || "instalacion";
  return (
    <div
      data-testid={`team-row-${team.id}`}
      className="flex items-center gap-3 rounded-2xl border border-[#E5E5EA] bg-white p-4"
    >
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1C1C1E]">
        <Users size={18} className="text-white" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-bold text-[#111111]">
          {team.nombre}
          <span className="ml-1.5 rounded-full bg-[#F2F2F7] px-2 py-0.5 text-[10px] font-bold uppercase text-[#636366]">
            {tipo === "fabricacion" ? "Fabricación" : "Instalación"}
          </span>
        </p>
        <p className="truncate text-xs text-[#8E8E93]">
          {team.integrantes?.length ? team.integrantes.join(", ") : "Sin integrantes"}
        </p>
      </div>
      <button
        data-testid={`team-panels-${team.id}`}
        onClick={onPanels}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F2F2F7] hover:opacity-70"
      >
        <Eye size={16} className="text-[#636366]" />
      </button>
      <button
        data-testid={`team-edit-${team.id}`}
        onClick={onEdit}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F2F2F7] hover:opacity-70"
      >
        <Pencil size={16} className="text-[#636366]" />
      </button>
      <button
        data-testid={`team-delete-${team.id}`}
        onClick={onDelete}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-[#FDECEC] hover:opacity-70"
      >
        <Trash2 size={16} className="text-[#FF3B30]" />
      </button>
    </div>
  );
}
