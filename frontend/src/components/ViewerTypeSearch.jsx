import React, { useEffect, useRef, useState } from "react";
import { Loader2, Search, X } from "lucide-react";
import useViewerTypeSearch from "../hooks/useViewerTypeSearch";

export default function ViewerTypeSearch(props) {
  const { value, result, searching, suggestions, onChange, onSubmit, onClear, searchCode, disabled } = useViewerTypeSearch(props);
  const [open, setOpen] = useState(false);
  const inputRef = useRef(null);
  const expanded = open || !!value;

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const collapse = () => {
    onClear();
    setOpen(false);
  };

  const status = disabled
    ? "Disponible cuando el modelo esté listo."
    : searching
      ? "Buscando paneles…"
      : result
        ? `${result.count} ${result.count === 1 ? "panel encontrado" : "paneles encontrados"} para ${result.code}. ${result.visible} visibles con el filtro actual.`
        : "Escribe un tipo de panel y pulsa Enter para resaltarlo.";

  if (!expanded) {
    return (
      <button
        type="button"
        data-testid="type-highlight-bar"
        onClick={() => setOpen(true)}
        disabled={disabled}
        aria-label="Buscar tipo de panel"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#C7C7CC] bg-white/70 text-[#3A3A3C] transition-colors hover:bg-white disabled:opacity-40"
      >
        <Search size={15} aria-hidden="true" />
      </button>
    );
  }

  return (
    <>
      <form
      onSubmit={onSubmit}
      data-testid="type-highlight-bar"
      aria-label="Buscar tipo de panel"
      className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-[#38BDF8] bg-white pl-1 pr-1"
    >
      <button
        type="submit"
        data-testid="type-highlight-button"
        disabled={disabled || !value.trim()}
        aria-label="Resaltar tipo"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[#0B3C55] hover:bg-[#F2F2F7] disabled:opacity-40"
      >
        <Search size={14} aria-hidden="true" />
      </button>
      <input
        ref={inputRef}
        id="type-highlight-input"
        data-testid="type-highlight-input"
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => { if (!value.trim()) setOpen(false); }}
        onKeyDown={(event) => { if (event.key === "Escape") collapse(); }}
        maxLength={120}
        disabled={disabled}
        autoComplete="off"
        aria-label="Tipo de panel"
        className="h-full w-24 min-w-0 bg-transparent text-[16px] font-semibold text-[#111111] focus:outline-none disabled:opacity-50 sm:w-36 sm:text-xs"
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
          onClick={collapse}
          data-testid="type-highlight-clear"
          aria-label="Limpiar búsqueda"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[#8E8E93] hover:bg-[#F2F2F7]"
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
      <span role="status" aria-live="polite" data-testid="type-highlight-results" className="sr-only">{status}</span>
      </form>

      {!!value.trim() && (
        <div
          data-testid="type-highlight-list"
          className="pointer-events-auto absolute right-0 top-11 z-30 hidden w-64 overflow-hidden rounded-2xl border border-[#E5E5EA] bg-white shadow-xl sm:block"
        >
          <div className="flex items-center justify-between px-3 pb-1 pt-2">
            <span className="text-[10px] font-bold tracking-wide text-[#8E8E93]">TIPOS DEL MODELO</span>
            <span className="text-[10px] font-semibold text-[#8E8E93]">{suggestions.length}</span>
          </div>
          <ul className="max-h-72 overflow-y-auto pb-1">
            {suggestions.length === 0 && (
              <li className="px-3 py-2 text-xs text-[#8E8E93]">Sin coincidencias</li>
            )}
            {suggestions.map((item) => (
              <li key={item.code}>
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => searchCode(item.code)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-[#F2F2F7]"
                >
                  <span className="text-xs font-bold text-[#111111]">{item.code}</span>
                  <span className="text-[11px] font-semibold text-[#8E8E93]">
                    {item.count} {item.count === 1 ? "pza" : "pzas"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
