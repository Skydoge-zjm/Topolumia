export function BrandMark({ size = 15 }: { size?: number }) {
  return (
    <svg
      viewBox="88 89 336 336"
      width={size}
      height={size}
      color="var(--wb-brand-mark-ring)"
      aria-hidden="true"
      focusable="false"
    >
      <use href="/brand/topolumia-logo-variant-5.svg#topolumia-mark" />
    </svg>
  );
}
