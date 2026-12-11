/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ZINE_CDN_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
