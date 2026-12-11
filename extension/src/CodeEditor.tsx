import CodeMirror from "@uiw/react-codemirror";
import { cpp } from "@codemirror/lang-cpp";
import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { html } from "@codemirror/lang-html";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { php } from "@codemirror/lang-php";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { ThemeColors } from "./Sidebar";

interface CodeEditorProps {
  value: string;
  language: string;
  ariaLabel: string;
  colors: ThemeColors;
  onChange?: (value: string) => void;
  maxLength?: number;
  readOnly?: boolean;
  wrapLines?: boolean;
}

function getLanguageExtension(language: string): Extension[] {
  const normalized = language.toLowerCase().trim();

  if (/^(js|javascript|jsx|node|typescript|ts|tsx)$/.test(normalized)) {
    return [javascript({
      jsx: /(jsx|tsx)/.test(normalized),
      typescript: /(typescript|ts|tsx)/.test(normalized),
    })];
  }
  if (/^(py|python)$/.test(normalized)) return [python()];
  if (/^(html|htm|xml|vue|svelte)$/.test(normalized)) return [html()];
  if (/^(css|scss|less)$/.test(normalized)) return [css()];
  if (/^(json|jsonc)$/.test(normalized)) return [json()];
  if (/^(md|markdown)$/.test(normalized)) return [markdown()];
  if (/^(c|c\+\+|cpp|h|hpp)$/.test(normalized)) return [cpp()];
  if (/^(java|kotlin)$/.test(normalized)) return [java()];
  if (/^(rs|rust)$/.test(normalized)) return [rust()];
  if (/^(go|golang)$/.test(normalized)) return [go()];
  if (/^(php|php3|phtml)$/.test(normalized)) return [php()];
  if (/^(sql|mysql|postgres|postgresql|sqlite)$/.test(normalized)) return [sql()];
  return [];
}

export function CodeEditor({
  value,
  language,
  ariaLabel,
  colors,
  onChange,
  maxLength,
  readOnly = false,
  wrapLines = false,
}: CodeEditorProps) {
  return (
    <div
      role="textbox"
      aria-label={ariaLabel}
      aria-multiline="true"
      aria-readonly={readOnly}
      style={{
        border: readOnly ? 0 : `1px solid ${colors.border}`,
        borderRadius: readOnly ? 0 : 9,
        overflow: "hidden",
        background: colors.input,
      }}
    >
      <CodeMirror
        value={value}
        height="220px"
        theme="dark"
        extensions={[
          ...getLanguageExtension(language),
          ...(wrapLines ? [EditorView.lineWrapping] : []),
        ]}
        onChange={(value) =>
          onChange?.(maxLength ? value.slice(0, maxLength) : value)
        }
        readOnly={readOnly}
        editable={!readOnly}
        basicSetup={{
          lineNumbers: true,
          highlightActiveLineGutter: true,
          highlightActiveLine: true,
          foldGutter: true,
          bracketMatching: true,
          autocompletion: true,
          searchKeymap: true,
        }}
        style={{
          fontSize: 12,
          fontFamily: '"SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace',
        }}
      />
    </div>
  );
}
