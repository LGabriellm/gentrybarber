import type { PublicSiteResponse } from './schemas';

const safeColorPattern = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const safeRadiusPattern = /^\d{1,2}(?:\.\d{1,2})?(?:px|rem|em)$/;

/** Converts validated GentryHub site tokens into safe CSS custom properties (`--gh-*`). */
export function buildSiteCssVariables(tokens: Record<string, unknown> | undefined): Record<string, string> {
  if (!tokens) return {};
  const vars: Record<string, string> = {};
  const colorMap: Array<[string, string]> = [
    ['primaryColor', '--gh-primary'],
    ['secondaryColor', '--gh-secondary'],
    ['accentColor', '--gh-accent'],
    ['backgroundColor', '--gh-background'],
    ['surfaceColor', '--gh-surface'],
    ['textColor', '--gh-text'],
  ];
  for (const [tokenKey, cssVar] of colorMap) {
    const val = tokens[tokenKey];
    if (typeof val === 'string' && safeColorPattern.test(val.trim())) {
      vars[cssVar] = val.trim();
    }
  }
  if (typeof tokens.borderRadius === 'string' && safeRadiusPattern.test(tokens.borderRadius.trim())) {
    vars['--gh-radius'] = tokens.borderRadius.trim();
  }
  return vars;
}

/** Extracts SEO & canonical metadata ready for Next.js `generateMetadata` or Astro `<head>`. */
export function buildSiteMeta(site: PublicSiteResponse) {
  return {
    title: site.title || site.data.tenant.name,
    description: site.data.tenant.description,
    canonicalUrl: `https://${site.canonicalHost}`,
    whiteLabel: site.data.whiteLabel,
    tenantSlug: site.data.tenant.slug,
  };
}
