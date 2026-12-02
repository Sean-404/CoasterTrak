import type { Coaster } from "@/types/domain";
import { cleanCoasterName } from "@/lib/display";
import { coasterLifecycle, isCoasterDefunct, isParkDefunct } from "@/lib/coaster-status";
import { fmtHeight, fmtSpeed } from "@/lib/units";
import { coasterNote, parkNote } from "@/lib/catalog-notes";
import { COMMUNITY_MIN_CONTRIBUTORS, type CommunityCoasterStats } from "@/lib/community-stats";
import { PARK_REVIEWS_INDEX_MIN } from "@/lib/park-reviews";

const IMPERIAL = "imperial" as const;

function joinWithAnd(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export function coasterStatCount(coaster: Coaster): number {
  let n = 0;
  if (coaster.image_url) n += 1;
  if (coaster.height_ft != null) n += 1;
  if (coaster.length_ft != null) n += 1;
  if (coaster.speed_mph != null) n += 1;
  if (coaster.inversions != null) n += 1;
  if (coaster.duration_s != null) n += 1;
  if (coaster.opening_year != null) n += 1;
  return n;
}

/** Community stats keyed by coaster id, as returned by getCommunityStatsById (null when unavailable). */
export type CommunityStatsLookup = ReadonlyMap<number, CommunityCoasterStats> | null | undefined;

/**
 * Whether a coaster page has content of CoasterTrak's own, which is what earns it a
 * place in the index. Catalog facts (Wikidata measurements, Wikipedia photos) and rider
 * counts alone are not enough: they read the same as every other catalog site. It needs
 * a hand-written note, or star ratings from enough members to be shown publicly.
 */
export function isCoasterCatalogSubstantial(
  coaster: Pick<Coaster, "id">,
  communityStats?: CommunityStatsLookup,
): boolean {
  if (coasterNote(coaster.id)) return true;
  const ratingCount = communityStats?.get(coaster.id)?.ratingCount;
  return ratingCount != null && ratingCount >= COMMUNITY_MIN_CONTRIBUTORS;
}

/**
 * A park page is indexable with its own hand-written note, enough approved member reviews,
 * or when any of its coasters is.
 */
export function isParkCatalogSubstantial(
  parkId: number,
  coasters: Pick<Coaster, "id">[],
  communityStats?: CommunityStatsLookup,
  approvedReviewCount = 0,
): boolean {
  if (parkNote(parkId)) return true;
  if (approvedReviewCount >= PARK_REVIEWS_INDEX_MIN) return true;
  return coasters.some((c) => isCoasterCatalogSubstantial(c, communityStats));
}

/**
 * Catalog pages without original content: keep them out of the index, but let crawlers
 * follow their links so pages that do qualify (and the guides) are still discovered.
 */
export const CATALOG_THIN_ROBOTS = { index: false, follow: true } as const;

/**
 * Whether park and coaster detail pages and CoasterGuessr are open to crawlers and linked
 * from the homepage and guides. They are built from Wikidata facts and Wikimedia photos,
 * which AdSense rejected as replicated content even with noindex, because its review looks
 * at every page a visitor can reach. While false, robots.txt blocks them, the sitemap
 * leaves them out, and the homepage, guides and signed-out header stop linking to them. The
 * park, coaster and catalog list pages, whose links all lead to those blocked pages, are
 * noindex and left out of the sitemap too. Everything still works for anyone who opens it.
 *
 * Turn this on once enough catalog pages carry hand-written notes (catalog-notes.ts).
 */
export const CATALOG_DETAIL_CRAWLABLE = false;

/** Robots meta for the park, coaster and catalog list pages while detail pages are blocked. */
export const CATALOG_LIST_ROBOTS = CATALOG_DETAIL_CRAWLABLE ? null : CATALOG_THIN_ROBOTS;

/** robots.txt paths that are blocked while CATALOG_DETAIL_CRAWLABLE is false. */
export const CATALOG_DETAIL_ROBOTS_DISALLOW = ["/parks/", "/coasters/", "/guess"] as const;

/**
 * robots.txt paths blocked for the AdSense crawler (Mediapartners-Google). It ignores the
 * `User-agent: *` group, so the blocks above never reached it: it kept crawling every park
 * and coaster page, and AdSense judged the site on ~1,500 pages of Wikidata facts and
 * Wikimedia photos next to a handful of guides. Ads only run on guides, so the crawler only
 * needs the guides and the site pages. Everything here is either catalog data (list pages
 * included, since "/parks" also covers "/parks/..."), a map or game with little text, or a
 * member page. Unlike the `*` group this stays on even when CATALOG_DETAIL_CRAWLABLE is true,
 * because search indexing and ad review are separate questions.
 */
export const ADSENSE_CRAWLER_DISALLOW = [
  "/parks",
  "/coasters",
  "/guess",
  "/map",
  "/u/",
  "/invite/",
  "/notifications",
] as const;

export type ParkHighlightStats = {
  operatingCount: number;
  defunctCount: number;
  /** Rows with no confirmed lifecycle status — neither operating nor defunct. */
  unconfirmedCount: number;
  isDefunctPark: boolean;
  tallest: { name: string; height: string } | null;
  fastest: { name: string; speed: string } | null;
  typeBreakdown: { type: string; count: number }[];
};

export function computeParkHighlights(coasters: Coaster[]): ParkHighlightStats {
  const lifecycles = coasters.map(coasterLifecycle);
  const defunctCount = lifecycles.filter((s) => s === "Defunct").length;
  const operatingCount = lifecycles.filter((s) => s === "Operating").length;
  const unconfirmedCount = coasters.length - defunctCount - operatingCount;
  const isDefunctPark = isParkDefunct(coasters);

  let tallest: { name: string; height: string; raw: number } | null = null;
  let fastest: { name: string; speed: string; raw: number } | null = null;

  // "Notable rides" should be rides you can still ride, unless the whole park is history.
  const notableCandidates = isDefunctPark ? coasters : coasters.filter((c) => !isCoasterDefunct(c));
  for (const c of notableCandidates) {
    if (c.height_ft != null && (!tallest || c.height_ft > tallest.raw)) {
      tallest = {
        name: cleanCoasterName(c.name),
        height: fmtHeight(c.height_ft, IMPERIAL)!,
        raw: c.height_ft,
      };
    }
    if (c.speed_mph != null && (!fastest || c.speed_mph > fastest.raw)) {
      fastest = {
        name: cleanCoasterName(c.name),
        speed: fmtSpeed(c.speed_mph, IMPERIAL)!,
        raw: c.speed_mph,
      };
    }
  }

  const typeCounts = new Map<string, number>();
  for (const c of coasters) {
    const t = (c.coaster_type || "Unknown").trim();
    if (t === "Unknown" || t === "Other") continue;
    typeCounts.set(t, (typeCounts.get(t) ?? 0) + 1);
  }
  const typeBreakdown = [...typeCounts.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);

  return {
    operatingCount,
    defunctCount,
    unconfirmedCount,
    isDefunctPark,
    tallest: tallest ? { name: tallest.name, height: tallest.height } : null,
    fastest: fastest ? { name: fastest.name, speed: fastest.speed } : null,
    typeBreakdown,
  };
}

/** Unique editorial intro for park pages: CoasterTrak lineup facts, not Wikipedia. */
export function buildParkEditorialIntro(
  parkName: string,
  countryLabel: string | null,
  coasters: Coaster[],
): string {
  const highlights = computeParkHighlights(coasters);
  const parts: string[] = [];

  const location = countryLabel ? `${parkName} in ${countryLabel}` : parkName;

  if (highlights.isDefunctPark) {
    parts.push(
      `${location} is listed as a defunct or historical park in CoasterTrak — all ${coasters.length} cataloged roller coaster${coasters.length === 1 ? "" : "s"} are defunct`,
    );
  } else {
    parts.push(
      `${location} has ${coasters.length} roller coaster${coasters.length === 1 ? "" : "s"} in the CoasterTrak catalog`,
    );
  }

  if (!highlights.isDefunctPark) {
    const statusBits: string[] = [];
    if (highlights.operatingCount > 0) statusBits.push(`${highlights.operatingCount} as operating`);
    if (highlights.defunctCount > 0) statusBits.push(`${highlights.defunctCount} as defunct or historical`);
    if (highlights.unconfirmedCount > 0) {
      statusBits.push(`${highlights.unconfirmedCount} without a confirmed status yet`);
    }
    if (statusBits.length > 1) {
      parts.push(`It lists ${joinWithAnd(statusBits)}`);
    }
  }

  const featureBits: string[] = [];
  if (highlights.tallest) featureBits.push(`${highlights.tallest.name} (${highlights.tallest.height} tall)`);
  if (highlights.fastest && highlights.fastest.name !== highlights.tallest?.name) {
    featureBits.push(`${highlights.fastest.name} (${highlights.fastest.speed})`);
  }
  if (featureBits.length > 0) {
    parts.push(`Notable rides include ${featureBits.join(" and ")}`);
  }

  if (highlights.typeBreakdown.length > 1) {
    const types = highlights.typeBreakdown
      .slice(0, 3)
      .map(({ type, count }) => `${count} ${type.toLowerCase()}${count === 1 ? "" : "s"}`)
      .join(", ");
    parts.push(`The lineup spans ${types}`);
  }

  parts.push(
    highlights.isDefunctPark
      ? "Browse the historical lineup below or open the location on the interactive map"
      : "Browse the full list below, track credits after your visit, or open the park on the interactive map",
  );

  return parts.join(". ") + ".";
}

/** Unique editorial intro for coaster pages: CoasterTrak catalog facts, not Wikipedia. */
export function buildCoasterEditorialIntro(
  coaster: Coaster,
  parkLabel: string | null,
): string {
  const name = cleanCoasterName(coaster.name);
  const typeRaw = (coaster.coaster_type || "").trim();
  const typeLabel =
    !typeRaw || typeRaw === "Unknown" || typeRaw === "Other"
      ? "roller coaster"
      : `${typeRaw.toLowerCase()} roller coaster`;

  const parts: string[] = [];
  let lead = `${name} is a ${typeLabel}`;
  if (parkLabel) lead += ` at ${parkLabel}`;
  if (coaster.manufacturer?.trim()) lead += `, built by ${coaster.manufacturer.trim()}`;
  parts.push(lead);

  const facts: string[] = [];
  const height = fmtHeight(coaster.height_ft, IMPERIAL);
  const speed = fmtSpeed(coaster.speed_mph, IMPERIAL);
  if (height) facts.push(`${height} tall`);
  if (speed) facts.push(`top speed around ${speed}`);
  if (coaster.inversions != null) {
    facts.push(
      coaster.inversions === 0
        ? "no inversions"
        : `${coaster.inversions} inversion${coaster.inversions === 1 ? "" : "s"}`,
    );
  }
  if (facts.length > 0) parts.push(`Catalog stats list it as ${facts.join(", ")}`);

  if (coaster.status?.trim()) {
    if (isCoasterDefunct(coaster)) {
      parts.push(
        coaster.closing_year
          ? `It is listed as defunct (closed around ${coaster.closing_year})`
          : "It is listed as defunct or historical in the catalog",
      );
    } else if (coasterLifecycle(coaster) === "Operating") {
      parts.push("It is listed as operating");
    }
  }

  parts.push("Track it on CoasterTrak after you ride, or open it on the interactive map to plan a visit");
  return parts.join(". ") + ".";
}

