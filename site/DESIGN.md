---
name: ReviewLens
description: It reads every change. You make the call.
colors:
  stock: "oklch(86% 0.135 92)"
  stock-2: "oklch(81% 0.14 89)"
  stock-3: "oklch(76% 0.13 86)"
  ink: "oklch(21% 0.03 80)"
  ink-2: "oklch(33% 0.045 82)"
  ink-rule: "oklch(21% 0.03 80 / 0.55)"
  command-type: "oklch(95% 0.02 90)"
  bad: "oklch(70% 0.17 25)"
  amber: "oklch(82% 0.15 80)"
  ground: "oklch(17% 0.008 250)"
  ground-2: "oklch(21% 0.009 250)"
  ground-3: "oklch(13.5% 0.007 250)"
  on-ground: "oklch(95% 0.005 250)"
  on-ground-2: "oklch(84% 0.008 250)"
  on-ground-3: "oklch(72% 0.01 250)"
  rule: "oklch(31% 0.01 250)"
  rule-2: "oklch(42% 0.012 250)"
  twine: "oklch(80% 0.035 85)"
  twine-2: "oklch(66% 0.035 80)"
typography:
  display:
    fontFamily: "Host Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.6rem, 1.1rem + 3.6vw, 4.5rem)"
    fontWeight: 700
    lineHeight: 0.98
    letterSpacing: "-0.04em"
  headline:
    fontFamily: "Host Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.1rem, 1.2rem + 2.6vw, 3.5rem)"
    fontWeight: 700
    lineHeight: 1.06
    letterSpacing: "-0.035em"
  title:
    fontFamily: "Host Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.06
    letterSpacing: "-0.02em"
  lead:
    fontFamily: "Host Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.6
  body:
    fontFamily: "Host Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.6
  body-sm:
    fontFamily: "Host Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
  small:
    fontFamily: "Host Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "Host Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    letterSpacing: "0.08em"
  label-dense:
    fontFamily: "Host Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 700
    letterSpacing: "0.08em"
  typed:
    fontFamily: "Atkinson Hyperlegible Mono, ui-monospace, SF Mono, Menlo, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    fontFeature: "\"tnum\", \"zero\""
  command:
    fontFamily: "Atkinson Hyperlegible Mono, ui-monospace, SF Mono, Menlo, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "\"tnum\", \"zero\""
rounded:
  focus: "2px"
  code: "3px"
  control: "4px"
  tag: "6px"
  panel: "8px"
  shot: "10px"
  hole: "50%"
spacing:
  s1: "4px"
  s2: "8px"
  s3: "12px"
  s4: "16px"
  s5: "24px"
  s6: "32px"
  s7: "48px"
  s8: "64px"
  s9: "96px"
  s10: "136px"
  gutter: "clamp(16px, 4vw, 48px)"
components:
  button-install:
    backgroundColor: "{colors.stock}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "6px 14px"
  button-install-hover:
    backgroundColor: "{colors.stock-2}"
  button-install-active:
    backgroundColor: "{colors.stock-3}"
  skip-link:
    backgroundColor: "{colors.stock}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
  nav-link:
    textColor: "{colors.on-ground-2}"
    typography: "{typography.body-sm}"
  nav-link-hover:
    textColor: "{colors.on-ground}"
  command-line:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.command-type}"
    typography: "{typography.command}"
    rounded: "{rounded.control}"
    padding: "10px 10px 10px 12px"
  command-line-large:
    padding: "16px 12px 16px 24px"
  button-copy:
    backgroundColor: "transparent"
    textColor: "{colors.command-type}"
    rounded: "{rounded.code}"
    padding: "0 10px"
    height: "36px"
  button-copy-done:
    textColor: "{colors.stock}"
  tag:
    backgroundColor: "{colors.stock}"
    textColor: "{colors.ink}"
    rounded: "{rounded.tag}"
  tag-stub:
    backgroundColor: "{colors.stock-2}"
    textColor: "{colors.ink}"
    padding: "32px"
  field:
    backgroundColor: "{colors.stock}"
    textColor: "{colors.ink}"
    padding: "10px 12px 12px"
  dial:
    backgroundColor: "{colors.stock}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "16px 24px"
  dial-hole-punched:
    backgroundColor: "{colors.ground}"
    rounded: "{rounded.hole}"
    size: "24px"
  inline-code:
    backgroundColor: "{colors.ground-3}"
    textColor: "{colors.on-ground}"
    rounded: "{rounded.code}"
    padding: "0 4px"
  inline-code-on-stock:
    backgroundColor: "{colors.stock-2}"
    textColor: "{colors.ink}"
    rounded: "{rounded.code}"
    padding: "0 4px"
  ledger-severity-critical:
    textColor: "{colors.bad}"
  ledger-severity-important:
    textColor: "{colors.amber}"
  screenshot:
    backgroundColor: "{colors.ground-2}"
    rounded: "{rounded.shot}"
  chat-transcript:
    backgroundColor: "{colors.ground-3}"
    textColor: "{colors.on-ground-2}"
    rounded: "{rounded.panel}"
    padding: "16px 24px"
