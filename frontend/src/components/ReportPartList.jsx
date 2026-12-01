import React from "react";
import { Layers } from "lucide-react";

import { FACADE_LABELS, NO_STATUS_COLOR, displayName, formatDate, statusMeta } from "../lib/theme";

export const ReportPartList = ({ title, part, testId }) => {
  const items = (part && part.items) || [];
  return (
    <div data-testid={testId}>
      <div className="flex items-center justify-between border-b border-[#E5E5EA] bg-[#FAFAFB] px-4 py-2.5">
        <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-[#636366]">
          <Layers size={13} /> {title}
        </p>
        <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-[#636366]">{items.length}</span>
      </div>
      {items.length === 0 ? (
        <p className="px-4 py-4 text-center text-xs text-[#8E8E93]">Sin registros en este período.</p>
      ) : (
        items.map((item, i) => {
          const meta = statusMeta(item.status);
          return (
            <div
              key={item.name + item.date + i}
              className="flex min-h-[56px] items-center gap-3 border-b border-[#E5E5EA] px-4 py-3"
            >
              <span
                className="h-3 w-3 shrink-0 rounded-full border border-[#C7C7CC]"
                style={{ backgroundColor: meta ? meta.color : NO_STATUS_COLOR }}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-[#111111]">{displayName(item.name)}</p>
                <p className="mt-0.5 truncate text-xs font-semibold" style={{ color: meta ? meta.accent : "#8E8E93" }}>
                  {meta ? meta.label : item.status}
                  {item.facade && FACADE_LABELS[item.facade] ? "  ·  " + FACADE_LABELS[item.facade] : ""}
                  {item.team_name ? "  ·  " + item.team_name : ""}
                  {item.observation ? "  ·  " + item.observation : ""}
                </p>
              </div>
              <span className="shrink-0 text-xs font-medium text-[#8E8E93]">{formatDate(item.date)}</span>
            </div>
          );
        })
      )}
    </div>
  );
};
