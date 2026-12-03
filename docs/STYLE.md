# Neighborhood studio

Ancestor: a sunny Mediterranean neighborhood barbershop—warm plaster, red barber
pole, brown leather, a handwritten appointment and a playful loyalty card.

Three directions considered:

- **Neighborhood studio (chosen for this implementation):** warm white, vermilion,
  editorial display type, inviting photography, rounded-but-not-pill containers.
- Technical salon console: white/graphite, condensed typography, strict scheduling
  grid. Rejected for this customer-facing preview: operational rather than inviting.
- Pop poster: primary red/yellow, bold geometric lettering, oversized shapes.
  Rejected: too loud for a calm, repeat-use appointment product.

The user said to build with their constraints, rather than waiting for another
style-selection round. This direction is an implementation assumption, not an
explicitly approved visual choice. No Ledger & Ink, dark green sidebar, purple/blue
mesh, glow, or generic dark-first theme.

- DM Serif Display (normal/italic) for editorial French headings.
- DM Sans for working UI, Noto Sans Arabic for Arabic runs. All local, with licenses.
- Warm-white #fcfbf8 base; #272a28 ink; darker terracotta #bf452f for accessible CTAs;
  sage is reserved for loyalty/reward semantics, not a copied dashboard accent.
- The winding 10-stop SVG trail is the signature; 9 stamps + gift endpoint.
- Small reusable Actix SVG imports, not the full icon registry.
- bidi-kit segments strip directional controls and create isolated <bdi> runs.
  Arabic text changes, layout/navigation position does not mirror.
- Clear empty/error/loading/focus states, reduced motion, native focus-trapping
  dialog, camera permission fallback, persistent theme/language/favorites.
