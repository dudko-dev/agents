# Styling the chat

How to make the chat look like your product: its colours, shape, type, motion and words, from a
brand colour in one line to a whole look of your own. The chat is the same everywhere -
`<AgentChat>` in React, `<dd-agent-chat>` on any page, a front end of your own on
`@dudko.dev/agent-web-ui` - and so is the way it is styled: **theme tokens** (`--awr-*` CSS custom
properties) first, then the scheme, a skin, motion, and the words.

- [Try it](#try-it) and [Presets](#presets)
- [Where the tokens go](#where-the-tokens-go)
- [Light, dark or the device's](#light-dark-or-the-devices)
- [The tokens](#the-tokens)
- [Your brand, light and dark](#your-brand-light-and-dark)
- [Type and size](#type-and-size)
- [Skins: a look as a whole](#skins-a-look-as-a-whole)
- [Motion](#motion)
- [Parts: classes, slots, components](#parts-classes-slots-components)
- [Words and language](#words-and-language)
- [The pipeline editor](#the-pipeline-editor)
- [Bringing your own stylesheet](#bringing-your-own-stylesheet)

## Try it

On the docs site this is a running chat with every token of this page - presets, colours, corners,
type, glass - and the code for your framework under it:

<!-- chat-configurator: element design -->

## Presets

![The seven presets on one conversation: graphite, paper, liquid, frost, terminal, contrast, orchid](https://raw.githubusercontent.com/dudko-dev/agents/main/packages/agent-web-ui/docs/media/presets.png)

A whole look in one word: a theme, a skin where it says so, and the tokens that differ from the defaults. The components take it by its id - `<AgentChat preset="paper" />` in React, `<dd-agent-chat preset="paper">` (an attribute and a property, switched at run time) on any page, so in Vue, Angular and Svelte too; on a front end of your own, `data-awr-preset="paper"` on the chat's root beside the preset's `data-awr-theme` (and `data-awr-skin`). The ids: `graphite`, `paper`, `liquid`, `frost`, `terminal`, `contrast`, `orchid` (`ChatPresetId`, `CHAT_PRESET_IDS`). A preset is a base to tweak: a `theme` or `skin` you set wins over the preset's, and your own tokens win over its tokens - on the element (`dd-agent-chat { --awr-accent: … }`, or its `style`; in the light DOM on `dd-agent-chat .awr-chat`), for `<AgentChat>` its `style` or your rule on `.awr-chat` after the chat's sheet. An unknown id is no preset.

Pick one in the configurator above (Design → Presets) to see it on a running chat: its code is `preset="…"` and only what you changed on top. Or copy its CSS - on `dd-agent-chat` for the element (your page's rule on the element wins over the chat's own), and for `<AgentChat>` or a front end of your own on `.awr-chat[data-awr-theme]` after the chat's sheet, with the preset's `theme` (and `skin`) set on the chat. Every text colour in them holds WCAG AA over every surface it sits on. In code they are `CHAT_PRESETS` of `@dudko.dev/agent-web-ui` (`chatPresetOf(id)`, and `chatPresetCss(preset, selector)` writes exactly the CSS below).

### Graphite

A quiet desk at night: neutral graphite surfaces, one cool blue for what acts.

```css
/* Graphite: <dd-agent-chat theme="dark"> */
dd-agent-chat {
  --awr-bg: #111317;
  --awr-subtle: #181b20;
  --awr-card-bg: #1b1f25;
  --awr-assistant-bg: #1d2128;
  --awr-composer-bg: #15181d;
  --awr-code-bg: #0c0e11;
  --awr-border: #262a31;
  --awr-card-border: #2d323b;
  --awr-fg: #e8eaef;
  --awr-muted: #a0a7b2;
  --awr-icon: #a9b0bb;
  --awr-accent: #6b96ff;
  --awr-accent-fg: #0a0f1c;
  --awr-user-bg: #26324d;
  --awr-user-fg: #eef2ff;
  --awr-link: #93b4ff;
  --awr-focus: #93b4ff;
  --awr-ok: #6fd39a;
  --awr-warn: #e9bd5f;
  --awr-danger: #f47c82;
  --awr-danger-fg: #1a0809;
  --awr-radius: 14px;
  --awr-radius-card: 12px;
  --awr-radius-bubble: 16px;
  --awr-shadow: 0 1px 0 rgb(255 255 255 / 0.03), 0 8px 24px rgb(0 0 0 / 0.25);
  --awr-font: system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
}
```

### Paper

A well-set printed page: warm paper and ink, a terracotta accent, a serif to read in.

```css
/* Paper: <dd-agent-chat theme="light"> */
dd-agent-chat {
  --awr-bg: #fbf7ef;
  --awr-subtle: #f4ede0;
  --awr-card-bg: #f6efe3;
  --awr-assistant-bg: #f2e9da;
  --awr-composer-bg: #fffdf8;
  --awr-code-bg: #efe6d6;
  --awr-border: #e4d8c3;
  --awr-card-border: #d9c9ae;
  --awr-fg: #2b2118;
  --awr-muted: #6b5b4a;
  --awr-icon: #6b5b4a;
  --awr-accent: #a84a24;
  --awr-accent-fg: #fffaf3;
  --awr-user-bg: #43342a;
  --awr-user-fg: #fbf7ef;
  --awr-link: #99401c;
  --awr-focus: #a84a24;
  --awr-ok: #3d7136;
  --awr-warn: #8f5a0b;
  --awr-danger: #a8261d;
  --awr-danger-fg: #fffaf3;
  --awr-radius: 10px;
  --awr-radius-card: 8px;
  --awr-radius-bubble: 12px;
  --awr-radius-control: 6px;
  --awr-shadow: 0 1px 2px rgb(60 40 20 / 0.07);
  --awr-font: 'Iowan Old Style', 'Palatino Linotype', Palatino, Charter, Georgia, serif;
  --awr-font-size: 15px;
}
```

### Liquid glass

Dark glass over colour: deep translucent panes, a lilac accent, a bright 1 px rim.

```css
/* Liquid glass: <dd-agent-chat theme="dark" skin="glass"> */
dd-agent-chat {
  --awr-glass-fg: #f6f4ff;
  --awr-glass-muted: #d4d0ec;
  --awr-glass-accent: #c9bcff;
  --awr-glass-accent-fg: #170f33;
  --awr-glass-ok: #8ff0b4;
  --awr-glass-warn: #ffd479;
  --awr-glass-danger: #ffb8c0;
  --awr-glass-fill: rgb(16 18 32 / 0.42);
  --awr-glass-fill-strong: rgb(16 18 32 / 0.66);
  --awr-glass-subtle: rgb(36 38 64 / 0.5);
  --awr-glass-assistant: rgb(28 30 52 / 0.56);
  --awr-glass-highlight: rgb(255 255 255 / 0.3);
  --awr-glass-edge: rgb(255 255 255 / 0.16);
  --awr-glass-line: rgb(255 255 255 / 0.11);
  --awr-glass-tint-1: rgb(124 58 237 / 0.5);
  --awr-glass-tint-2: rgb(6 182 212 / 0.38);
  --awr-glass-canvas: #0a0b16;
  --awr-glass-blur: 28px;
  --awr-glass-saturate: 190%;
  --awr-radius: 22px;
  --awr-radius-card: 16px;
  --awr-radius-bubble: 18px;
  --awr-radius-control: 10px;
}
```

### Frost

Morning frost: bright milky panes over a pastel sky, ink-blue text, a cobalt accent.

```css
/* Frost: <dd-agent-chat theme="light" skin="glass"> */
dd-agent-chat {
  --awr-glass-fg: #0f172a;
  --awr-glass-muted: #334155;
  --awr-glass-accent: #1d4ed8;
  --awr-glass-accent-fg: #ffffff;
  --awr-glass-ok: #166534;
  --awr-glass-warn: #854d0e;
  --awr-glass-danger: #9f1239;
  --awr-glass-fill: rgb(255 255 255 / 0.55);
  --awr-glass-fill-strong: rgb(255 255 255 / 0.76);
  --awr-glass-subtle: rgb(241 245 252 / 0.62);
  --awr-glass-assistant: rgb(255 255 255 / 0.64);
  --awr-glass-highlight: rgb(255 255 255 / 0.95);
  --awr-glass-edge: rgb(255 255 255 / 0.8);
  --awr-glass-line: rgb(15 23 42 / 0.1);
  --awr-glass-tint-1: rgb(125 211 252 / 0.55);
  --awr-glass-tint-2: rgb(244 114 182 / 0.38);
  --awr-glass-canvas: #eef3fb;
  --awr-glass-blur: 24px;
  --awr-glass-saturate: 170%;
  --awr-radius: 20px;
  --awr-radius-card: 14px;
  --awr-radius-bubble: 16px;
}
```

### Terminal

A tuned terminal: phosphor green on near-black, all monospace, square and dense.

```css
/* Terminal: <dd-agent-chat theme="dark"> */
dd-agent-chat {
  --awr-bg: #0a0e0b;
  --awr-subtle: #0f1511;
  --awr-card-bg: #0d130f;
  --awr-assistant-bg: #101813;
  --awr-composer-bg: #0a0e0b;
  --awr-code-bg: #060907;
  --awr-border: #1c2a21;
  --awr-card-border: #24392c;
  --awr-fg: #c9f5d2;
  --awr-muted: #80b08c;
  --awr-icon: #8fd3a0;
  --awr-accent: #3ddc63;
  --awr-accent-fg: #03140a;
  --awr-user-bg: #143322;
  --awr-user-fg: #d6fbe0;
  --awr-link: #7ef0a6;
  --awr-focus: #3ddc63;
  --awr-ok: #3ddc63;
  --awr-warn: #e6c85e;
  --awr-danger: #ff7a7a;
  --awr-danger-fg: #1a0505;
  --awr-radius: 4px;
  --awr-radius-card: 2px;
  --awr-radius-bubble: 3px;
  --awr-radius-control: 2px;
  --awr-font: ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace;
  --awr-mono: ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace;
  --awr-font-size: 13px;
  --awr-density: 0.8;
}
```

### High contrast

Legibility first: black on white, drawn edges, a strong blue and an orange focus ring.

```css
/* High contrast: <dd-agent-chat theme="light"> */
dd-agent-chat {
  --awr-bg: #ffffff;
  --awr-subtle: #f1f1f1;
  --awr-card-bg: #ffffff;
  --awr-assistant-bg: #f1f1f1;
  --awr-composer-bg: #ffffff;
  --awr-code-bg: #f1f1f1;
  --awr-border: #4a4a4a;
  --awr-card-border: #000000;
  --awr-fg: #000000;
  --awr-muted: #2e2e2e;
  --awr-icon: #000000;
  --awr-accent: #0038b8;
  --awr-accent-fg: #ffffff;
  --awr-user-bg: #000000;
  --awr-user-fg: #ffffff;
  --awr-link: #0030a0;
  --awr-focus: #c2410c;
  --awr-ok: #0a5c28;
  --awr-warn: #7a3f00;
  --awr-danger: #a3001b;
  --awr-danger-fg: #ffffff;
  --awr-radius: 8px;
  --awr-radius-card: 6px;
  --awr-radius-bubble: 10px;
  --awr-radius-control: 6px;
  --awr-font-size: 15px;
}
```

### Orchid

Friendly and soft: lavender surfaces, a rich violet, round corners and room to breathe.

```css
/* Orchid: <dd-agent-chat theme="light"> */
dd-agent-chat {
  --awr-bg: #fcfaff;
  --awr-subtle: #f4effc;
  --awr-card-bg: #f6f1fe;
  --awr-assistant-bg: #f1eafd;
  --awr-composer-bg: #ffffff;
  --awr-code-bg: #efe7fb;
  --awr-border: #e6dbf6;
  --awr-card-border: #dccdf3;
  --awr-fg: #24163a;
  --awr-muted: #5d4c79;
  --awr-icon: #6a5888;
  --awr-accent: #7034e0;
  --awr-accent-fg: #ffffff;
  --awr-user-bg: #7034e0;
  --awr-user-fg: #ffffff;
  --awr-link: #6527d3;
  --awr-focus: #8b5cf6;
  --awr-ok: #13743a;
  --awr-warn: #94540a;
  --awr-danger: #b3203f;
  --awr-danger-fg: #ffffff;
  --awr-radius: 22px;
  --awr-radius-card: 18px;
  --awr-radius-bubble: 20px;
  --awr-radius-control: 12px;
  --awr-shadow: 0 6px 18px rgb(76 29 149 / 0.08);
  --awr-font: ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif;
  --awr-density: 1.1;
}
```

## Where the tokens go

Load the stylesheet once (`@dudko.dev/agent-web-react/styles.css` - the React package's copy of
`@dudko.dev/agent-web-ui/styles.css`; `<dd-agent-chat>` brings its own), then set tokens where the
chat can read them:

| The chat | Set the tokens on |
| --- | --- |
| `<AgentChat>` (React) | `.awr-chat`, or any ancestor of it; or `style={{ '--awr-accent': '#0a7' }}` |
| `<dd-agent-chat>` (default: a shadow root) | the element itself: `dd-agent-chat { --awr-accent: #0a7 }` - custom properties are inherited into the shadow root, nothing else of your page's CSS is |
| `<dd-agent-chat light-dom>` | the chat's root inside it: `dd-agent-chat .awr-chat { --awr-accent: #0a7 }` |
| parts used outside `<AgentChat>` (`<AgentComposer>`, `<FilesPanel>`, the image viewer, …) | an element with class `awr-theme` around them - it declares the same tokens |
| a front end of your own on `@dudko.dev/agent-web-ui` | its `.awr-chat` / `.awr-theme` element |

Load your CSS **after** the chat's. The light defaults weigh nothing (`:where(.awr-chat,
.awr-theme)`), but the dark ones and a skin's weigh one attribute (`[data-awr-theme='dark']`,
`:not([data-awr-theme='light'])`, `[data-awr-skin='glass']`): a rule of yours with one class
(`.awr-chat { … }`) ties with them and wins by coming later. Where you cannot order the sheets,
double the class (`.awr-chat.awr-chat { … }`) - never `!important`. On `<dd-agent-chat>` in its
shadow root there is no such question: a rule of your page on the element always beats the chat's
own `:host` defaults.

## Light, dark or the device's

`theme="auto" | "light" | "dark"` (`<AgentChat theme>`, `<dd-agent-chat theme>`; the attribute
`data-awr-theme` on a root of your own). `auto`, the default, follows the device
(`prefers-color-scheme`). Each scheme has its own defaults for the colour tokens; a token you set
wins over both - see [Your brand, light and dark](#your-brand-light-and-dark) for keeping a
colour per scheme.

## The tokens

Colours (light / dark default):

| Token | Light | Dark | What it paints |
| --- | --- | --- | --- |
| `--awr-bg` | `#ffffff` | `#0f1115` | The chat's background |
| `--awr-fg` | `#1a1a1a` | `#e6e7ea` | Text |
| `--awr-muted` | `#636a77` | `#9aa1ab` | Secondary text: times, tokens, hints |
| `--awr-icon` | `var(--awr-muted)` | `var(--awr-muted)` | The icon buttons: the header's (saved chats, files), the message box's, a file's. Set it with a text colour of your own so the icons follow it |
| `--awr-border` | `#e5e7eb` | `#262a33` | Lines and edges |
| `--awr-subtle` | `#f6f7f9` | `#171a21` | Quiet surfaces: cards, the message box, code |
| `--awr-assistant-bg` | `#f3f4f6` | `#1a1e27` | The tint behind the agent's answers |
| `--awr-accent` | `#4f46e5` | `#6366f1` | Buttons, links, the running step, and the person's own messages |
| `--awr-accent-fg` | `#ffffff` | `#ffffff` | Text on `--awr-accent` (the person's messages too) |
| `--awr-danger` | `#dc2626` | `#f87171` | Errors, Deny, the listening mic |
| `--awr-danger-fg` | `#ffffff` | `#1c0606` | Text and icons on a solid `--awr-danger` |
| `--awr-warn` | `#b45309` | `#fbbf24` | Warnings, a limit reached |
| `--awr-ok` | `#16a34a` | `#4ade80` | Done, allowed |
| `--awr-scrim` | `rgb(15 17 21 / 0.32)` | `rgb(0 0 0 / 0.5)` | The shade beside an open side panel on a narrow chat (`transparent` hides it; a tap still closes the panel) |
| `--awr-card-bg` | `var(--awr-subtle)` | `var(--awr-subtle)` | The activity box (the plan and the steps of an answer) |
| `--awr-card-border` | `var(--awr-border)` | `var(--awr-border)` | The edge of the activity box, a file's card, and (mixed with the accent) the consent and question cards |
| `--awr-composer-bg` | `var(--awr-bg)` | `var(--awr-bg)` | The message box |
| `--awr-user-bg` | `var(--awr-accent)` | `var(--awr-accent)` | The person's own messages |
| `--awr-user-fg` | `var(--awr-accent-fg)` | `var(--awr-accent-fg)` | Text on the person's own messages |
| `--awr-code-bg` | `--awr-fg` at 6% | `--awr-fg` at 6% | Code blocks in answers |
| `--awr-link` | `var(--awr-accent)` | `var(--awr-accent)` | Links in answers, link buttons ("Show in Files") |
| `--awr-focus` | `var(--awr-accent)` | `var(--awr-accent)` | The focus ring the chat draws itself |

Shape, type and layout:

| Token | Default | |
| --- | --- | --- |
| `--awr-radius` | `12px` | Corners of the chat itself |
| `--awr-radius-card` | `10px` | Corners of the activity box, the consent and question cards, a file's card |
| `--awr-radius-bubble` | `14px` | Corners of the messages and the message box |
| `--awr-radius-control` | `8px` | Corners of buttons, icon buttons and code blocks |
| `--awr-font-size` | `14px` | The chat's text size (the parts' sizes stay their own) |
| `--awr-shadow` | `none` | A shadow under the activity box, the cards and the message box |
| `--awr-font` | the system's UI font | The text |
| `--awr-mono` | the system's monospace font | Code, paths, commands |
| `--awr-sidebar-width` | `240px` | The saved chats panel |
| `--awr-files-width` | `300px` | The files panel |
| `--awr-density` | `1` | Spacing: multiplies the paddings and gaps of the header, transcript, answers, activity, cards, footer and message box (`0.75` compact, `1.25` roomy); text and controls keep their size |

Motion has its own tokens ([Motion](#motion)), and so does the glass skin
([Skins](#skins-a-look-as-a-whole)).

Keep text readable: `--awr-fg` over `--awr-bg`, `--awr-subtle` and `--awr-assistant-bg`, and
`--awr-accent-fg` over `--awr-accent` (the person's own messages), at least 4.5:1 (WCAG AA).
The focus ring is `--awr-focus` (the accent unless you set it). The default look leaves
forced colours (Windows' high contrast) to the browser - check a palette of yours there too. `@dudko.dev/agent-web-ui` exports
the maths it holds its own skins to (`contrastRatio`, `worstCaseContrast`) if you want to check
yours in a test.

## Your brand, light and dark

One colour, both schemes (after the chat's sheet - see [Where the tokens go](#where-the-tokens-go)):

```css
.awr-chat { --awr-accent: #0a7f5a; }
```

A palette per scheme. A plain `.awr-chat { --awr-bg: … }` set after the chat's sheet wins over
BOTH schemes' defaults, so give the dark values the same way the defaults do - by the device's
scheme unless the chat is forced light, and when it is forced dark (these selectors weigh more
than the defaults' anyway):

```css
.awr-chat {
  --awr-bg: #fbfaf7;
  --awr-subtle: #f2efe8;
  --awr-assistant-bg: #f2efe8;
  --awr-border: #e3ddd0;
  --awr-accent: #0a7f5a;
  --awr-radius: 6px;
}
@media (prefers-color-scheme: dark) {
  .awr-chat:not([data-awr-theme='light']) {
    --awr-bg: #12140f;
    --awr-subtle: #1b1e17;
    --awr-assistant-bg: #1b1e17;
    --awr-border: #2b3025;
    --awr-accent: #3fcf9b;
    --awr-accent-fg: #06140e;
  }
}
.awr-chat[data-awr-theme='dark'] {
  /* the same dark values */
}
```

On `<dd-agent-chat>` in its shadow root, write the same rules for the element. Its scheme can come
from the `theme` attribute, `data-awr-theme`, or the `theme` PROPERTY - the last sets no
attribute but a custom state (`:state(light)` / `:state(dark)`), so name all three (custom states:
every current browser; an older one drops a rule that names them):

```css
dd-agent-chat { --awr-bg: #fbfaf7; --awr-accent: #0a7f5a; /* … the light palette */ }
@media (prefers-color-scheme: dark) {
  dd-agent-chat:not([theme='light'], [data-awr-theme='light'], :state(light)) {
    --awr-bg: #12140f; --awr-accent: #3fcf9b; /* … the dark palette */
  }
}
dd-agent-chat:is([theme='dark'], [data-awr-theme='dark'], :state(dark)) {
  /* the same dark values */
}
```

With a skin (below) in play, scope your palette to the default look so the skin keeps its own:
`.awr-chat:not([data-awr-skin]) { --awr-bg: … }` (the default look carries no attribute), and its
dark variants the same way (`.awr-chat:not([data-awr-skin]):not([data-awr-theme='light'])` in the
media query, `.awr-chat:not([data-awr-skin])[data-awr-theme='dark']`).

## Type and size

`--awr-font` and `--awr-mono` set the faces; load the font itself as you load any (for
`<dd-agent-chat>` in a shadow root, put the `@font-face` in the page's stylesheet: an `@font-face`
inside a shadow root is not used by browsers). The chat is drawn at 14 px and most of its parts
are sized in pixels, so a larger `font-size` on it enlarges the text only, not the controls
around it; CSS `zoom` on its container scales everything - check the result in your browsers.
For a tighter or airier chat at the same text size, set `--awr-density` (`0.75` compact, `1.25`
roomy): only the spacing changes.

Its size is the container's: `<AgentChat>` fills its parent (`height: 100%`); `<dd-agent-chat>` is
a block, 560 px tall until you size it (`dd-agent-chat { height: 100%; }`). Below `narrowWidth`
(the chat's own width, not the window's) the side panels slide over the transcript instead of
beside it.

## Skins: a look as a whole

`skin="default" | "glass" | "<your own>"` (`<AgentChat skin>`, `<dd-agent-chat skin>`, the
attribute `data-awr-skin`), switched at run time without rebuilding anything.

- `glass`: translucent surfaces that blur what is behind them, over a soft backdrop - set
  `--awr-glass-backdrop` to your page's picture, or `transparent` to show the page. It stays
  readable (every text AA over every fill), opaque where the device asks for less transparency or
  more contrast. Tune it with the `--awr-glass-*` tokens.
- your own: a block of token overrides (and, if you want, a few rules) under
  `[data-awr-skin='<name>']`, light and dark. The ui package's README,
  [Skins](../README.md#skins), has the full example and the glass tokens.

## Motion

`motion="auto" | "reduced" | "none"`. `auto` (the default) is soft and short - panels slide, menus
and cards ease in, disclosures unfold - and becomes a plain fade when the device asks for reduced
motion; `reduced` is that fade always; `none` turns it off. The tokens: `--awr-motion-duration-fast`
/ `-base` / `-slow` / `-exit` (150 / 220 / 320 / 160 ms; 0 turns motion off),
`--awr-motion-ease-out` / `-ease-in-out` / `-ease-in`, and how far things travel:
`--awr-motion-rise` (6px), `--awr-motion-shift` (16px), `--awr-motion-sheet` (100%),
`--awr-motion-scale` (0.97). [docs/chat.md](../../agent-web-react/docs/chat.md#customising) says what moves and how.

## Parts: classes, slots, components

The tokens are the surface meant for styling; reach for the parts when a token does not say it.

- **Classes on the chat's own boxes** (React): `classNames={{ root, main, header, body, footer,
  sidebar, files, scrim }}`, `className`, `style`.
- **Your own content in it**: React's `slots={{ header, headerStart, headerEnd, beforeMessages,
  afterMessages, footerStart, sidebar }}`; `<dd-agent-chat>`'s named `slot`s (its README,
  [Slots](../../agent-web-element/README.md#slots)). What you put there keeps your page's styles, in a shadow root too.
- **Whole parts of your own** (React): `components={{ Composer, MessageList, HistoryList,
  FilesPanel, ApprovalPrompt, ElicitationPrompt, QuestionPrompt }}` and the render props
  (`renderMessage`, `renderToolCall`, `renderApproval`, `renderAttachment`, …) -
  [docs/chat.md](../../agent-web-react/docs/chat.md#customising).
- **The parts' own selectors** (`.awr-msg__bubble`, `.awr-composer2`, …) reach the chat in React
  and in `<dd-agent-chat light-dom>`, not in its shadow root (on purpose: your page's CSS cannot
  break it there). They are the stylesheet's own names, more likely to change between versions
  than a token: prefer a token, and keep such rules few.
- **What it shows**: the `show*` props, `composer={false}`, `history`, `files`.

## Words and language

Every word is a label, translated into 33 languages (`@dudko.dev/agent-web-ui/locales`).
`<dd-agent-chat lang="de">` picks a set; in React, load one with `loadAgentLabels('de')` and pass it
as `labels` (or to `<AgentLabelsProvider>`) - [In your language](../../agent-web-react/docs/chat.md#in-your-language).
`labels` overrides any word, with counted phrases as functions so plurals work:

```tsx
<AgentChat labels={{ send: 'Ask', emptyState: 'What shall we build?' }} />
```

The title, the message box's placeholder and what shows before the first message are the first
words a person reads: `title`, `placeholder`, `emptyState` on `<AgentChat>`; `chatTitle`,
`placeholder`, `emptyState` (or the `empty` slot) on `<dd-agent-chat>`. [docs/chat.md](../../agent-web-react/docs/chat.md#label-reference) lists every label.

## Models on this device

`<DeviceModels>` / `<dd-device-models>` wear the chat's tokens: its root is `.awr-theme.awr-dm`
(`data-awr-theme` for a forced scheme), a row `.awr-dm__row` (`[data-phase]`, `[data-fit]`,
`[data-selected]`), its name `.awr-dm__name`, badges `.awr-dm__badge` (`--ok`, `--selected`), the
lines `.awr-dm__meta` / `.awr-dm__line`, notes `.awr-dm__note` (`--awr-warn`), `.awr-dm__ok`,
`.awr-dm__error`, the progress `.awr-dm__progress`, the consent `.awr-dm__consent`, the delete
question `.awr-dm__confirm`, the totals `.awr-dm__total` and the 5 GB warning `.awr-dm__warn`. The
buttons are the chat's `.awr-btn`, 36 px tall here. Map your palette onto `.awr-dm` as onto
`.awr-chat` (`:root :where(.awr-dm) { --awr-bg: …; }`).

## The pipeline editor

`PipelineEditor` has a stylesheet of its own, `pipeline.css`, standing alone. It is a root of its
own, `.awr-pipeline` (not inside `.awr-chat`): set your palette on both
(`.awr-chat, .awr-pipeline { … }`, the dark variants likewise). It reads the same colour, shape and
type tokens (`--awr-bg`, `--awr-fg`, `--awr-accent`, `--awr-radius`, `--awr-font`, …) and a few of
its own: `--awr-canvas-bg` (the canvas), `--awr-canvas-grid` (the grid's spacing, 20px - a size,
not a colour), `--awr-inspector-width`, `--awr-focus` (its focus ring) and `--awr-ease` (its
transitions). The same `theme` applies.

## Bringing your own stylesheet

Nothing obliges you to load the chat's CSS: the components draw plain elements with `awr-` classes.
In React, leave `styles.css` out and style those classes; on `<dd-agent-chat>`,
`defineAgentChat(tag, { styles: false })` leaves the styles to you (in a shadow root, adopt your
sheet into `el.shadowRoot`). It is a lot to redo - consent cards, menus, panels, the narrow layout,
motion - so start from the shipped sheet and change what you need.

**In VS Code**, the extension's chat takes its colours from the editor's theme (any light, dark or
high-contrast one): pick a VS Code theme to change it.
