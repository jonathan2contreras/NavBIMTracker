import React from "react";
import { Loader2, Search, X } from "lucide-react";
import useViewerTypeSearch from "../hooks/useViewerTypeSearch";

export default function ViewerTypeSearch(props) {
  const { value, result, searching, onChange, onSubmit, onClear, disabled } = useViewerTypeSearch(props);
  return (
    <section className="pointer-events-auto ml-auto mt-2 w-full rounded-2xl border border-border bg-card p-3 text-card-foreground shadow-lg sm:max-w-sm" aria-label="Búsqueda de paneles" data-testid="type-highlight-bar">
      <label htmlFor="type-highlight-input" className="mb-2 block text-xs font-semibold">Buscar tipo de panel</label>
      <form onSubmit={onSubmit} className="flex items-center gap-2" aria-busy={searching}>
        <input
          id="type-highlight-input" data-testid="type-highlight-input" type="search" value={value}
          onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") onClear(); }}
          placeholder="Ej. C17, C27 o texto parcial" maxLength={120} disabled={disabled} autoComplete="off" aria-describedby="type-highlight-status"
          className="min-w-0 flex-1 rounded-xl border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
        />
        <button type="submit" disabled={disabled || !value.trim()} data-testid="type-highlight-button" className="flex shrink-0 items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">
          {searching ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Search size={14} aria-hidden="true" />} Resaltar
        </button>
        {!!value && (
          <button type="button" onClick={onClear} title="Limpiar búsqueda" aria-label="Limpiar búsqueda" data-testid="type-highlight-clear" className="shrink-0 rounded-full bg-muted p-2 text-muted-foreground">
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </form>
      <div id="type-highlight-status" data-testid="type-highlight-results" role="status" aria-live="polite" className="mt-2 text-xs text-muted-foreground">
        {disabled ? "Disponible cuando el modelo esté listo." : searching ? "Buscando paneles…" : result ? (
          <>
            <p data-testid="type-highlight-count">{result.count ? result.count + (result.count === 1 ? " panel encontrado" : " paneles encontrados") : "Sin coincidencias"} para «{result.code}».</p>
            {result.count > 0 && <p data-testid="type-highlight-visible">{result.visible} visibles con el filtro actual.</p>}
          </>
        ) : "Introduce un código y pulsa Resaltar o Enter."}
      </div>
    </section>
  );
}