---

# Design System: ReviewLens

## Overview

**Creative North Star: "The Inspector's Tag"**

ReviewLens is an inspector who fills in the tag and leaves the signature to you. The site is built from one physical object and its parts: a tie-on inspection tag in conditional-yellow stock, its printed field grid, its punched choices, and its perforated tear-off stub. The tag hangs over the product's own graphite equipment ground, which is where the real interface (the dashboard screenshots) lives. Everything printed on the stock is in warm black ink; everything a machine wrote is typed in mono.

The voice is plain, specific and unhyped. Density is a printed form's: small bold labels, hairline rules, dense definition rows, and generous bands of space between sections. What ReviewLens has done is printed solid; what waits on you is left open (an unpunched hole, a blank sign-off line). The form itself never moves. Only its entries change: the tag settles once on its string at load, and a hole punches when you pick an intensity.

The site rejects the category's default developer-tool page: the dark hero with a terminal mockup and a row of feature cards. Information sits in field grids and ruled sheets, never in cards.

**Key Characteristics:**
- Two materials: graphite ground and yellow tag stock, each owning whole regions.
- Printed in Host Grotesk, typed in Atkinson Hyperlegible Mono.
- One state vocabulary: a punched hole is chosen, an open ring or blank line waits on you.
- Every hole, notch and punch shows the graphite ground through it.
- Flat print, with physical depth only for the hung tag, the lifted screenshots and the holes.
- One motion grammar: things are hung and punched.

## Colors

Two materials and their print: a cool graphite equipment ground, a warm conditional-yellow stock printed in warm black, and two severity signals borrowed from the product's own dashboard.

### Primary
- **Conditional Yellow Stock** (oklch(86% 0.135 92)): the tag's card stock. Fills the hero tag, the "nothing reaches GitHub" band, the back-of-tag conditions and the install close, the intensity dial strip, the install button and the skip link. On graphite it is also the system's own mark colour: the logo eye, the focus ring, the caret, the selection tint (32% mix) and the step numerals on a command strip.
- **Heavy Stock** (oklch(81% 0.14 89)): the reinforced patch around the eyelet, the tear-off stub, inline code on stock, the hover fill of an unpunched hole, and the install button's hover.
- **Pressed Stock** (oklch(76% 0.13 86)): the install button's active state only.

### Secondary
- **Warm Print Ink** (oklch(21% 0.03 80)): all type and heavy rules on stock: headlines, the 2px printed rule under the tag, the dashed perforation, the double-ruled seal, the dotted sign-off line. Also the ground of the command strips, so a command reads as a dark slip on yellow stock.
- **Faded Ink** (oklch(33% 0.045 82)): secondary text on stock: ledes, field labels, fine print, unpunched choices and their rings.
- **Ink Hairline** (oklch(21% 0.03 80 / 0.55)): every hairline on stock: field-grid gaps, definition-row rules, the eyelet's edge.
- **Command Type** (oklch(95% 0.02 90)): warm off-white type on the ink command strips, and the copy button's text and outline (35% alpha at rest, 70% on hover).

### Tertiary
- **Verdict Red** (oklch(70% 0.17 25)): the "Must fix" severity in the issue ledger, bold.
- **Verdict Amber** (oklch(82% 0.15 80)): the "Should fix" severity in the issue ledger.

