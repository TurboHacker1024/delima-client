# Third-party licenses

This inventory is based on `package.json`, `package-lock.json`, and the installed package manifests for the locked versions. SPDX identifiers are reported as declared by each package; this document is informational and is not legal advice or a substitute for the license texts shipped with a release.

## Delima source license

See the repository’s [LICENSE](../LICENSE) for Delima’s license text.

Third-party components retain their own licenses.

## Direct runtime dependencies

These dependencies can contribute code or assets to the browser/worker application.

| Package | Declared → locked | Declared license | Use in Delima | Project/source |
| --- | --- | --- | --- | --- |
| `@element-hq/element-call-component` | `^0.30.2` → `0.30.2` | `AGPL-3.0-only OR LicenseRef-Element-Commercial` | In-app MatrixRTC group calling. | [Element Call source](https://github.com/element-hq/element-call/tree/v0.30.2) |
| `@vector-im/compound-design-tokens` | `^11.3.1` → `11.3.1` | AGPL v3 or later or Element commercial terms | Element Call design tokens. | [Compound design tokens](https://github.com/element-hq/compound-design-tokens) |
| `@vector-im/compound-web` | `^10.10.1` → `10.10.1` | AGPL v3 or later or Element commercial terms | Element Call web UI dependency. | [Compound Web](https://github.com/element-hq/compound-web) |
| `@tauri-apps/api` | `^2.13.0` → `2.13.0` | `Apache-2.0 OR MIT` | Windows desktop integration. | [Tauri](https://github.com/tauri-apps/tauri) |
| `jsqr` | `^1.4.0` → `1.4.0` | `Apache-2.0` | QR verification scanning. | [jsQR](https://github.com/cozmo/jsQR) |
| `qrcode` | `^1.5.4` → `1.5.4` | `MIT` | QR verification codes. | [node-qrcode](https://github.com/soldair/node-qrcode) |
| `dompurify` | `^3.5.1` → `3.5.1` | `(MPL-2.0 OR Apache-2.0)` | Sanitizes untrusted Matrix formatted bodies before they become inert UI segments. | [DOMPurify](https://github.com/cure53/DOMPurify) |
| `emojibase-data` | `^18.0.0` → `18.0.0` | `MIT` | Unicode emoji names, categories, and search data. | [Emojibase](https://github.com/milesj/emojibase) |
| `geist` | `^1.10.0` → `1.10.0` | `OFL-1.1` | Locally bundled Geist and Geist Mono fonts. | [Geist Font](https://github.com/vercel/geist-font) |
| `idb` | `^8.0.3` → `8.0.3` | `ISC` | Promise-based IndexedDB database, migrations, and transactions. | [idb](https://github.com/jakearchibald/idb) |
| `lucide-react` | `^1.25.0` → `1.25.0` | `ISC` | Original open-source SVG icon components. | [Lucide](https://lucide.dev) |
| `matrix-encrypt-attachment` | `1.0.3` → `1.0.3` | `Apache-2.0` | Implements the Matrix encrypted-attachment envelope for client-side file encryption/decryption. | [matrix-encrypt-attachment](https://github.com/matrix-org/matrix-encrypt-attachment) |
| `matrix-js-sdk` | `41.9.0` → `41.9.0` | `Apache-2.0` | Official Matrix authentication, sync, messaging, receipts, and encryption integration. | [matrix-js-sdk](https://github.com/matrix-org/matrix-js-sdk) |
| `next` | `^16.5.3` → `16.5.3` | `MIT` | Next App Router APIs and standalone Docker runtime. | [Next.js](https://nextjs.org) |
| `oidc-client-ts` | `3.5.0` → `3.5.0` | `Apache-2.0` | Browser OAuth authorization-code flow and PKCE state handling. | [oidc-client-ts](https://github.com/authts/oidc-client-ts) |
| `react` | `19.2.7` → `19.2.7` | `MIT` | UI and server component runtime. | [React](https://react.dev) |
| `react-dom` | `19.2.7` → `19.2.7` | `MIT` | Browser DOM rendering and hydration. | [React](https://react.dev) |
| `zustand` | `^5.0.14` → `5.0.14` | `MIT` | Current application/view-model state. | [Zustand](https://github.com/pmndrs/zustand) |

`matrix-js-sdk` transitively installs `@matrix-org/matrix-sdk-crypto-wasm` `18.3.1`, declared `Apache-2.0`, including a browser-loadable WebAssembly crypto runtime. It must be included in the shipped artifact's notices even though Delima does not list it directly.

Delima uses the AGPL option for the Element Call component and Compound packages. For a distributed or hosted build, provide the matching corresponding source and upstream notices. The original Delima license text describes combination with AGPL components in section 13. [Element Call AGPL text](https://github.com/element-hq/element-call/blob/v0.30.2/LICENSE-AGPL-3.0) · [Delima LICENSE](../LICENSE)

## Direct development and build dependencies

“Development dependency” describes its `package.json` section, not necessarily its absence from deployed output. Vinext, React Server Components, Cloudflare tooling, and their transitive packages can contribute worker/runtime code or generated artifacts.

| Package | Declared → locked | Declared license | Role |
| --- | --- | --- | --- |
| `@cloudflare/vite-plugin` | `1.45.1` → `1.45.1` | `MIT` | Cloudflare/Vite development and build integration. |
| `@tauri-apps/cli` | `^2.13.1` → `2.13.1` | `Apache-2.0 OR MIT` | Desktop packaging. |
| `@types/qrcode` | `^1.5.6` → `1.5.6` | `MIT` | QR types. |
| `@playwright/test` | `^1.61.1` → `1.61.1` | `Apache-2.0` | Browser end-to-end test runner. |
| `@testing-library/jest-dom` | `^6.9.1` → `6.9.1` | `MIT` | DOM test assertions. |
| `@testing-library/react` | `^16.3.2` → `16.3.2` | `MIT` | React component test utilities. |
| `@types/node` | `22.19.19` → `22.19.19` | `MIT` | Node.js type declarations. |
| `@types/react` | `19.2.14` → `19.2.14` | `MIT` | React type declarations. |
| `@types/react-dom` | `19.2.3` → `19.2.3` | `MIT` | React DOM type declarations. |
| `@vitejs/plugin-react` | `6.0.2` → `6.0.2` | `MIT` | React compilation and Fast Refresh. |
| `@vitejs/plugin-rsc` | `0.5.26` → `0.5.26` | `MIT` | React Server Components Vite integration. |
| `eslint` | `9.39.4` → `9.39.4` | `MIT` | Static linting. |
| `eslint-config-next` | `16.2.6` → `16.2.6` | `MIT` | Next/React/accessibility lint configuration. |
| `fake-indexeddb` | `^6.2.5` → `6.2.5` | `Apache-2.0` | IndexedDB implementation for deterministic tests. |
| `jsdom` | `^29.1.1` → `29.1.1` | `MIT` | DOM test environment. |
| `react-server-dom-webpack` | `19.2.7` → `19.2.7` | `MIT` | React Server Components transport/runtime expected by the build stack. |
| `typescript` | `5.9.3` → `5.9.3` | `Apache-2.0` | Compiler and type checker. |
| `vinext` | `0.0.50` → `0.0.50` | `MIT` | Next-compatible Vite/Cloudflare build and worker runtime. |
| `vite` | `8.1.5` → `8.1.5` | `MIT` | Build tool and development server. |
| `vitest` | `^4.1.10` → `4.1.10` | `MIT` | Unit/integration test runner. |
| `wrangler` | `4.112.0` → `4.112.0` | `MIT OR Apache-2.0` | Cloudflare CLI, local runtime, and deployment tooling. |

Source/project links for these packages are available in their installed manifests and lockfile. The relevant upstream projects are [Cloudflare Workers SDK](https://github.com/cloudflare/workers-sdk), [Playwright](https://playwright.dev), [Testing Library](https://testing-library.com), [DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped), [Vite](https://vite.dev), [ESLint](https://eslint.org), [TypeScript](https://www.typescriptlang.org), [Vitest](https://vitest.dev), and [Vinext](https://github.com/cloudflare/vinext).

## Dependency checks

The npm override pins PostCSS to `8.5.35` (MIT). Review it when upgrading Next or Vinext. Run `npm audit --omit=dev` and `npm audit` against the current lockfile before release.

## Locked license inventory

The lockfile contains 850 non-root entries, including optional platform variants. The shipped subset depends on the build target. Release artifacts require a fresh license scan.

| Declared license expression | Locked entries |
| --- | ---: |
| `MIT` | 651 |
| `Apache-2.0` | 68 |
| `ISC` | 31 |
| `LGPL-3.0-or-later` | 20 |
| `MPL-2.0` | 16 |
| `Apache-2.0 OR MIT` | 13 |
| `BSD-2-Clause` | 13 |
| `Apache-2.0 AND LGPL-3.0-or-later` | 6 |
| `BSD-3-Clause` | 6 |
| `MIT OR Apache-2.0` | 6 |
| `Apache-2.0 AND LGPL-3.0-or-later AND MIT` | 3 |
| `CC0-1.0` | 3 |
| `OFL-1.1` | 3 |
| `BlueOak-1.0.0` | 2 |
| `MIT-0` | 2 |
| `SEE LICENSE IN README.md` | 2 |
| `(MPL-2.0 OR Apache-2.0)` | 1 |
| `0BSD` | 1 |
| `AGPL-3.0-only OR LicenseRef-Element-Commercial` | 1 |
| `CC-BY-4.0` | 1 |
| `Python-2.0` | 1 |

Common license texts are available from the [SPDX License List](https://spdx.org/licenses/).
