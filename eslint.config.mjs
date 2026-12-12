import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Observabilidade 6a-2: só Error é lançado ou rejeitado. O formatador de lista de permissão só protege Error; um
  // valor não-Error sai cru na linha do Next (resíduo em docs/arquitetura/README.md).
  {
    rules: {
      "no-throw-literal": "error",
      "prefer-promise-reject-errors": "error",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "**/.next/**",
    ".next-*/**",
    ".local-*/**",
    ".tmp/**",
    ".backups/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Scripts de evidência da revisão independente do Funil: bytes fixados
    // em sha256.json do parecer; não podem receber eslint-disable.
    "docs/evidencias/funil-extra-independente-20261114/*.cjs",
  ]),
]);

export default eslintConfig;