### Neutral
- **Graphite Ground** (oklch(17% 0.008 250)): the page, the nav strip, and the fill of every hole, notch and punch.
- **Raised Graphite** (oklch(21% 0.009 250)): the backing behind screenshots while they load.
- **Sunk Graphite** (oklch(13.5% 0.007 250)): inline code and the chat transcript panel on graphite.
- **Graphite White** (oklch(95% 0.005 250)): headings and primary text on graphite.
- **Graphite Grey** (oklch(84% 0.008 250)): body prose and nav links on graphite.
- **Graphite Fine** (oklch(72% 0.01 250)): captions, fine print, the footer, file:line references, and struck-through ledger items.
- **Graphite Rule** (oklch(31% 0.01 250)): band separators, the nav strip's bottom edge, rows of ledgers and sheets.
- **Graphite Rule, Strong** (oklch(42% 0.012 250)): link underlines at rest, the top rule of a sheet, screenshot borders, the scrollbar thumb.
- **Twine** (oklch(80% 0.035 85)) and **Twine Shade** (oklch(66% 0.035 80)): only the tag's string, as a three-stop gradient across each 3px strand.

### Named Rules

**The Stock Owns Regions Rule.** Yellow is a material, not a highlight. It appears as whole regions or printed objects you could tear off, and as the system's own marks (eye, focus, caret, step numerals). It never colours a word of prose or a heading on graphite.

**The Ink On Stock Rule.** On stock, every text colour and rule comes from the ink family (ink, faded ink, ink hairline). No graphite neutral and no grey ever sits on yellow; focus rings and selection switch to ink inside stock regions.

**The Verdict Only Rule.** Red and amber appear only as severity labels. Colour on this site is the stock, the graphite, or a verdict, nothing else.

## Typography

**Display Font:** Host Grotesk (with ui-sans-serif, system-ui, sans-serif), self-hosted variable, weights 300 to 800
**Body Font:** Host Grotesk
**Label/Mono Font:** Atkinson Hyperlegible Mono (with ui-monospace, SF Mono, Menlo, monospace), self-hosted, weights 400 to 500

**Character:** A firm, slightly compressed grotesk does all the printing: tight-tracked bold heads like a tag's die-cut headline, and calm body prose. The hyperlegible mono is the typewriter that fills the form in, with tabular, slashed-zero numerals.

### Hierarchy
- **Display** (700, clamp(2.6rem, 1.1rem + 3.6vw, 4.5rem), 0.98): the hero headline on the tag only, each sentence on its own line, sized so each holds one line in the landscape tag.
- **Headline** (700, clamp(2.1rem, 1.2rem + 2.6vw, 3.5rem), 1.06): one per section, capped at 12 to 18ch, balanced.
- **Title** (700, 1.5rem, 1.06): the stub's "Install", sub-heads inside a section.
- **Lead** (400, 1.125rem, 1.6): the paragraphs under a section headline.
- **Body** (400, 1.0625rem, 1.6): running prose, and the tag's lede.
- **Body Small** (400, 0.9375rem, 1.5): field entries, stub prose, the conditions, and nav links (at 500).
- **Small** (400, 0.875rem): captions, fine print, the footer, ledger severities (600).
- **Label** (700, 0.75rem, 0.08em, uppercase): definition-list terms and the dial's legend. **Label Dense** (0.6875rem) is the same voice inside the tag's field grid.
- **Typed** (mono 400, 0.875rem): what ReviewLens wrote into the tag: the pull request, the counts (one per line), "Nothing posted yet".
- **Command** (mono 400, 0.8125rem, 1.5): commands on a strip (0.9375rem on the large strip), file:line references, the chat transcript. Inline code in prose runs at 0.9em and never wraps.

### Named Rules

**The Printed Or Typed Rule.** Host Grotesk is everything printed on the form; Atkinson Hyperlegible Mono is only what a machine typed in: entries, commands, paths, code, file:line. Mono is never a label, a heading or a mood.

**The Printed Label Rule.** Small bold uppercase labels exist only as the term of a field or definition row, in faded ink or graphite. Nothing sits above a headline.

## Layout

A single 1240px column (plus a fluid gutter of clamp(16px, 4vw, 48px) each side) under a sticky 60px nav strip. Sections are full-bleed bands with vertical padding of clamp(80px, 9vw, 136px); graphite bands are separated by a 1px graphite rule, stock bands by the change of material, and the conditions band meets the install band at a perforation.

Inside a band, the grid is asymmetric two-column: text 5 to the visual's 7 (or 4 to 8 for a sheet with a sticky title, 7 to 5 for a screenshot beside prose), gaps of 48 to 64px. A pair of screenshots on stock staggers the second down by 96px. Prose is capped by measure in ch, never by the column: section intros stop at 64ch, and nothing runs past 75ch.

