import React from "react";

export function Toggle({
  on,
  onChange,
  size = 18,
  disabled = false,
  title,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  size?: number;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      onClick={() => onChange(!on)}
      type="button"
      disabled={disabled}
      title={title}
      role="switch"
      aria-checked={on}
      style={{
        width: size * 1.85,
        height: size + 4,
        borderRadius: 99,
        border: "none",
        padding: 2,
        background: on ? "var(--accent)" : "var(--border-strong)",
        transition: "background .15s",
        position: "relative",
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <span
        style={{
          display: "block",
          width: size,
          height: size,
          borderRadius: 99,
          background: "#fff",
          transform: on ? `translateX(${size * 0.85}px)` : "none",
          transition: "transform .15s",
          boxShadow: "0 1px 3px rgba(0,0,0,.3)",
        }}
      />
    </button>
  );
}
