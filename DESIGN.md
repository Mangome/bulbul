---
name: Bulbul
description: RAW image culling tool for bird photographers
colors:
  deep-gorge-blue: "#214C76"
  clear-sky-blue: "#85BAF2"
  gorge-hover: "#286092"
  gorge-active: "#183B60"
  sky-hover: "#9BCCFF"
  sky-active: "#69A6E5"
  gorge-light: "#E4ECF5"
  sky-light: "rgba(133,186,242,0.15)"
  gorge-vivid: "#2669A9"
  sky-canvas: "#86BFFF"
  review-stage: "#ECEEED"
  review-stage-dark: "#17191B"
  review-tools: "#F7F8F8"
  review-tools-dark: "#202326"
  review-mark: "#2669A9"
  review-mark-dark: "#86BFFF"
  review-eye-frame: "#00FF40"
  review-cursor: "#23303B"
  review-cursor-dark: "#E2E6E9"
  review-preview: "#101215"
  fog-white: "#F0F2F2"
  slate-mist: "#545C64"
  ash-whisper: "#5D656C"
  ink-black: "#1A2025"
  paper: "#F8F9F9"
  on-primary-dark: "#0F2B49"
  parchment: "#E7E9EA"
  charcoal-depth: "#202326"
  shadow-stone: "#34383C"
  border-silver: "#D5D9DB"
  border-dusk: "#383C40"
  forest-calm: "#2E7D4F"
  forest-light: "#E0F0E5"
  canopy-bright: "#5CB870"
  amber-hollow: "#A67B1A"
  amber-light: "#F5ECD4"
  sunbeam: "#E0A830"
  ember-low: "#B33B3B"
  ember-light: "#F5DEDE"
  ember-glow: "#E05A5A"
  panel-frost: "rgba(255,255,255,0.88)"
  panel-frost-dark: "rgba(28,28,30,0.90)"
typography:
  display:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif"
    fontSize: "28px"
    fontWeight: 600
    lineHeight: 1.3
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.3
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.3
  drawer-title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: 1.4
  subtitle:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "normal"
  meta:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.4
  control:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: 1.4
  caption:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: 1.4
rounded:
  photo: "1px"
  xs: "2px"
  pick: "3px"
  sm: "4px"
  md: "6px"
  lg: "8px"
  xl: "10px"
  2xl: "12px"
  3xl: "14px"
  full: "999px"
spacing:
  xs: "3px"
  sm: "6px"
  md: "12px"
  lg: "18px"
  xl: "24px"
  2xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.deep-gorge-blue}"
    textColor: "{colors.paper}"
    rounded: "{rounded.sm}"
    padding: "8px 16px"
    size: md
  button-primary-hover:
    backgroundColor: "{colors.gorge-hover}"
    textColor: "{colors.paper}"
  button-primary-active:
    backgroundColor: "{colors.gorge-active}"
    textColor: "{colors.paper}"
  button-secondary:
    backgroundColor: "{colors.fog-white}"
    textColor: "{colors.ink-black}"
    rounded: "{rounded.sm}"
    padding: "8px 16px"
  button-secondary-hover:
    backgroundColor: "{colors.parchment}"
    textColor: "{colors.ink-black}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.deep-gorge-blue}"
    rounded: "{rounded.sm}"
    padding: "8px 16px"
  button-ghost-hover:
    backgroundColor: "{colors.gorge-light}"
    textColor: "{colors.gorge-hover}"
  badge-primary:
    backgroundColor: "{colors.deep-gorge-blue}"
    textColor: "{colors.paper}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
  badge-success:
    backgroundColor: "{colors.forest-calm}"
    textColor: "#FFFFFF"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
  badge-warning:
    backgroundColor: "{colors.amber-hollow}"
    textColor: "#FFFFFF"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
  toggle-on:
    backgroundColor: "{colors.deep-gorge-blue}"
    textColor: "#FFFFFF"
    rounded: "12px"
    height: "20px"
    width: "36px"
  toggle-off:
    backgroundColor: "{colors.border-silver}"
    rounded: "12px"
    height: "20px"
    width: "36px"
  panel-frosted:
    backgroundColor: "{colors.panel-frost}"
    rounded: "{rounded.lg}"
    padding: "0 16px"
  nav-bar:
    backgroundColor: "{colors.panel-frost}"
    height: "48px"
    padding: "0 16px"
