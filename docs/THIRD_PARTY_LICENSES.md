# Third-party licenses

This inventory is based on `package.json`, `package-lock.json`, and the installed package manifests for the locked versions. SPDX identifiers are reported as declared by each package; this document is informational and is not legal advice or a substitute for the license texts shipped with a release.

## Delima source license

See the repository’s [LICENSE](../LICENSE) for Delima’s license text.

Third-party components remain governed by their own licenses regardless of Delima's eventual license.

## Direct runtime dependencies

These dependencies can contribute code or assets to the browser/worker application.

| Package | Declared → locked | Declared license | Use in Delima | Project/source |
| --- | --- | --- | --- | --- |
| `@element-hq/element-call-component` | `^0.30.2` → `0.30.2` | `AGPL-3.0-only OR LicenseRef-Element-Commercial` | In-app MatrixRTC group calling. | [Element Call source](https://github.com/element-hq/element-call/tree/v0.30.2) |
| `@vector-im/compound-design-tokens` | `^11.3.1` → `11.3.1` | AGPL v3 or later or Element commercial terms | Element Call design tokens. | [Compound design tokens](https://github.com/element-hq/compound-design-tokens) |
| `@vector-im/compound-web` | `^10.10.1` → `10.10.1` | AGPL v3 or later or Element commercial terms | Element Call web UI dependency. | [Compound Web](https://github.com/element-hq/compound-web) |
| `dompurify` | `^3.5.1` → `3.5.1` | `(MPL-2.0 OR Apache-2.0)` | Sanitizes untrusted Matrix formatted bodies before they become inert UI segments. | [DOMPurify](https://github.com/cure53/DOMPurify) |
| `emojibase-data` | `^18.0.0` → `18.0.0` | `MIT` | Unicode emoji names, categories, and search data. | [Emojibase](https://github.com/milesj/emojibase) |
| `geist` | `^1.10.0` → `1.10.0` | `OFL-1.1` | Locally bundled Geist and Geist Mono fonts. | [Geist Font](https://github.com/vercel/geist-font) |
| `idb` | `^8.0.3` → `8.0.3` | `ISC` | Promise-based IndexedDB database, migrations, and transactions. | [idb](https://github.com/jakearchibald/idb) |
| `jsqr` | `^1.4.0` → `1.4.0` | `Apache-2.0` | Decodes a user-selected QR image locally during device verification. | [jsQR](https://github.com/cozmo/jsQR) |
| `lucide-react` | `^1.25.0` → `1.25.0` | `ISC` | Original open-source SVG icon components. | [Lucide](https://lucide.dev) |
| `matrix-encrypt-attachment` | `1.0.3` → `1.0.3` | `Apache-2.0` | Implements the Matrix encrypted-attachment envelope for client-side file encryption/decryption. | [matrix-encrypt-attachment](https://github.com/matrix-org/matrix-encrypt-attachment) |
| `matrix-js-sdk` | `41.9.0` → `41.9.0` | `Apache-2.0` | Official Matrix authentication, sync, messaging, receipts, and encryption integration. | [matrix-js-sdk](https://github.com/matrix-org/matrix-js-sdk) |
| `next` | `^16.5.3` → `16.5.3` | `MIT` | Next App Router APIs and standalone Docker runtime. | [Next.js](https://nextjs.org) |
| `oidc-client-ts` | `3.5.0` → `3.5.0` | `Apache-2.0` | Browser OAuth authorization-code flow and PKCE state handling. | [oidc-client-ts](https://github.com/authts/oidc-client-ts) |
| `qrcode` | `^1.5.4` → `1.5.4` | `MIT` | Renders SDK-generated verification data as a QR image. | [node-qrcode](https://github.com/soldair/node-qrcode) |
| `react` | `19.2.7` → `19.2.7` | `MIT` | UI and server component runtime. | [React](https://react.dev) |
| `react-dom` | `19.2.7` → `19.2.7` | `MIT` | Browser DOM rendering and hydration. | [React](https://react.dev) |
| `zustand` | `^5.0.14` → `5.0.14` | `MIT` | Current application/view-model state. | [Zustand](https://github.com/pmndrs/zustand) |

`matrix-js-sdk` transitively installs `@matrix-org/matrix-sdk-crypto-wasm` `18.3.1`, declared `Apache-2.0`, including a browser-loadable WebAssembly crypto runtime. It must be included in the shipped artifact's notices even though Delima does not list it directly.

## Direct development and build dependencies

“Development dependency” describes its `package.json` section, not necessarily its absence from deployed output. Vinext, React Server Components, Cloudflare tooling, and their transitive packages can contribute worker/runtime code or generated artifacts.

| Package | Declared → locked | Declared license | Role |
| --- | --- | --- | --- |
| `@cloudflare/vite-plugin` | `1.45.1` → `1.45.1` | `MIT` | Cloudflare/Vite development and build integration. |
| `@playwright/test` | `^1.61.1` → `1.61.1` | `Apache-2.0` | Browser end-to-end test runner. |
| `@testing-library/jest-dom` | `^6.9.1` → `6.9.1` | `MIT` | DOM test assertions. |
| `@testing-library/react` | `^16.3.2` → `16.3.2` | `MIT` | React component test utilities. |
| `@types/node` | `22.19.19` → `22.19.19` | `MIT` | Node.js type declarations. |
| `@types/qrcode` | `^1.5.6` → `1.5.6` | `MIT` | QR encoder type declarations. |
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

## Transitive security override

`package.json` pins transitive `postcss` to `8.5.35` through npm `overrides`. PostCSS declares the `MIT` license. Run npm audit against the lockfile for current advisory results.

Do not leave the override unexplained or remove it just to simplify `package.json`. On each Next/Vinext upgrade, check whether the ordinary resolution is already an audited version at least as safe as the override, regenerate the lockfile, run both audits, and run typecheck, lint, tests, and the production build. Remove the override only after those checks pass; otherwise keep it current so it does not block a later security release.

## Locked transitive license inventory

The current lockfile contains 834 non-root package entries. The counts below include nested copies and platform-specific optional variants; they are lockfile entries, not a count of unique projects or a statement that every entry ships in every target.

| Declared license expression | Locked entries |
| --- | ---: |
| `MIT` | 651 |
| `Apache-2.0` | 68 |
| `ISC` | 31 |
| `LGPL-3.0-or-later` | 20 |
| `MPL-2.0` | 16 |
| `BSD-2-Clause` | 13 |
| `Apache-2.0 AND LGPL-3.0-or-later` | 6 |
| `BSD-3-Clause` | 6 |
| `Apache-2.0 AND LGPL-3.0-or-later AND MIT` | 3 |
| `CC0-1.0` | 3 |
| `MIT OR Apache-2.0` | 3 |
| `OFL-1.1` | 3 |
| `BlueOak-1.0.0` | 2 |
| `MIT-0` | 2 |
| `SEE LICENSE IN README.md` | 2 |
| `(MPL-2.0 OR Apache-2.0)` | 1 |
| `0BSD` | 1 |
| `AGPL-3.0-only OR LicenseRef-Element-Commercial` | 1 |
| `CC-BY-4.0` | 1 |
| `Python-2.0` | 1 |
| **Missing license metadata** | **0** |

Common SPDX license texts are available from the SPDX License List: [MIT](https://spdx.org/licenses/MIT.html), [Apache-2.0](https://spdx.org/licenses/Apache-2.0.html), [ISC](https://spdx.org/licenses/ISC.html), [MPL-2.0](https://spdx.org/licenses/MPL-2.0.html), [LGPL-3.0-or-later](https://spdx.org/licenses/LGPL-3.0-or-later.html), [BSD-2-Clause](https://spdx.org/licenses/BSD-2-Clause.html), [BSD-3-Clause](https://spdx.org/licenses/BSD-3-Clause.html), [CC-BY-4.0](https://spdx.org/licenses/CC-BY-4.0.html), and [Python-2.0](https://spdx.org/licenses/Python-2.0.html).

## Notable transitive and non-lockfile considerations

- **Vendored Next code:** `next/dist/compiled` contains many vendored components and license files that are not represented as separate `package-lock.json` entries. Preserve the notices contributed by the Next package in a distributed worker/application.
- **MPL-2.0 code:** transitive entries include `@vercel/og`, `satori`, `@resvg/resvg-wasm`, `lightningcss` variants, and `axe-core`. MPL obligations are file-level and require artifact-aware review; do not label all of these “test only” without inspecting the build.
- **libvips binaries:** optional `sharp` paths include platform-specific `@img/sharp-libvips-*` packages declared `LGPL-3.0-or-later` and `@img/sharp-*` packages with combined Apache/LGPL/MIT expressions. They are reachable through Next and Cloudflare/Miniflare tooling. A server or future desktop binary redistribution requires an LGPL compliance review and corresponding notices/source-offer strategy where applicable.
- **Compatibility data:** `caniuse-lite` declares `CC-BY-4.0`; attribution requirements must be preserved if that data is redistributed in an applicable form.
- **Crypto WASM:** `@matrix-org/matrix-sdk-crypto-wasm` is part of encrypted-room support and may be emitted as a separate WASM artifact. Preserve Apache-2.0 notices with it.
- **Playwright browsers:** browser binaries downloaded by `npx playwright install` have their own upstream third-party notices and are outside npm lock metadata. They are test infrastructure and should not be bundled into Delima distributions unintentionally.
- **Fonts:** `app/layout.tsx` uses `next/font/google` for Geist variants. A production build normally self-hosts generated font assets; font license/notices are outside this npm-only count and must be captured from the exact emitted font files before distribution.
- **Platform artifacts:** Cloudflare `workerd`, image tooling, and future Electron/Tauri/native packages can have binary-level notices that a JavaScript lockfile scanner misses.

Delima uses the AGPL option for the Element Call component and Compound packages. For a distributed or hosted build, provide the matching corresponding source and upstream notices. The original Delima license text describes combination with AGPL components in section 13. [Element Call AGPL text](https://github.com/element-hq/element-call/blob/v0.30.2/LICENSE-AGPL-3.0) · [Delima LICENSE](../LICENSE)

## Release compliance checklist

For every release or dependency-lock change:

1. Run `npm ci` from the committed lockfile and fail the build if a package lacks license metadata.
2. Produce an SPDX or CycloneDX SBOM from the actual browser bundle, Worker bundle, WASM files, fonts, and any desktop/server binaries—not only `package-lock.json`.
3. Generate a notice bundle containing the full license texts and required copyright/attribution notices for shipped components. Keep it accessible from the distributed product.
4. Review dual-license choices explicitly. In particular, record which permitted option is used for DOMPurify and Wrangler rather than silently rewriting their declared expressions.
5. Inspect Next's vendored license directory and source maps/build manifests for packages absent from the lock-level graph.
6. Check optional/platform-specific packages on every release target, especially `sharp`/`libvips`, Workerd, crypto WASM, and future desktop runtimes.
7. Keep Playwright browser notices with CI/test images but out of the user distribution unless the browsers are actually redistributed.
8. Have counsel or a qualified compliance owner review reciprocal-license and attribution obligations before commercial or public distribution.
9. Update this file whenever `package.json` or `package-lock.json` changes and verify that the locked versions still match installed metadata.
10. Re-evaluate the PostCSS override after every Next/Vinext upgrade; record why it remains or remove it only when upstream resolution, both audits, and the full validation suite are clean.

This file is a readable engineering inventory. The generated artifact-specific notice bundle, once introduced, should be treated as the distribution source of truth.