The hero tag is a three-column grid: a 100px eyelet column, the main print, and a stub of at least 300px (30%), at least 560px tall.

Spacing uses a 4px-based ten-step scale (4, 8, 12, 16, 24, 32, 48, 64, 96, 136). Groups sit tight (4 to 16px inside a field or row), separations are generous (48 to 96px between blocks, 136px between bands).

Responsive behaviour:
- **64rem:** two-column splits, the sheet and the screenshot pair stack to one column; the sheet's title stops sticking.
- **60rem:** the tag turns portrait: eyelet at the top centre, the stub at the bottom behind a horizontal perforation, chamfers on the two top corners (40px), one strand of twine.
- **52rem:** nav links collapse to the install button alone; the screenshot pair and the footer stack.
- **40rem:** the tag's field grid goes two-up, definition rows stack term over value, the four-field grid goes single-column.
- **Coarse pointers:** copy buttons grow to 44px tall and 56px wide.

## Elevation & Depth

The page is flat print. Depth is physical and only where an object is: the hung tag casts a soft shadow that follows its die-cut silhouette, screenshots lift off the ground, and holes go in rather than up. Everything else is separated by hairline rules and by the change between graphite and stock.

### Shadow Vocabulary
- **Hung tag** (`filter: drop-shadow(0 22px 26px oklch(5% 0.01 250 / 0.55)) drop-shadow(0 2px 3px oklch(5% 0.01 250 / 0.5))`): the hero tag only. A filter, not a box shadow, so it follows the chamfered clip path.
- **Lifted screenshot** (`box-shadow: 0 30px 60px -30px oklch(0% 0 0 / 0.8)`): screenshots on graphite.
- **Lifted screenshot on stock** (`box-shadow: 0 24px 40px -24px oklch(30% 0.08 75 / 0.75)`): screenshots on yellow, the shadow tinted warm.
- **Punched hole** (`box-shadow: inset 0 2px 3px oklch(0% 0 0 / 0.75)`): a chosen dial position and the eyelet's hole (0.7 alpha); the small verdict punch uses `inset 0 1.5px 2px`.

### Named Rules

**The Hung Object Rule.** Only the tag and the screenshots cast shadows, and only downward with a soft blur. No card, button or panel is ever lifted.

**The Holes Go In Rule.** Depth on the form is subtractive: a punch, the eyelet and the stub's notches are cut through to the ground, with an inset shadow on their top edge.

## Shapes

The tag is a die-cut object: on desktop, its eyelet end has two 56px chamfers and its far end has 6px corners; in portrait, the chamfers move to the top. The stub is divided from the tag by a 2px dashed ink perforation with a half-circle notch (22 to 24px) cut out at each end; the same perforation, notches at the page edges, divides the conditions band from the install close.

Round is reserved for holes: the eyelet (70px patch with a 28px hole), verdict punches (13px), dial holes (24px, 2px ink ring when open). Everything else is nearly square: 3px for inline code and the copy button, 4px for controls and command strips, 8px for the transcript panel, 10px for screenshots. Lines are hairlines (1px) for grids and rows, 2px for printed rules and perforations, 1.5px dotted for the sign-off line, and one 4px double rule for the seal.

**The Holes Show Ground Rule.** Every hole, notch and punch is filled with the graphite ground colour, so it reads as cut through the stock, never as a dark dot printed on it.

## Components

### Buttons
Printed and plain: a solid block of stock, or an outline on an ink strip. No shadows, no lift.
- **Shape:** squared (4px) for the install button, 3px for copy.
- **Install (primary):** stock with ink type, 600 weight, 6px 14px. Hover goes to heavy stock, active to pressed stock, over 160ms.
- **Copy (on a command strip):** transparent with command-type text and a 1px command-type outline at 35% alpha, at least 36px tall, 0.75rem 600. Hover strengthens the outline to 70% and adds an 8% fill; active a 16% fill. When done it reads "Copied" in stock with a stock outline for 2 seconds, or "Selected" when the clipboard is refused and the command is selected instead. Hidden without JavaScript; the command then selects in one click.
- **Focus:** a 2px ring offset 3px with 2px corners, stock on graphite and ink on stock.

