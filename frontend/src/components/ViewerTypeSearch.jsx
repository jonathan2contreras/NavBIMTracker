import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Search, X } from "lucide-react";
import useViewerTypeSearch from "../hooks/useViewerTypeSearch";

export default function ViewerTypeSearch(props) {
  const { value, result, searching, suggestions, onChange, onClear, searchCode, disabled } = useViewerTypeSearch(props);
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
        ? `${result.count} ${result.count === 1 ? "panel" : "paneles"} en total · ${result.visible} visibles con el filtro actual.`
        : "Escribe un tipo de panel y pulsa Enter para resaltarlo.";

  return (
    <>
      <button
        type="button"
        data-testid="type-highlight-bar"
        onClick={() => (expanded ? collapse() : setOpen(true))}
        disabled={disabled}
        aria-label="Buscar tipo de panel"
        aria-expanded={expanded}
        className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors disabled:opacity-40 ${
          expanded ? "border-[#1C1C1E] bg-white text-[#1C1C1E]" : "border-[#C7C7CC] bg-white/70 text-[#3A3A3C] hover:bg-white"
        }`}
      >
        <Search size={15} aria-hidden="true" />
        {!!result && !searching && (
          <span
            data-testid="type-highlight-count"
            className="absolute -right-1 -top-1 min-w-[16px] rounded-full px-1 text-center text-[9px] font-bold leading-4"
            style={{ backgroundColor: "#BFE9FF", color: "#0B3C55" }}
            title={`${result.visible} visibles con el filtro actual`}
          >
            {result.count}
          </span>
        )}
      </button>

      {expanded && typeof document !== "undefined" &&
        createPortal(
          <div
            data-testid="type-highlight-list"
            className="fixed right-2 top-[196px] z-[70] w-min min-w-[132px] max-w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border border-[#E5E5EA] bg-white shadow-xl sm:right-4 sm:top-[212px]"
          >
            <div className="flex items-center justify-between gap-1 px-2 pt-2">
              <span className="min-w-0 text-[10px] font-bold leading-tight text-[#8E8E93]">BUSCAR TIPO DE PANEL</span>
              <button
                type="button"
                onClick={collapse}
                aria-label="Cerrar búsqueda"
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[#8E8E93] hover:bg-[#F2F2F7]"
              >
                <X size={13} aria-hidden="true" />
              </button>
            </div>
            <div className="flex items-center gap-1 px-2 pb-2 pt-1.5">
              <input
                ref={inputRef}
                id="type-highlight-input"
                data-testid="type-highlight-input"
                type="search"
                value={value}
                onChange={(event) => onChange(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") collapse();
                  else if (event.key === "Enter") {
                    event.preventDefault();
                    searchCode(value.trim());
                  }
                }}
                placeholder="Ej. C17"
                maxLength={120}
                disabled={disabled}
                autoComplete="off"
                aria-label="Tipo de panel"
                className="w-0 min-w-0 flex-1 rounded-xl border border-[#E5E5EA] bg-white px-2.5 py-1.5 text-[16px] font-semibold text-[#111111] placeholder:font-medium placeholder:text-[#8E8E93] focus:border-[#38BDF8] focus:outline-none disabled:opacity-50 sm:text-sm"
              />
              <button
                type="button"
                onClick={() => searchCode(value.trim())}
                data-testid="type-highlight-button"
                aria-label="Resaltar tipo"
                disabled={disabled || !value.trim()}
                className="flex shrink-0 items-center gap-1 rounded-xl bg-[#1C1C1E] px-2.5 py-1.5 text-[11px] font-bold text-white disabled:opacity-40"
              >
                {searching ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : <Search size={12} aria-hidden="true" />}
              </button>
            </div>
            <ul className="max-h-[48vh] overflow-y-auto border-t border-[#F2F2F7] pb-1">
              {suggestions.length === 0 && (
                <li className="px-3 py-2 text-xs text-[#8E8E93]">Sin coincidencias</li>
              )}
              {suggestions.map((item) => (
                <li key={item.code}>
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => searchCode(item.code)}
                    className="flex w-full items-center justify-between gap-1 whitespace-nowrap px-2 py-1.5 text-left text-xs font-bold text-[#111111] hover:bg-[#F2F2F7]"
                  >
                    <span>{item.code.replace(/^(\S+)(?:\s+\1)+(?=\s|$)/i, "$1")}</span>
                    {!!item.count && (
                      <span className="shrink-0 text-[10px] font-semibold text-[#8E8E93]" title={`${item.count} paneles de este tipo`}>
                        {item.count}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
            <p
              role="status"
              aria-live="polite"
              data-testid="type-highlight-results"
              className="border-t border-[#F2F2F7] px-3 py-1.5 text-[10px] leading-snug text-[#8E8E93]"
            >
              {status}
            </p>
          </div>,
          document.body
        )}
    </>
  );
}