---

# Design System: Bulbul

## 1. Overview

Bulbul helps bird photographers scan a burst, keep promising poses, compare eye detail and export the originals. Photographs keep their aspect ratio, brightness and capture order. The frame corners identify the keyboard target. A blue check and thin border indicate a pick. A pin identifies a reference. The focus score offers guidance and never changes the selection.

Use the layout to show scope. The folder and species sit at the top left. The group overview sits beside the filmstrip. The center switches between burst, single and comparison views. Undo, settings, the cross-group collection and export sit on the right. Group decisions stay next to the group count. Keep explanations in accessible labels, tooltips and contextual help.

## 2. Colors

The palette is organized around a single blue family that shifts character between light and dark modes. In light mode, Deep Gorge Blue grounds the interface with the weight of shadowed water; in dark mode, Clear Sky Blue lifts the same identity into luminous relief. Neutral surfaces carry a faint cool tint that unifies them with the primary family without being obviously blue.

### Primary

Use Deep Gorge Blue (#214C76) with light text (#F8F9F9) in light mode and Clear Sky Blue (#85BAF2) with dark text (#0F2B49) in dark mode. Use `--color-on-primary` for text and symbols on filled primary controls. Use the hover and active tokens to vary the fill during interaction.

### Neutral

Use Paper (#F8F9F9) and Charcoal Depth (#202326) for the drawers. Fog White (#F0F2F2) and the darker #1B1E21 support secondary surfaces. Parchment (#E7E9EA) and Shadow Stone (#34383C) mark hovered controls. Structural borders use #D5D9DB and #383C40.

Primary text uses #1A2025 and #EAEDF0. Secondary text uses #545C64 and #B4BBC1. Use #5D656C and #A1A9B0 for supplementary details such as filenames and score labels.

### Semantic

- **Forest Calm** (#2E7D4F) / **Canopy Bright** (#5CB870): Success states. Check marks, completed indicators, copy-confirmations. The green is muted, not vivid; it signals completion without celebration.
- **Amber Hollow** (#A67B1A) / **Sunbeam** (#E0A830): Warning states. Caution indicators, partial-progress markers. Warm amber that reads as attention, not alarm.
- **Ember Low** (#B33B3B) / **Ember Glow** (#E05A5A): Danger and error states. Delete-confirm buttons, error toasts. Saturated enough to be unmissable, controlled enough not to feel aggressive.

### Named Rules

**The One Family Rule.** The entire chromatic identity is carried by one blue family. No secondary accent, no complementary color, no decorative palette. Semantic colors appear only in their functional roles (success, warning, danger); they are never used decoratively. The blue family is the only color that can appear on an otherwise neutral surface without being tied to a specific semantic function.

**Review surfaces.** Use the CSS variables in `variables.css`. The stage uses `--review-stage` (#eceeed or #17191B), and navigation uses `--review-tools` (#f7f8f8 or #202326). Use `--review-mark` for picks and `--review-cursor` for the active frame. Mark detected eyes with a hollow green square centered on the eye. Use `--review-eye-frame` in both themes. Scale the square with the estimated eye diameter in each view, keeping the stroke 2 px wide and the square at least 14 px across. Single view uses a neutral dark surround.

## 3. Typography

Use the system font stack in `--font-family`. On Windows prefer Segoe UI Variable Text for Latin text and Microsoft YaHei UI for Chinese.
**No display font.** A single well-tuned sans carries every role: headings, body, labels, data, and UI controls.

**Character:** The typeface is invisible by design. It borrows the user's platform native, so it feels like it belongs on their machine from the first launch. No personality to notice, no quirks to overcome. The hierarchy does the work; the font stays out of the way.

### Hierarchy

- **Display** (semibold 600, 28px, 1.3): Dialog titles and hero headings. Rare in a culling tool; appears only in About and onboarding.
- **Headline** (semibold 600, 24px, 1.3): Major page headings. Drawer titles use 18px and section labels use 13px.
- **Title** (semibold 600, 20px, 1.3): Subsection headers. Rare; the app's information density favors compact labels over hierarchical headings.
- **Body** (normal 400, 15px, 1.6): Prose content, descriptions, and general reading text. Max line length 65ch where applicable. This is also the root font size.
- **Label** (medium 500, 13px, 1.4): UI controls, setting row labels, button text, filmstrip metadata. The workhorse size for interactive surfaces. Tabular-nums variant for numeric values (file counts, percentages, dimensions).
- Use 12 px or larger for review metadata, 13–14 px for controls and 15 px for body text. The 11 px caption is reserved for legacy components.

### CSS Token Mapping

Hierarchy roles map to tokens in `variables.css`: Display → `--font-size-display` (28px), Headline → `--font-size-headline` (24px), Title → `--font-size-title` (20px), Body → `--font-size-body` (15px), Label → `--font-size-label` (13px), Caption → `--font-size-caption` (11px). Three extension steps exist for product density, to be used sparingly: `--font-size-subtitle` (17px, between Body and Title), `--font-size-meta` (12px, auxiliary metadata), `--font-size-micro` (10px, badge counts and tiny indicators).

**Species counts.** Use Title (20px semibold) for the two inline totals. Pair each species name with its photo count on the same baseline. Keep counts right aligned and let long names wrap.

### Named Rules

**The Compact Scale Rule.** The type scale ratio is 1.15-1.2 between steps, not 1.25+. Product UI favors density over dramatic contrast. A 28px heading next to a 13px label creates enough hierarchy; exaggerating the gap would waste vertical space without improving comprehension.

**The Tabular Numbers Rule.** Any numeric value displayed in a data context (file counts, percentages, focal lengths, ISO values) uses font-variant-numeric: tabular-nums. Numbers that shift width on update are a failure of precision.

## 4. Elevation

Bulbul uses a hybrid elevation model: tonal layering for structural hierarchy, and shadows for interactive state feedback. No surface casts a shadow at rest purely to signal its rank; shadows appear only as responses to user action.

The header and filmstrip have stable, opaque backgrounds. Popovers and modal surfaces use elevation. Single-view controls overlay the photo and hide after two seconds of inactivity.

Settings cards and dialog surfaces use tonal layering: they differ from their parent background by one step on the neutral surface scale (Paper vs. Fog White in light mode, Charcoal Depth vs. Shadow Stone in dark mode).

### Shadow Vocabulary

- **Subtle** (`0 1px 2px rgba(0,0,0,0.04), 0 2px 4px rgba(0,0,0,0.06)`): Resting state for primary buttons and badge-primary. Barely perceptible; its absence is more noticeable than its presence.
- **Normal** (`0 2px 4px rgba(0,0,0,0.06), 0 4px 8px rgba(0,0,0,0.1)`): Hover state for primary buttons, resting state for toasts and popovers. Signals "this element can be interacted with."
- **Elevated** (`0 4px 8px rgba(0,0,0,0.1), 0 8px 16px rgba(0,0,0,0.14)`): Hover state for toasts, resting state for province popovers and dialogs. The highest shadow used in normal interaction.
- **Deep** (`0 8px 16px rgba(0,0,0,0.14), 0 16px 32px rgba(0,0,0,0.18)`): Reserved for critical overlays. Currently unused in production; available for future modal stacking.

Dark mode re-tunes shadows instead of merely scaling opacity: blur radii grow while opacity stays restrained (0.35–0.5), avoiding the muddy edges that heavy shadows produce on dark surfaces.

### Named Rules

**The Resting-Flat Rule.** Surfaces are flat at rest. Shadows appear only as a response to state: hover, focus, or elevation from a popover. A card sitting in a settings panel has no shadow; a toast hovering over the canvas does.

## 5. Components

Every interactive component is tactile and responsive: hover states brighten surfaces, active presses trigger a scale-down with bounce easing, and focus rings follow the global 2px primary-color outline. Transitions are fast (120ms standard, 200ms for larger state changes).

Easing is tokenized; choose by scenario, never improvise:

- **--ease-standard** (`cubic-bezier(0.4, 0, 0.2, 1)`): default state transitions (hover, focus, color shifts)
- **--ease-out-quint** (`cubic-bezier(0.22, 1, 0.36, 1)`): entrances and reveals (dialogs, progress advance, staggered appearances)
- **--ease-swift** (`cubic-bezier(0.25, 1, 0.5, 1)`): micro-interactions (thumbnails, filmstrip feedback, small icon states)
- **--ease-bounce** (`cubic-bezier(0.34, 1.56, 0.64, 1)`): active press feedback only

### Buttons

- **Shape:** Tightly rounded (4px radius), no rounded corners as identity. Compact and functional.
- Primary buttons use the theme’s primary fill and matching text. Export uses a compact text label.
- **Secondary:** Fog White background, Ink Black text, border-silver border. Hover upgrades to Parchment background with subtle shadow. No decorative borders.
- **Ghost:** Transparent background, Deep Gorge Blue text. Hover fills with Gorge Light. Used for non-critical actions, tool toggles, and inline triggers.
- **Focus-visible:** 2px solid primary outline, offset 1px. Identical across all variants.
- **Disabled:** 50% opacity, not-allowed cursor, no transform on press.

### Tool Buttons

- **Shape:** 32px square, 6px radius. Slightly rounder than action buttons for visual distinction.
- **Default:** Transparent background, Slate Mist icon. Hover: Parchment background, Ink Black icon. Active: scale(0.92), more pronounced than action buttons.
- **Active state:** Gorge Light background, Deep Gorge Blue icon. Indicates a toggle is engaged (e.g., loupe mode, bird detection overlay).

### Badge

- **Shape:** Pill (999px radius). Min-width 20px, height 20px. Always centered text.
- Primary badges use the same background and text colors as primary buttons.
- **Success / Warning:** Forest Calm / Amber Hollow background, white text. Used for completion and caution indicators.
- **Default:** Fog White background, Slate Mist text, border-light outline. For non-critical metadata.
- **OnPrimary:** White 25% opacity background, white text. Nested inside primary buttons to add counts (e.g., "Export (3)").

### Toggle

Use a 36 × 20 px track with a 16 px knob and 16 px travel. Keep the clickable area at least 36 px high. Use the neutral track for off and the primary fill for on.

### Review workspace

- The desktop header is 52 px high. Group controls and comparison controls share the 74 px filmstrip. A line under the thumbnail marks the current group. Below 960 px, place group actions above the photos and keep the overview in the header.
- In burst view at 960 × 620 or larger, groups of up to six frames have 28 px captions. Place the frame number, filename, score and pick mark below the image. Hide the filename first when space runs short. Use 1 px corners on photos and 8 px between frames.
- For longer bursts and smaller windows use one 38 px information row. At 1280 × 800 the default grid fits twelve 3∶2 landscape photographs. Detail density favors larger images and virtual scrolling.
- Use equal observation slots in comparison view, stacked on narrow screens. From 960 px wide, reserve 62 px above the tallest frame in the group. Align focus and eye scores across the center gap. Keep the reference and scores in place when swapping between portrait and landscape candidates.
- Point and press Z or activate the crosshair to set the linked crop. Map the target relative to the detected bird when possible. Keep the crop stable through later classification updates.
- Only the shared photograph can move between modes, for up to 200 ms. Stepping through images replaces the pixels immediately. Respect reduced motion in CSS, Motion and the Web Animations API.

### Settings Panel

- Settings and species share a right drawer up to 382 px wide with up to 24 px of horizontal padding. Use an 18 px title and a 28 px close button. Return keyboard focus to the opening control.
- Separate settings sections with hairlines. Keep labels on the left and values or switches on the right. Use tabular figures for numeric values.

### Species Panel

- Use a 4∶3 crop of the first matching photo, centered on that species in the displayed orientation. Clicking the row opens the same photo. Keep unidentified photos in a separate final row.
- Align picked and total counts under persistent column headings. Count each species once per photograph. Use 72 × 54 px previews in longer lists. For up to four results, give the photos more space. A single result uses the full content width.
- Keep the region control and confidence threshold visible while scrolling. Region search occupies the list area and returns to the same scroll position when dismissed.

### Dialogs

- **About Dialog:** 300px wide, 14px radius (the largest radius in the system), fine border, elevated shadow. Spring entrance (scale 0.95 to 1, y: 4px to 0). App icon at 72px with 16px radius.
- Use a full-window backdrop for modal actions. Short exports go directly to a receipt. Longer copies show progress above the filmstrip.

### Filmstrip Items

Show groups in burst view and candidates in comparison. Mark the current thumbnail with a dot, picks with a blue check and skipped groups with a dash. Virtualize both the strip and group overview. Pin cached bitmaps only while their previews are mounted.

### Toast

- **Shape:** 6px radius, 300-420px width, normal shadow (upgrades to elevated on hover).
- **Icon:** 22px circle in semantic color with white icon.
- **Behavior:** Hover pauses auto-dismiss timer. Close button at 20px with 3px radius.
- **Duration:** Fast (3s for success), slow (5s for error/warning).

## 6. Do's and Don'ts

### Do:

- **Do** use the Deep Gorge Blue (#214C76) / Clear Sky Blue (#85BAF2) family exclusively for primary actions, active states, and selected indicators. Its rarity is its authority.
- **Do** respond to every interaction within 120ms. The transition-fast token (120ms) is the ceiling for hover and focus feedback; 200ms for larger state changes.
- Keep controls clear of the subject. Use the photo edge for file details and the filmstrip for navigation.
- Give action buttons 80 ms of press feedback. Keep the photograph still when its selection changes.
- **Do** use tabular-nums for any numeric value that updates in place. Shifting column widths are a precision failure.
- **Do** tint neutral surfaces with a faint cool undertone (the blue family at 8-15% opacity) rather than using pure gray or pure white.
- **Do** respect prefers-reduced-motion: disable all transitions and animations when the user has indicated this preference.

### Don't:

- **Don't** build interfaces that resemble Adobe Lightroom: heavy chrome, nested panel trees, feature density as dominance. Bulbul is a focused culling tool, not a full editing suite.
- **Don't** build interfaces that resemble Google Photos: consumer-grade simplicity that sacrifices professional precision. Bulbul's users need star ratings, focus scores, and EXIF data, not "nice photo" sentiment.
- **Don't** build interfaces that resemble traditional file managers: utilitarian grids with no design intention, no visual hierarchy, no respect for the content. Every surface should feel considered.
- **Don't** build interfaces that resemble SaaS dashboards: metric cards with big numbers, gradient accents, progress rings, or hero-stat templates. Data serves decisions, not decoration.
- **Don't** add shadows to surfaces at rest. Shadows are interactive feedback only. A static card in a settings panel is flat; a hovering toast over the canvas casts a shadow.
- **Don't** use gradient text (background-clip: text with gradients). Use weight or size for emphasis, not color theatrics.
- **Don't** use border-left or border-right greater than 1px as a colored accent stripe on cards, list items, or alerts. Use background tints or full borders instead.
- Keep the photo stage and the navigation surfaces opaque.
- **Don't** use pure black (#000000) or pure white (#FFFFFF) as intentional surface colors when they appear alone. Tint every neutral toward the brand hue. The only exception is the dark-mode primary background (#000000), which serves as the canvas-adjacent surface.
- **Don't** improvise motion. Durations must come from the 80/120/200/300ms scale, easings from the four tokenized curves, enter distances from {4px, 8px}. No spring parameters, no stagger choreography (WelcomePage first-screen excepted), no layout animations, no counting/rolling numbers. Motion values live in the token matrix only; see docs/design-proposals/proposal-a/design-language.md for the binding motion spec.
