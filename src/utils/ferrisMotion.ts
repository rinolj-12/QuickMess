/**
 * Shared math for the "Ferris wheel" list effect: cards shrink, fade and drift slightly as they
 * near the top or bottom edge.
 *
 * Cards at rest must return this exact object. Reanimated compares style values by reference, so a
 * new but equal `transform` array would send an update for every mounted card on every frame.
 */
export const FERRIS_REST = {
  opacity: 1,
  transform: [{ scale: 1 }, { translateY: 0 }] as [{ scale: number }, { translateY: number }],
};

const REST_ZONE = 0.65;
/** Scrolling this far brings the top-edge effect fully in, so an unscrolled list looks level. */
const TOP_EASE_DISTANCE = 120;

export function ferrisCardStyle(
  cardTop: number,
  cardHeight: number,
  scrollY: number,
  viewportHeight: number,
  visibleTop: number,
  visibleBottom: number,
): typeof FERRIS_REST {
  'worklet';
  if (cardTop + cardHeight < scrollY - 40 || cardTop > scrollY + viewportHeight + 40) {
    return FERRIS_REST;
  }
  const center = cardTop + cardHeight * 0.5 - scrollY;
  const viewCenter = (visibleTop + visibleBottom) * 0.5;
  const halfSpan = Math.max(120, (visibleBottom - visibleTop) * 0.5);
  const distance = Math.min(1, Math.abs(center - viewCenter) / halfSpan);
  if (distance <= REST_ZONE) return FERRIS_REST;

  const topEase = center < viewCenter ? Math.min(1, Math.max(0, scrollY) / TOP_EASE_DISTANCE) : 1;
  if (topEase === 0) return FERRIS_REST;

  const edge = ((distance - REST_ZONE) / (1 - REST_ZONE)) * topEase;
  return {
    opacity: 1 - 0.28 * edge,
    transform: [
      { scale: 1 - 0.1 * edge },
      { translateY: (center < viewCenter ? -1 : 1) * edge * edge * 5 },
    ],
  };
}
