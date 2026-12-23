# haku. / design

How Haku's interfaces look and read. The console comes first; the tokens are meant to serve the website and webmail later. The decisions and the prototypes behind them are on [#58](https://github.com/email-labs/haku/issues/58).

## Feel

The [Introduction](../apps/www/src/content/design/introduction.mdx) and [Brand](../apps/www/src/content/design/brand.mdx) pages in `apps/www` (`/design`) describe the feel in plain words.

Technical, between Render and PlanetScale, closest to OpenStatus. Unkey is the reference for backgrounds.

- Monochrome with cool greys. No accent colour: colour only carries meaning (success, warning, error, info).
- Square corners. Borders, not shadows. One medium density.
- One monospace typeface, Ioskeley Mono, for headings and everything else. Headings below the page title are set light (300).
- Dark first. Light mode follows the system or a manual override, but it is best effort until its colours and glow get their own pass ([#211](https://github.com/email-labs/haku/issues/211)).
- Sizes run one step above shadcn: the root font size is 112.5%, and buttons are compact, about 27px tall. Secondary and destructive buttons are a label in brackets, `[ Check now ]`, whose label fills on hover. A `ghost` button, muted and filled on hover, sits inside an input group.
- Glow is rare: status dots, a faintly lit panel edge, the hover of a primary button, the ASCII icon in a console page's header, and the turning envelope on the website's home page and in first-run setup's intro.
- The console page is quiet: grain only, no gradient. The animated ASCII field belongs to first-run setup, sign-in and empty states. Outside them, the one moving ASCII drawing is the icon in the page header.
- A check in progress, such as a DNS check, is a `StatusMark` with its bracketed `Spinner`, plus the indeterminate `ProgressBar` sweep when it takes a while. No scan lines or other one-off effects.
- Use `<Glyph name="…" />` from `@haku/ui/components/glyph` for decorative interface marks. Glyph hides every mark from assistive technology. It draws icons from Carbon (`@carbon/icons-react`) in the surrounding text colour: 20px by default, 16px inside a button, and as tall as the text inside a status mark. It draws character marks such as `›`, `×`, `+` and `…` in Ioskeley Mono in a one-character-wide cell; a mark the font lacks, such as the check, is a Carbon icon instead. Large decorative icons use the coverage ASCII form.
- Each console page's header has its icon in that form, about 110px wide (80px on a phone), with a soft glow. It assembles when the page opens and plays its motion once, and again when the header is hovered. At rest a faint band of light crosses it, and it lights up near the pointer. Under reduced motion it is a still drawing. It is `AsciiIcon`, from `@haku/ui/lib/ascii/icon`. The same page's icon in the sidebar is a small Carbon icon, dimmer than its label.

## Words

- Sentence case, no exclamation marks.
- Use [GLOSSARY.md](../GLOSSARY.md) terms.
- Errors say what happened and what to do next.
- Headings are uppercase, set by the `heading` variant of `Text`. Everything else, buttons, table heads, tabs and list headers included, is sentence case.
- The one exception is the lockup beside the mark, which is written in capitals: `HAKU.`, or `DESIGN` in the design guidelines.

## Library

`packages/ui` is `@haku/ui`. It follows shadcn's conventions: `components.json` sits in the package, components are added with the shadcn CLI and then restyled in place, and the theme lives in shadcn's CSS variables in `src/styles/globals.css`.

```sh
cd packages/ui
bunx shadcn add <component>   # then restyle it in place
```

The components are shown and documented in `apps/www`, not in the package. Add a demo there, in `apps/www/src/demos/<component>/`, and its page in `apps/www/src/content/design/components/`. Run the site with `bun run --filter @haku/www dev`.

Haku adds `--success`, `--warning`, `--info`, `--glow` and `--glow-k` to shadcn's variables.

## Vocabulary

- **Component:** one primitive, such as a button, a field or a ledger. It lives in `packages/ui/src/components/`.
- **Example:** a piece of product UI composed from components, with a shape of its own, shown as reference code. Examples are copied, not part of the package, and are removed once the console ships its own version ([Examples](#examples)).
- **Variant:** a named look of one component, chosen with the `variant` prop (`outline`, `destructive`).
- **Tone:** the meaning a colour carries, chosen with the `tone` prop of `Text` (foreground, muted, inverse, success, warning, destructive, info). `inverse` is text on a solid primary fill.
- **Status state:** `success`, `error`, `warning`, `info`, `neutral` or `loading`. `StatusGlyph` defines the mark and tone for each state. `StatusMark` and `Status` take the same `state` prop. Use the label to describe what the state means for the resource or operation. For existing resource states, map online to `success`, offline to `error`, degraded to `warning` and maintenance to `info`.
- **Design guidelines:** the design section of `apps/www` (`/design`): the foundations, one page per component and the examples. Its rules are in this document; its pages show them.
- **Primary action:** the one thing a view most wants the user to do. It gets the one filled `default` button; everything else is `outline`.

## Tokens

Every value comes from the theme in `src/styles/globals.css`. Nothing is written as a raw value in a component.

### Colour

Every token is shown in both themes on the [Colors page](../apps/www/src/content/design/colors.mdx) (`/design/colors`).

Both themes define the same names, so use the token and never a palette colour. Dark is the main theme.

| Token | Meaning |
| --- | --- |
| `background`, `foreground` | The page and its default text. |
| `card`, `popover` (and `-foreground`) | Raised surfaces: panels, menus, dialogs. |
| `primary` (and `-foreground`) | The one solid action and the strongest text. |
| `secondary`, `muted`, `accent` (and `-foreground`) | Quiet fills for hover, selection and low-emphasis areas. `muted-foreground` is secondary text. |
| `destructive` | Error and irreversible actions. |
| `success`, `warning`, `info` | State, with `destructive`. Colour only carries meaning. |
| `border`, `input`, `ring` | Dividers and panel edges, control borders, the focus ring. |
| `chart-1` to `chart-5` | Chart series, from strongest to weakest. |
| `sidebar-*` | The console shell: background, text, accent, border and ring. |
| `glow`, `glow-k` | Strength of the rare glow, per theme. Not a colour. |

### Radius and shadow

Corners are square: `--radius` is `0` and the theme has no `rounded-*` utilities. There are no shadows; separate things with a border. The only glow is the rare one named in [Feel](#feel), and it comes from utilities (`status-glow`, `lit-edge`, `lit-edge-floating`, `glow-hover`, and `envelope-glow`), never from `shadow-*`.

### Type

The sizes and tones are shown on the [Typography page](../apps/www/src/content/design/typography.mdx) (`/design/typography`). Icons inherit the surrounding text colour through `currentColor`.

Everything is set in Ioskeley Mono; headings use the `font-heading` token, which points at the same typeface. There are five text sizes: `xs`, `sm`, `base`, `lg` and `2xl`. `Text` writes them; no other file does. Each text variant carries its whole style: size, weight, line height, case and tracking. The roles are `heading` (uppercase, sized by its `level`), `title` (a medium-weight name inside a component), `body`, `muted`, `label`, `caption`, `code` and `stat`, and `numeric` turns on tabular figures. A component sets its text through `textVariants` (`variant`, `size`, `tone`, `numeric`). The lint rejects `font-*`, `leading-*`, `tracking-*`, `uppercase` and `tabular-nums` outside `Text` in apps and in the library's text components. Controls that own their typography (buttons, inputs, menus, tabs and similar) are exempt in `packages/ui/.oxlintrc.json`. Only a library component may set a colour outside `Text`: one that changes with state (`hover:fg-foreground`, `data-active:fg-foreground`) or reaches a child (`[&>svg]:fg-foreground`) uses `fg-<colour token>`, a utility that sets `color` and nothing else, and takes an opacity like any colour (`fg-muted-foreground/60`). The lint rejects `fg-*` outside `packages/ui/src/components`. An app colours text with `<Text tone>`, and colours an icon by placing it inside a `Text` (`<Text render={<span />} tone="muted"><Glyph name="search" /></Text>`), since icons draw in `currentColor`. A state colour an app needs for one of its own screens is a named utility in that app's stylesheet.

### Spacing

Padding, margin, gap, space and inset use these steps and no others: 0, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 10, 12 and 16. Spacing stays numeric (`p-4`, not `p-md`).

### Sizing

Width, height, `size` and max and min sizes take any whole step (`w-72`, `size-5`), a fraction such as `w-1/2`, `full`, or `px` for a 1px hairline. Never a fractional step (`size-3.5`, `h-2.5`) and never an arbitrary value such as `w-[13px]`. `Glyph` owns icon sizing. A value that recurs becomes a named utility in `globals.css` (`w-ch`, `bg-skeleton`), and so does a selector Tailwind cannot name, such as the markup of Recharts or cmdk (`chart-frame`, `command-group`). A value set by an outside constraint, or a 1px hairline, may be written with a lint suppression that gives the reason.

## Components

Every component has a page in the design section of `apps/www` (`/design`), with its live demos, the source of each demo behind "Show code", and its best practices. [`/design/components`](../apps/www/src/routes/design/components/index.tsx) lists them all, and the sidebar lists them under Components; both read the page list in [`nav.ts`](../apps/www/src/design/nav.ts). The pages are the files in [components/](../apps/www/src/content/design/components/), one `.mdx` page each.

Keyboard use stays ordinary: ⌘K, arrow keys, Enter and Esc. The console never shows the state of Haku's own services; they stay transparent to the user.

## Examples

A component is one primitive: a button, a field, a ledger. An example is a piece of product UI composed from components, with a shape of its own: it takes data, not just children.

Examples are reference code. They live in `apps/www/src/examples/` and are shown live under `/design/examples`, each with its source. The package does not export them. Copy one into the app and adapt it; never import it. A component never depends on an example.

Each example is removed from the site once the console implements it, so the site never shows a stale second version of console UI. The examples still waiting for that are tracked in [#176](https://github.com/email-labs/haku/issues/176).

| Example | Use |
| --- | --- |
| `StatTile` | A headline figure on an overview, built on `Card`: sentence-case label (or an uppercase `heading`), `Text` `stat` value, a signed delta (`+12%`) coloured good or bad (`deltaGood` flips it for bounces), an optional `Sparkline`, small print and `children` (such as a `ProgressBar`). `loading` shows skeletons of the same size. |
| `MessageViewer` | The mail reader, composed from other components: subject, a key/value block of the headers (From, To, Cc, Date, Message-ID), SPF, DKIM and DMARC as `StatusGlyph` marks, a `Collapsible` of raw headers, then `Tabs` for Text, HTML and Raw (in a `ScrollArea` with a `CodeBlock`), and the attachments. HTML mail is untrusted: it renders in an `iframe` with `sandbox=""` (no scripts, forms, popups or same-origin) and a Content-Security-Policy that blocks every request except `data:` images, so tracking pixels never load. Keep both when you copy it. |

## Accessibility

- One `h1` per page, from `PageHeader`; on the site's home page the centred callout is the `h1`. Headings never skip a level.
- An icon-only button has an accessible name (`aria-label`).
- Colour is never the only carrier of meaning: pair it with a word or a `StatusGlyph`.
- Focus is always visible. Keep the `ring` outline.
- Motion respects `prefers-reduced-motion`. Give any new animation a fallback.
- Text meets WCAG AA contrast in both themes.
- Everything is reachable and usable by keyboard.

Enforced by: `jsx-a11y` in the lint (with `prefer-tag-over-role`, so a `role` that a native element already gives is an error), the `level` type on `Text`, and review. An automated axe check of the design pages in `apps/www` is [#142](https://github.com/email-labs/haku/issues/142).

## Mistakes to avoid

Each item shows the mistake, then the fix.

**Hand-styled text.** Use `Text` for every visible string.

```tsx
// Wrong
<p className="text-sm text-muted-foreground">Sent 2 minutes ago</p>
// Right
<Text variant="muted" size="sm">Sent 2 minutes ago</Text>
```

**Heading without a level.** A heading needs a `level`; the type check fails without one.

```tsx
// Wrong
<Text variant="heading">Domains</Text>
// Right
<Text variant="heading" level={2}>Domains</Text>
```

**More than one filled button in a view.** One `default` button is the primary action. The rest are `outline`.

```tsx
// Wrong
<Button>Add domain</Button><Button>Export</Button>
// Right
<Button>Add domain</Button><Button variant="outline">Export</Button>
```

**Ad-hoc copy buttons.** Use `CopyField` for a value and `CodeBlock` for source.

```tsx
// Wrong
<code>{host}</code><Button onClick={() => navigator.clipboard.writeText(host)}>Copy</Button>
// Right
<CopyField label="SMTP host" value={host} />
```

**Ad-hoc status icons or dots.** Use `StatusGlyph`, `StatusMark` or `Status`.

```tsx
// Wrong
<span className="size-2 bg-green-500" /> Verified
// Right
<Status state="success">Verified</Status>
```

**`Table` for an ordinary list.** `Ledger` is the default list. `Table` is for dense data.

```tsx
// Wrong
<Table>{mailAccounts.map(/* rows */)}</Table>
// Right
<Ledger>{mailAccounts.map(/* rows */)}</Ledger>
```

**A list that scrolls sideways on a phone.** Give the `Ledger` its `narrowColumns`, and move what does not fit beneath the row's name.

```tsx
// Wrong
<Ledger columns="1fr 9rem 6rem" minWidth="38rem">{/* rows */}</Ledger>
// Right
<Ledger columns="1fr 9rem 6rem" narrowColumns="1fr">{/* rows */}</Ledger>
```

**`Dialog` for a destructive confirmation.** Use `AlertDialog`.

```tsx
// Wrong
<Dialog>Delete this domain?</Dialog>
// Right
<AlertDialog>{/* destructive action, outline cancel */}</AlertDialog>
```

**Custom alert icons.** An `Alert` shows its `StatusGlyph`.

```tsx
// Wrong
<Alert variant="warning"><AlertIcon /></Alert>
// Right
<Alert variant="warning">Check your DNS records.</Alert>
```

**Hard-coded colours, shadows and rounded corners.** Use tokens, borders and square corners.

```tsx
// Wrong
<div className="rounded-lg bg-zinc-900 shadow-md" />
// Right
<div className="border bg-card" />
```

**Arbitrary or off-scale values.** Stay on the scale.

```tsx
// Wrong
<div className="p-2.5 w-[13px]" />
// Right
<div className="p-3 w-4" />
```

**Animation without a reduced-motion fallback.**

```tsx
// Wrong
<div className="animate-pulse" />
// Right
<div className="motion-safe:animate-pulse" />
```

**`ghost` or `secondary` buttons, or a toggle group.** They do not exist. Use `outline`; for several on/off choices use `Checkbox` or `Switch`.

```tsx
// Wrong
<Button variant="ghost">Cancel</Button>
// Right
<Button variant="outline">Cancel</Button>
```

**Uppercase outside headings, and Title Case labels.**

```tsx
// Wrong
<Button>ADD DOMAIN</Button><TabsTrigger>Mail Accounts</TabsTrigger>
// Right
<Button>Add domain</Button><TabsTrigger>Mail accounts</TabsTrigger>
```

**A shadcn component left unstyled, or overwriting a Haku one.** After `bunx shadcn add`, restyle the file to these rules. If it would overwrite an existing component, keep ours.

**HTML mail rendered outside the sandbox.** Mail is untrusted. Render it only in the `MessageViewer` pattern: a sandboxed `iframe` with a strict Content-Security-Policy.

```tsx
// Wrong
<div dangerouslySetInnerHTML={{ __html: message.html }} />
// Right
<iframe sandbox="" srcDoc={withCsp(message.html)} title="Message body" />
```

## Not yet decided

- Light mode's colour and glow pass ([#211](https://github.com/email-labs/haku/issues/211)).
