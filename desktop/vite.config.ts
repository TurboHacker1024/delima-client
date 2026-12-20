import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const project = fileURLToPath(new URL("../", import.meta.url));
const desktop = fileURLToPath(new URL("./", import.meta.url));

export default defineConfig(({ mode }) => {
  const environment = loadEnv(mode, project, "NEXT_PUBLIC_DELIMA_");
  const publicSettings = [
    "NEXT_PUBLIC_DELIMA_DEFAULT_SERVER",
    "NEXT_PUBLIC_DELIMA_ENABLE_DEMO",
    "NEXT_PUBLIC_DELIMA_ELEMENT_CALL_URL",
  ];
  return {
    root: desktop,
    publicDir: fileURLToPath(new URL("../public", import.meta.url)),
    plugins: [react()],
    resolve: { alias: {
      "@": project,
      "next/image": fileURLToPath(new URL("./image.tsx", import.meta.url)),
      "geist/font/sans/Geist-Variable.woff2": fileURLToPath(new URL("../node_modules/geist/dist/fonts/geist-sans/Geist-Variable.woff2", import.meta.url)),
      "geist/font/mono/GeistMono-Variable.woff2": fileURLToPath(new URL("../node_modules/geist/dist/fonts/geist-mono/GeistMono-Variable.woff2", import.meta.url)),
    } },
    define: {
      ...Object.fromEntries(publicSettings.map((key) => [
        `process.env.${key}`, JSON.stringify(environment[key] ?? ""),
      ])),
      "process.env.NEXT_PUBLIC_DELIMA_GIPHY_API_KEY": '""',
    },
    server: { host: "127.0.0.1", port: 1420, strictPort: true },
    build: { outDir: "../dist/desktop", emptyOutDir: true, target: "es2022" },
  };
});
