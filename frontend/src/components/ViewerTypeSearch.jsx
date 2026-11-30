import React from "react";
import { Loader2, Search, X } from "lucide-react";
import useViewerTypeSearch from "../hooks/useViewerTypeSearch";

export default function ViewerTypeSearch(props) {
  const { value, result, searching, onChange, onSubmit, onClear, disabled } = useViewerTypeSearch(props);
  const status = disabled
    ? "Disponible cuando el modelo esté listo."
    : searching
      ? "Buscando paneles…"
      : result
        ? `${result.count} ${result.count === 1 ? "panel encontrado" : "paneles encontrados"} para ${result.code}. ${result.visible} visibles con el filtro actual.`
        : "Escribe un tipo de panel y pulsa Enter para resaltarlo.";

  return (
    <form
      onSubmit={onSubmit}
      data-testid="type-highlight-bar"
      aria-label="Buscar tipo de panel"
      title="Buscar tipo de panel y resaltarlo en el modelo"
      className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-[#C7C7CC] bg-white/70 pl-1 pr-1 transition-colors focus-within:border-[#38BDF8] focus-within:bg-white"
    >
      <button
        type="submit"
        data-testid="type-highlight-button"
        disabled={disabled || !value.trim()}
        aria-label="Resaltar tipo"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[#3A3A3C] hover:bg-[#F2F2F7] disabled:opacity-40"
      >
        <Search size={14} aria-hidden="true" />
      </button>
      <input
        id="type-highlight-input"
        data-testid="type-highlight-input"
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Escape") onClear(); }}
        placeholder="Buscar tipo"
        maxLength={120}
        disabled={disabled}
        autoComplete="off"
        className="h-full w-24 min-w-0 bg-transparent text-[16px] font-semibold text-[#111111] placeholder:font-medium placeholder:text-[#8E8E93] focus:outline-none disabled:opacity-50 sm:w-36 sm:text-xs"
      />
      {searching && <Loader2 size={13} className="shrink-0 animate-spin text-[#8E8E93]" aria-hidden="true" />}
      {!searching && result && (
        <span
          data-testid="type-highlight-count"
          className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold"
          style={{ backgroundColor: "#BFE9FF", color: "#0B3C55" }}
          title={`${result.visible} visibles con el filtro actual`}
        >
          {result.count}
        </span>
      )}
      {!!value && (
        <button
          type="button"
          onClick={onClear}
          data-testid="type-highlight-clear"
          aria-label="Limpiar búsqueda"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[#8E8E93] hover:bg-[#F2F2F7]"
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
      <span role="status" aria-live="polite" data-testid="type-highlight-results" className="sr-only">{status}</span>
    </form>
  );
}
