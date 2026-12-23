import { Popover, type Anchor } from "../../components/Popover";
import type { DashboardLayout } from "../../types";
import "../database/database.css";
import "./settings.css";

function Choice<T extends string | null>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="dw-choice">
      <span id={`dw-choice-${label}`}>{label}</span>
      <div className="seg" role="group" aria-labelledby={`dw-choice-${label}`}>
        {options.map((o) => (
          <button key={o.label} type="button" className={`seg-btn${value === o.value ? " on" : ""}`} aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Settings for the whole dashboard: row height, page width, and saving it as a template. */
export function DashboardSettings({
  anchor,
  layout,
  onChange,
  onSaveTemplate,
  onClose,
}: {
  anchor: Anchor;
  layout: DashboardLayout;
  onChange: (patch: Partial<DashboardLayout>) => void;
  onSaveTemplate: () => void;
  onClose: () => void;
}) {
  return (
    <Popover anchor={anchor} onClose={onClose} label="Dashboard settings" className="picker dw-page-settings">
      <Choice
        label="Rows"
        value={layout.density ?? null}
        options={[
          { value: null, label: "Comfortable" },
          { value: "compact", label: "Compact" },
        ]}
        onChange={(density) => onChange({ density })}
      />
      <Choice
        label="Page width"
        value={layout.width === "narrow" ? "narrow" : null}
        options={[
          { value: null, label: "Full" },
          { value: "narrow", label: "Narrow" },
        ]}
        onChange={(width) => onChange({ width })}
      />
      <button
        type="button"
        className="btn"
        onClick={() => {
          onSaveTemplate();
          onClose();
        }}
      >
        Save as template
      </button>
    </Popover>
  );
}
