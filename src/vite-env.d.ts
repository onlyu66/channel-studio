/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_TRANSLATE_GAS_URL?: string;
  readonly VITE_TRANSLATE_SECRET?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
