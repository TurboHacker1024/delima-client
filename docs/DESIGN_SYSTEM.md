# Delima design system

## Design intent

Delima is a compact workplace messenger with a clear, original identity. Its information architecture uses conventions familiar to Microsoft Teams users—persistent top-level navigation, a conversation list beside the active conversation, and an anchored composer—because those conventions reduce relearning. The implementation does not reproduce Teams' visual design.

The hierarchy follows Delima's product order: reliability, speed, simplicity, familiarity, feedback, accessibility, security, then feature breadth. Unsupported controls are omitted instead of being shown as decorative or permanently disabled promises.

## Application layout

Desktop Delima is a full-height grid with five functional regions:

```text
┌───────────────────────────────────────────────────────────────────────┐
│ Delima     Search loaded conversations       status   help   account  │
├────────┬───────────────────────┬──────────────────────────────────────┤
│        │ Chat                  │ Conversation name                    │
│Activity│ Filter conversations  ├──────────────────────────────────────┤
│ Chat   │                       │                                      │
│Settings│ Conversation list     │ Message timeline                     │
│        │                       │                                      │
│        │                       ├──────────────────────────────────────┤
│        │                       │ Message composer                     │
└────────┴───────────────────────┴──────────────────────────────────────┘
```

- **Top bar:** 54px high, with a small Delima mark/name, unified global-search field, truthful connection status, optional help entry, and account menu.
- **Application rail:** 64px wide at full desktop size, containing Activity, Chat, and Settings. Chat is the initial signed-in destination.
- **Conversation pane:** defaults to 328px and is pointer- or keyboard-resizable from 248px to 440px. Its width is remembered locally. The pane contains a local filter and an independently scrolling list.
- **Conversation area:** a deliberately quiet header, connection notice when needed, independently scrolling timeline, and bottom-anchored composer.
- **Conversation dialogs:** the header details action opens a focused modal for the room security summary, notification override, and invitations; the conversation-list action opens a user-search/private-room creation dialog. A persistent right-side participants/shared-files/pins pane remains future work.

Activity and Settings replace the chat content beside the rail instead of layering additional navigation. This keeps the rail stable and avoids nested administrative screens.

## Navigation model

The rail is the only primary-navigation control:

- **Chat** opens the conversation list and the active timeline.
- **Activity** shows a compact, locally derived list of mentions, unread conversations, failed sends, invitations, and connection issues that Delima actually knows about.
- **Settings** contains appearance, browser-notification modes/quiet hours, and current-device verification/recovery controls with explicit progress, cancellation, and secret-handling steps.

The top search is a unified, Teams-style route to people, conversations, messages, links, and attachment metadata. Type-ahead shows compact grouped results; “See all” opens scope tabs plus sender, conversation, date, and attachment filters. Encrypted content is answered from the progressively built local plaintext index, while explicitly unencrypted rooms and Matrix directories can provide bounded server supplements. The conversation-pane filter remains a separate local list filter.

Selecting an Activity item or a search result opens the corresponding conversation; invitation Activity items expose accept/decline. The account menu exposes Settings and Sign out in one layer. Room creation and attachments are contextual actions rather than new rail destinations. Calls, calendar, Spaces, and other deferred features have no fake rail item or inactive toolbar icon.

At narrow widths, the rail remains stable while the list and conversation become one-pane-at-a-time views. Opening a conversation transitions to it; a labeled Back control returns to the list without discarding the selected conversation, draft, or in-memory timeline position.

## Conceptual Teams-to-Delima mapping

This mapping is conceptual only. It helps developers preserve a familiar interaction model; it is not a specification to reproduce Microsoft's wording, visuals, markup, assets, or exact behavior.

| Familiar Teams concept | Delima implementation | Delima-specific boundary |
| --- | --- | --- |
| Teams Activity | Delima Activity | A small deduplicated view from Matrix/local state, not a social feed. |
| Teams Chat | Matrix conversations | One flat Matrix conversation list with private direct/group creation; no Teams/channels organizational model or Matrix Spaces. |
| Teams search bar | Unified Delima search | Searches local people/conversations and progressively indexed message/file history; Matrix directories and explicitly unencrypted server content may supplement it. |
| Teams profile menu | Account and settings menu | Shows the Delima account address, Settings, and Sign out without Microsoft account concepts. |
| Teams conversation pane | Matrix timeline | Chronological normalized Matrix events with Delima grouping, relation actions, attachments, status, and secure-message placeholders. |
| Teams composer | Matrix message composer | Text/reply sending plus one validated file/image attachment with progress/cancel state; no copied toolbar or decorative controls. |

## Original identity and non-copying decisions

