/** A five-pointed star as SVG path data, `size` from its middle to each point. It is a little fat, so a number fits inside. */
export function starPath(size: number): string {
  const corners = Array.from({ length: 10 }, (_, index) => {
    const angle = (index * Math.PI) / 5;
    const reach = index % 2 ? size * 0.56 : size;
    return `${(Math.sin(angle) * reach).toFixed(2)} ${(-Math.cos(angle) * reach).toFixed(2)}`;
  });
  return `M${corners.join("L")}Z`;
}
