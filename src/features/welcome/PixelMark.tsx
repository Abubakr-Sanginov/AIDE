// The product name drawn from square pixels with a top-to-bottom fade.

const GLYPHS: Record<string, string[]> = {
  A: [".####.", "##..##", "##..##", "######", "##..##", "##..##", "##..##"],
  I: ["####", ".##.", ".##.", ".##.", ".##.", ".##.", "####"],
  D: ["#####.", "##..##", "##..##", "##..##", "##..##", "##..##", "#####."],
  E: ["######", "##....", "##....", "#####.", "##....", "##....", "######"],
};

export function PixelMark({ text }: { text: string }) {
  const cells: { x: number; y: number }[] = [];
  let offset = 0;
  for (const letter of text) {
    const rows = GLYPHS[letter];
    if (!rows) continue;
    rows.forEach((row, y) => [...row].forEach((dot, x) => dot === "#" && cells.push({ x: offset + x, y })));
    offset += rows[0].length + 1;
  }
  return (
    <svg className="focus-pixel-mark" viewBox={`0 0 ${offset - 1} 7`} width={(offset - 1) * 8} height={56} role="img" aria-label={text} shapeRendering="crispEdges">
      <defs>
        <linearGradient id="pixel-mark" x1="0" y1="0" x2="0" y2="7" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6f6f72" />
          <stop offset="1" stopColor="#2a2a2c" />
        </linearGradient>
      </defs>
      {cells.map((c) => (
        <rect key={`${c.x}-${c.y}`} x={c.x} y={c.y} width="1.02" height="1.02" fill="url(#pixel-mark)" />
      ))}
    </svg>
  );
}
