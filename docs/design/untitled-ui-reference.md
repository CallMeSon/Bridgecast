Reference for rebuilding Untitled PRO components. Colours: use Bridgecast tokens in untitled-theme.css, not the purple values here.

---
version: alpha
name: Untitled UI
description: >-
  A comprehensive Figma UI kit and React component library designed for rapid product development. Untitled UI combines
  a clean, minimalist aesthetic with a vibrant purple accent system to create a professional, developer-friendly design
  language.
colors:
  surface: '#ffffff'
  surface-dim: '#f5f5f5'
  surface-bright: '#ffffff'
  surface-container-lowest: '#fafafa'
  surface-container-low: '#f5f5f5'
  surface-container: '#eeeeee'
  surface-container-high: '#e5e5e5'
  surface-container-highest: '#d4d4d4'
  on-surface: '#171717'
  on-surface-variant: '#525252'
  inverse-surface: '#262626'
  inverse-on-surface: '#f5f5f5'
  outline: '#a3a3a3'
  outline-variant: '#d4d4d4'
  surface-tint: '#7f56d9'
  primary: '#7f56d9'
  on-primary: '#ffffff'
  primary-container: '#f4ebff'
  on-primary-container: '#6941c6'
  inverse-primary: '#b692f6'
  secondary: '#6941c6'
  on-secondary: '#ffffff'
  secondary-container: '#e9d7fe'
  on-secondary-container: '#53389e'
  tertiary: '#22c55e'
  on-tertiary: '#ffffff'
  tertiary-container: '#dcfce7'
  on-tertiary-container: '#166534'
  error: '#dc2626'
  on-error: '#ffffff'
  error-container: '#fee2e2'
  on-error-container: '#991b1b'
  primary-fixed: '#f4ebff'
  primary-fixed-dim: '#e9d7fe'
  on-primary-fixed: '#6941c6'
  on-primary-fixed-variant: '#7f56d9'
  secondary-fixed: '#e9d7fe'
  secondary-fixed-dim: '#d6bbfb'
  on-secondary-fixed: '#53389e'
  on-secondary-fixed-variant: '#6941c6'
  tertiary-fixed: '#dcfce7'
  tertiary-fixed-dim: '#b7e4c3'
  on-tertiary-fixed: '#166534'
  on-tertiary-fixed-variant: '#22c55e'
  background: '#ffffff'
  on-background: '#171717'
  surface-variant: '#e5e5e5'
typography:
  display: { fontFamily: Inter, fontSize: 60px, fontWeight: '700', lineHeight: 68px, letterSpacing: '-0.04em' }
  headline-lg: { fontFamily: Inter, fontSize: 40px, fontWeight: '600', lineHeight: 48px, letterSpacing: '-0.02em' }
  headline-md: { fontFamily: Inter, fontSize: 28px, fontWeight: '600', lineHeight: 36px, letterSpacing: '-0.01em' }
  title-lg: { fontFamily: Inter, fontSize: 20px, fontWeight: '600', lineHeight: 28px, letterSpacing: 0em }
  body-lg: { fontFamily: Inter, fontSize: 18px, fontWeight: '400', lineHeight: 28px, letterSpacing: 0em }
  body-md: { fontFamily: Inter, fontSize: 16px, fontWeight: '400', lineHeight: 24px, letterSpacing: 0em }
  label-md: { fontFamily: Inter, fontSize: 14px, fontWeight: '600', lineHeight: 20px, letterSpacing: 0.01em }
  label-sm: { fontFamily: Inter, fontSize: 12px, fontWeight: '500', lineHeight: 16px, letterSpacing: 0.02em }
rounded: { sm: 0.25rem, DEFAULT: 0.5rem, md: 0.75rem, lg: 1rem, xl: 1.5rem, full: 9999px }
spacing: { unit: 8px, xs: 4px, sm: 12px, md: 24px, lg: 40px, xl: 64px, gutter: 24px, container-max: 1280px }
elevation:
  sm: 0 1px 2px rgba(0, 0, 0, 0.06)
  md: 0 4px 12px rgba(0, 0, 0, 0.08)
  lg: 0 16px 32px rgba(16, 24, 40, 0.08)
