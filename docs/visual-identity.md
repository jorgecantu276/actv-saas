# ACTV visual identity

The owner identified [the staged homepage](https://staging.actv.mx/inicio) as the brand reference. The confirmed example served source 4ac9300. Check [the current release](https://staging.actv.mx/api/version) each time. Record the observed source SHA, local HEAD, route, role and viewport. If the hosted design diverges from the approved example, surface that difference before changing the brand.

## Where the identity lives

- The homepage uses the editorial variant in shared/ui/public-site.module.css. Its scoped palette overrides the global defaults. Inspect computed styles on the rendered page. Looking only at app/globals.css misses the active theme.
- Use actvDisplay from shared/ui/public-type.ts for uppercase headings (Barlow Condensed 800 italic) and Geist for controls, labels and data. Use the ACTV mark on the dark masthead (#151516), white type and the primary violet (#6d28d9) from .campaignPrimary in features/race-discovery/home.module.css. Below the photograph use #fafafa paper, #19191a ink and #dedee0 rules.
- Use ACTV photography from features/race-discovery/race-photography.ts with a legible dark overlay where text overlaps. Keep urgent actions visible and preserve explicit status words independent of color.
- Match staff task density and navigation to /pdv/finanzas#incidencias as a manager. Keep restricted screens within the authenticated staff workflow. Use /inicio for brand decisions, /mi-actv for personal tasks and /carreras for discovery.

## Review before acceptance

Compare the affected candidate with the reference at the same phone and desktop widths. Include a tablet for broad changes. Check the loaded font, logo contrast, primary action, keyboard focus, Spanish labels, overflow and error states. Attach synthetic screenshots and distinguish local checks from hosted acceptance. If a role is unavailable, record the missing comparison. Never store credentials or real participant records in examples.
