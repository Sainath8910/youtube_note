import { useState } from "react";
import type { ThemeColors } from "./Sidebar";
import { CopyButton } from "./CopyButton";
import { CodeEditor } from "./CodeEditor";

interface CodeBlockProps {
  value: string;
  language?: string;
  shell?: string;
  type: "code" | "command";
  colors: ThemeColors;
}

export function CodeBlock({
  value,
  language,
  shell,
  type,
  colors,
}: CodeBlockProps) {
  const [wrapLines, setWrapLines] = useState(false);
  const [collapsed, setCollapsed] = useState(true);
  const lines = value ? value.replace(/\r\n/g, "\n").split("\n") : [""];
  const isLong = lines.length > 16;
  const visibleLines = collapsed && isLong ? lines.slice(0, 12) : lines;
  const label = type === "code" ? language || "code" : shell || "command";

  return (
    <div
      style={{
        border: `1px solid ${colors.border}`,
        borderRadius: 10,
        overflow: "hidden",
        background: colors.surface,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          minHeight: 40,
          padding: "6px 8px 6px 12px",
          borderBottom: `1px solid ${colors.border}`,
        }}
      >
        <span
          style={{
            color: colors.muted,
            fontSize: 11,
            fontWeight: 700,
            textTransform: "uppercase",
            letterSpacing: 0.45,
          }}
        >
          {type === "code" ? "Code" : "Command"} · {label}
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            onClick={() => setWrapLines((current) => !current)}
            aria-pressed={wrapLines}
            style={{
              border: 0,
              background: "transparent",
              color: colors.muted,
              cursor: "pointer",
              fontSize: 11,
              padding: "6px",
            }}
          >
            {wrapLines ? "No wrap" : "Wrap"}
          </button>
          <CopyButton value={value} colors={colors} label="Copy" />
        </div>
      </div>
      <CodeEditor
        value={visibleLines.join("\n") || "Empty content"}
        language={type === "code" ? language || "" : shell || ""}
        ariaLabel={`${type === "code" ? "Code" : "Command"} preview`}
        colors={colors}
        readOnly
        wrapLines={wrapLines}
      />
      {isLong ? (
        <button
          type="button"
          onClick={() => setCollapsed((current) => !current)}
          style={{
            width: "100%",
            border: 0,
            borderTop: `1px solid ${colors.border}`,
            background: colors.surface,
            color: colors.accent,
            cursor: "pointer",
            fontSize: 11,
            fontWeight: 700,
            padding: "8px",
          }}
        >
          {collapsed ? `Show all ${lines.length} lines` : "Collapse"}
        </button>
      ) : null}
    </div>
  );
}