### Links
Underlined at 1px with a 0.2em offset. The underline sits in the strong graphite rule (or ink hairline on stock) at rest and takes the text colour on hover, over 160ms. Nav links hide their underline until hover.

### Navigation
A sticky 60px strip on graphite with a 1px bottom rule: the eye mark and wordmark (700, 1.125rem) at left, section links in body-small graphite grey at right, ending in the install button. Below 52rem only the mark and the install button remain.

### The Tag (signature)
The hero is a landscape tie-on tag in stock, rotated -1.1deg from its eyelet (-0.6deg in portrait), hung by two 3px strands of twine that rise out of the top of the page behind the nav strip. On load it settles once from -4deg over 1400ms on an exponential ease-out (cubic-bezier(0.16, 1, 0.3, 1)), from an already visible default. Its parts, left to right: the reinforced eyelet; the print (the display headline, a lede in faded ink, the field grid, and a 2px ink rule with the tag's printed footer); and, past the perforation, the heavy-stock stub holding the install commands and requirements.

### Field Grid
A printed form drawn by its own gaps: cells of stock separated by 1px of ink hairline showing through, inside a 1px ink-hairline frame. Each cell has a dense label over a typed entry. The verdict cell spans two columns and holds three choices: a 13px open ring in faded ink, or a punched hole in graphite with the choice in bold ink. The sign-off cell is a blank dotted line with "Nothing posted yet" typed under it. A four-up version, with larger labels and body entries, lists what the page's buttons do.

### Command Strip
A numbered list of commands, each on its own ink slip (4px corners) on the stock: the step number in mono stock, the command in mono command-type that selects whole on click, and a copy button at the end. A long command wraps before its argument, never inside it.

### Intensity Dial (signature interaction)
A stock strip (4px corners) holding a printed legend and three radio positions, each a 24px hole with a 2px ink ring and a 44px tall label. Hovering fills the ring with heavy stock; choosing punches it through to graphite with an inset shadow, landing from half scale over 180ms. The issue ledger below answers with CSS only: items outside the chosen intensity turn graphite-fine and struck through over 220ms, and a visually hidden "not reported" note joins them for screen readers. Works without JavaScript.

### Ledgers and Sheets
Lists are ruled, not boxed: a top rule, then one row per item with a hairline under it. The issue ledger runs severity (small, 600; red bold or amber where it matters, graphite fine otherwise), the issue, and a mono file:line. Definition sheets run a bold term against its value, and on stock the term becomes a printed label. The spoken-commands list sets each quote in 500 weight with curly quotes, the reply under it in graphite fine.

### Screenshots
The product's own interface, framed by a 1px strong graphite rule (ink hairline on stock) with 10px corners, lifted by the screenshot shadow, captioned in small graphite fine (faded ink on stock). Phone-width crops swap in below 40rem.

### Seal
A single hard guarantee is stamped, not highlighted: bold 1.125rem ink inside a 4px double ink rule, at most 46ch.

## Do's and Don'ts

### Do:
- **Do** give stock whole regions (a tag, a band, a strip, a button) and keep every colour on it in the ink family.
- **Do** set what a machine wrote (entries, commands, paths, file:line) in Atkinson Hyperlegible Mono with tabular, slashed-zero numerals, and everything else in Host Grotesk.
- **Do** show a choice as a punched hole and anything waiting on the reader as an open ring or a blank line.
- **Do** fill every hole and notch with the graphite ground colour (oklch(17% 0.008 250)) and give it an inset shadow on its top edge.
- **Do** draw grids with 1px gaps over the hairline colour, and lists as ruled rows under a top rule.
- **Do** theme the browser's own surfaces: a stock focus ring (ink inside stock), stock caret, 32% stock selection (22% ink on stock), graphite scrollbar.
- **Do** keep motion to things being hung and punched, on cubic-bezier(0.16, 1, 0.3, 1), and switch it all off under reduced motion.

### Don't:
- **Don't** build feature cards, a dark hero with a terminal mockup, or any row of same-size boxes; use a field grid or a ruled sheet.
- **Don't** put a label above a headline; labels only name a field or a definition row.
- **Don't** use grey or graphite neutrals on stock, or yellow for emphasis in prose on graphite.
- **Don't** use red or amber outside a severity or verdict.
- **Don't** use mono for labels, headings or atmosphere.
- **Don't** lift buttons, panels or rows with shadows; only the tag and screenshots cast them.
- **Don't** animate the form itself; only its entries change.