Delima's visual identity is intentionally its own:

- The name **Delima** and a simple typographic **R** mark replace corporate/product logos. Branding is concentrated in `DelimaApp` and small brand components so it can be changed without restyling the application.
- A deep green/teal accent and warm amber mention state sit on neutral gray-green surfaces. These are Delima tokens, not Microsoft brand colors.
- Lucide's ISC-licensed open-source icons are used as React components. No Microsoft, Teams, Fluent proprietary icon asset, illustration, or logo is included.
- Message rows favor readable aligned text with avatars and grouping, not a pixel copy of Teams cards or bubbles.
- Density, radii, shadows, spacing, focus rings, hover behavior, and responsive breakpoints were authored for Delima in a scoped CSS Module.
- Copy uses neutral, plain-language Matrix terms: “Server address,” “Conversation,” “Account address,” and “Secure conversation.” It does not reproduce Microsoft-specific organizational language.
- No Microsoft source code, DOM structure, animations, exact dimensions, exact colors, screenshots, or protected artwork were used. Similarity is limited to broadly used workplace-communication conventions such as a navigation rail, list/detail layout, search, and bottom composer.

The system-font fallback may use a font already installed by an operating system; Delima does not package or redistribute a Microsoft typeface as a branded asset.

## Tokens

All component colors and key dimensions are scoped under `.delimaRoot` in `DelimaApp.module.css`. Components consume semantic names rather than selecting colors by feature.

### Color roles

| Token family | Purpose | Light anchor | Dark anchor |
| --- | --- | --- | --- |
| `--r-canvas` | Rail and outer application canvas | `#f3f5f4` | `#151b19` |
| `--r-surface`, `--r-surface-raised`, `--r-surface-subtle`, `--r-surface-hover` | Primary, floating, secondary, and interactive surfaces | White/soft neutral | Layered charcoal-green |
| `--r-text`, `--r-text-muted`, `--r-text-faint` | Primary, secondary, and tertiary text | Deep neutral to gray-green | Near-white to muted gray-green |
| `--r-border`, `--r-border-strong` | Dividers and interactive control boundaries | Low-contrast neutral | Raised neutral |
| `--r-accent`, `--r-accent-hover`, `--r-accent-soft`, `--r-accent-contrast` | Brand action, hover, selected support, and text on accent | Deep teal `#176b57` | Lighter teal `#66c5a8` |
| `--r-selected`, `--r-selected-strong` | Current navigation/list state and its hover | Muted teal-neutral | Deep green-neutral |
| `--r-unread` | Restrained unread marker/badge | Accent teal | Light teal |
| `--r-mention`, `--r-mention-surface` | Mention distinction | Warm amber/brown | Warm amber on dark brown |
| `--r-error*`, `--r-warning*`, `--r-success` | Destructive/failure, degraded/retry, and connected states | Semantic red/amber/green | Lightened equivalents |
| `--r-focus` | Three-pixel visible focus outline | Cyan-teal `#00707a` | Light cyan `#70d7de` |
| `--r-overlay`, `--r-shadow` | Scrim/elevation support | Low-opacity dark neutral | Stronger dark neutral |

Light, dark, and system modes replace the semantic values rather than branching component styles. `color-scheme` tells native controls which palette is active. The system theme responds to `prefers-color-scheme`.

### Shape, elevation, and fixed dimensions

- Radius scale: `4px` (`--r-radius-xs`), `7px` (`--r-radius-sm`), `10px` (`--r-radius-md`), with circles/pills reserved for avatars, status markers, and badges.
- Elevation: one restrained shadow token for menus/authentication; ordinary panes use alignment and a one-pixel border instead of nested cards.
- Top bar: `54px`; full rail: `64px`; avatar sizes are fixed per context to prevent timeline movement.
- Conversation pane: `328px` default, `248–440px` user-adjustable.
- Composer text area: grows from one line to `152px`, then scrolls internally.

### Typography

Delima uses a local/system sans-serif stack and does not fetch a runtime web font for the component shell. Weight and size establish hierarchy more than color or decoration.

| Role | Typical size | Treatment |
| --- | ---: | --- |
| Authentication/page title | `25px` | Tight line-height and letter spacing, strong weight |
| Pane/section title | `20–21px` | Strong weight, compact tracking |
| Brand/empty-state title | `15–17px` | Medium/strong weight |
| Base UI and message text | `14px` | `1.4–1.5` line height for scanning/readability |
| Control/label text | `12–13px` | Medium/strong weight when actionable |
| Metadata/status/shortcut | `9–11px` | Muted color; never the only representation of critical state |
| Code | Relative `0.92em` | Platform monospace stack |

