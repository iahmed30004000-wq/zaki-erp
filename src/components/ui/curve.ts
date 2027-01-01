/** A smooth line through the points that never goes past them (monotone cubic): a curve that dips under a real figure would be a lie. */
export function curve(pts: [number, number][]): string {
  if (pts.length === 0) return '';
  const at = (x: number, y: number) => `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`;
  if (pts.length === 1) return `M ${at(pts[0][0], pts[0][1])}`;
  const n = pts.length;
  const dx = pts.slice(1).map((p, i) => p[0] - pts[i][0] || 1);
  const slope = pts.slice(1).map((p, i) => (p[1] - pts[i][1]) / dx[i]);
  const m = pts.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === n - 1) return slope[n - 2];
    if (slope[i - 1] * slope[i] <= 0) return 0;
    return (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / slope[i - 1] + (dx[i] + 2 * dx[i - 1]) / slope[i]);
  });
  let d = `M ${at(pts[0][0], pts[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C ${at(pts[i][0] + h, pts[i][1] + m[i] * h)}, ${at(pts[i + 1][0] - h, pts[i + 1][1] - m[i + 1] * h)}, ${at(pts[i + 1][0], pts[i + 1][1])}`;
  }
  return d;
}
