export const DEFAULT_THEME_APPEARANCE = Object.freeze({
  color: "#3f685b",
  shade: 0,
  opacity: 1,
});

export function normalizeThemeAppearance(value) {
  const color = String(value?.color || "").trim().toLowerCase();
  const shade = Number(value?.shade);
  const opacity = Number(value?.opacity);

  return {
    color: /^#[0-9a-f]{6}$/.test(color) ? color : DEFAULT_THEME_APPEARANCE.color,
    shade: Number.isFinite(shade) && shade >= -20 && shade <= 20
      ? shade
      : DEFAULT_THEME_APPEARANCE.shade,
    opacity: Number.isFinite(opacity) && opacity >= 0.3 && opacity <= 1
      ? opacity
      : DEFAULT_THEME_APPEARANCE.opacity,
  };
}