Content is not forcibly uppercase except short eyebrow/scope labels. Message bodies preserve whitespace and wrap long content; timestamps use semantic `<time>` elements with locale formatting.

### Spacing

The CSS uses a compact 4px-based rhythm rather than a large card layout:

- Micro alignment: `2px`, `4px`
- Tight control gaps/insets: `6px`, `8px`, `10px`
- Standard component insets: `12px`, `16px`
- Section separation: `20px`, `24px`, `32px`
- Large authentication/canvas breathing room: `40px`

Half-step values such as `5px`, `7px`, `9px`, and `11px` are used only to optically center compact controls. New work should prefer the main rhythm and reuse existing component patterns before adding another spacing value.

## Responsive behavior

Desktop/laptop remains the primary target. Breakpoints respond to available width and browser zoom:

| Breakpoint | Behavior |
| --- | --- |
| `>980px` | Full three-column chat layout, horizontal theme choices, full connection label. |
| `≤980px` | Tighter top bar; connected label can collapse; theme choices stack. |
| `≤820px` | Conversation list and timeline become alternate single panes; resizer is removed; a back button appears; rail narrows to 58px. |
| `≤620px` | Brand text, shortcut badge, help icon, and long status labels collapse; section density increases without hiding core actions. |
| `≤430px` | Rail narrows to 52px and becomes icon-only with accessible labels; avatars/spacing simplify; composer remains reachable. |

`min-width: 300px`, dynamic viewport height, minmax grid tracks, scroll containment, and the single-pane transition keep the core workflow usable at narrow widths and approximately 200% desktop zoom. This is resilience for constrained windows, not a claim of a complete mobile product.

## Keyboard shortcuts

| Keys | Context | Action |
| --- | --- | --- |
| `Ctrl+K` / `Command+K` | Anywhere in the signed-in shell | Focus and open unified Delima search. |
| `Ctrl+,` / `Command+,` | Anywhere in the signed-in shell | Open Settings. |
| `Escape` | Search or account menu | Close the open surface; the account menu restores focus to its trigger. |
| `Arrow Up` / `Arrow Down` | Search results | Change the active result; `Enter` opens it. |
| `Arrow Left` / `Arrow Right` | Full-search scope tabs | Move between result scopes; `Home`/`End` choose the first/last scope. |
| Arrow keys | Application rail | Move between Activity, Chat, and Settings; `Home`/`End` move to the first/last item. |
| `Arrow Up` / `Arrow Down` | Conversation list | Move focus; `Home`/`End` move to the first/last visible conversation; `Enter` or `Space` opens the focused button. |
| `Arrow Left` / `Arrow Right` | Conversation-pane separator | Resize by 16px; `Home`/`End` choose minimum/maximum width. |
| `Arrow Up` / `Arrow Down` | Focused timeline | Move focus between loaded message rows. |
| `Enter` | Composer | Send a non-empty message unless an IME composition is active. |
| `Shift+Enter` | Composer | Insert a new line. |
| `Tab` / `Shift+Tab` | Entire app | Follow native DOM focus order through available actions. |

`Ctrl/Command+F` conversation-message search is intentionally not captured because that feature is not implemented; the browser's normal Find behavior remains available.

## Accessibility considerations

- Native buttons, inputs, textareas, radio buttons, details/summary, headings, time elements, and landmarks are preferred over simulated controls.
- The rail is a labeled `<nav>`; conversation and search results expose selected listbox/option state; the timeline is a labeled live log; errors use alerts and connection/loading changes use status/live regions.
- Icon-only actions have an accessible name and tooltip/title. Color is reinforced with text, icons, weight, shape, or explicit counts.
- A three-pixel `:focus-visible` ring is consistent across themes. No essential send, retry, resize, navigation, or menu action is hover-only.
- Arrow/Home/End behavior follows the visual orientation of composite controls. Escape dismisses temporary surfaces without signing out or discarding drafts.
- New messages are announced through the timeline log, while scroll logic avoids forcing a reader away from older content.
- `prefers-reduced-motion` collapses animation and transition duration and disables smooth-scroll dependence. `forced-colors` restores selected/unread outlines and markers with system colors.
- Fixed avatar dimensions and reserved indicator space reduce layout shifts. Text can wrap or truncate with a title where a compact list demands one line.
- Narrow-window behavior supports browser zoom by switching to one content pane instead of shrinking the list and timeline below usable widths.

These choices provide an accessible baseline, not formal WCAG conformance certification. Keyboard-only and representative screen-reader/zoom checks should remain release gates, and new composite interactions require interaction testing rather than ARIA labels alone.