layout: { containerMaxWidth: 1280px, gridColumns: 12 }
components:
  button-primary: { backgroundColor: '{colors.primary}', textColor: '{colors.on-primary}', typography: '{typography.label-md}', rounded: '{rounded.md}', padding: 10px 16px, height: 40px, border: none }
  button-primary-hover: { backgroundColor: '#6941c6', textColor: '{colors.on-primary}' }
  button-primary-active: { backgroundColor: '#53389e', textColor: '{colors.on-primary}' }
  button-secondary: { backgroundColor: transparent, textColor: '{colors.primary}', typography: '{typography.label-md}', rounded: '{rounded.md}', padding: 10px 16px, height: 40px, border: 1px solid {colors.outline} }
  button-secondary-hover: { backgroundColor: '{colors.surface-container-low}', textColor: '{colors.primary}' }
  button-ghost: { backgroundColor: transparent, textColor: '{colors.on-surface}', typography: '{typography.label-md}', rounded: '{rounded.md}', padding: 10px 16px, height: 40px, border: none }
  button-ghost-hover: { backgroundColor: '{colors.surface-container-low}', textColor: '{colors.on-surface}' }
  card: { backgroundColor: '{colors.surface}', rounded: '{rounded.lg}', padding: '{spacing.md}', border: 1px solid {colors.outline-variant}, boxShadow: '{elevation.sm}' }
  card-hover: { backgroundColor: '{colors.surface-container-low}', boxShadow: '{elevation.md}' }
  input-field: { backgroundColor: '{colors.surface-container-low}', textColor: '{colors.on-surface}', typography: '{typography.body-md}', rounded: '{rounded.DEFAULT}', padding: '{spacing.sm}', border: 1px solid {colors.outline-variant}, height: 40px }
  input-field-focus: { borderColor: '{colors.primary}', boxShadow: 0 0 0 3px rgba(127, 86, 217, 0.1) }
  badge: { backgroundColor: '{colors.primary-container}', textColor: '{colors.on-primary-container}', typography: '{typography.label-sm}', rounded: '{rounded.full}', padding: 4px 12px, height: 24px }
  badge-success: { backgroundColor: '{colors.tertiary-container}', textColor: '{colors.on-tertiary-container}' }
  list-item: { backgroundColor: transparent, rounded: '{rounded.md}', padding: '{spacing.sm}', textColor: '{colors.on-surface}' }
  list-item-hover: { backgroundColor: '{colors.surface-container-low}', textColor: '{colors.primary}' }
---

## Overview
Minimalist professionalism: clarity, accessibility, developer ergonomics over decoration. Neutral canvas with one accent for interactivity.

## Colors
Neutral-dominant surface stack with a single accent. Primary is for calls to action, active navigation, focus rings and brand-critical interactive elements only; never body text or large surfaces. on-surface for primary text, on-surface-variant for secondary text.

## Typography
Inter only. Eight levels (display to label-sm) as in the tokens. 600 for headings and labels, 400 for body. Weights only 400/500/600/700.

## Layout
12 columns, max 1280px, 24px gutter. Spacing: lg 40px between sections, md 24px card padding, sm 12px list items, xs 4px icon-to-text.

## Elevation & Depth
Depth from soft shadow and borders, not darker colour. Levels: base none; sm for cards/dropdowns; lg for modals/sticky headers. Shadow tinted rgba(16,24,40,...), never pure black.

## Shapes
Radius scale sm 4px, DEFAULT 8px (inputs), md (buttons), lg 16px (cards), xl 24px (modals), full (pills). Do not mix radii within one component family.

## Components
Primary button: accent background, white label-md text, 40px high, 10px 16px padding; hover and active step darker. Secondary: transparent with 1px outline border; hover light surface. Ghost: no border; hover light surface.

## Do's and Don'ts
Do: accent only for CTAs and focus; 24px card padding (12px only for dense layouts); 3px soft accent focus ring on all interactive elements; soft diffuse shadows (max 32px blur); radius hierarchy (small for controls, large for containers).
Don't: accent on body text or large backgrounds; mixed radii in one component family; shadows beyond elevation.lg or pure black; weights outside 400-700; overlays or gradients on the canvas; more than two accent colours in one view.
