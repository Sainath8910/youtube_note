import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { resolve } from "path"

function escapeUnicodeNoncharacters() {
  return {
    name: "escape-unicode-noncharacters",
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== "chunk" || output.fileName !== "content.js") continue;

        output.code = Array.from(output.code, (character) => {
          const codePoint = character.codePointAt(0)!;
          if (
            (codePoint >= 0xfdd0 && codePoint <= 0xfdef) ||
            (codePoint <= 0x10ffff && (codePoint & 0xfffe) === 0xfffe)
          ) {
            return codePoint <= 0xffff
              ? `\\u${codePoint.toString(16).padStart(4, "0")}`
              : `\\u{${codePoint.toString(16)}}`;
          }
          return character;
        }).join("");
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), escapeUnicodeNoncharacters()],

  build: {
    outDir: "dist",
    emptyOutDir: false,

    rollupOptions: {
      input: resolve(__dirname, "src/content.tsx"),

      output: {
        format: "iife",
        entryFileNames: "content.js",
        inlineDynamicImports: true,
      },
    },
  },
})