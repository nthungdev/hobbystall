import { useEffect, useState } from "react";

function read(names: readonly string[]): string[] {
  const style = getComputedStyle(document.documentElement);
  return names.map(
    (n) => "hsl(" + style.getPropertyValue("--" + n).trim() + ")",
  );
}

/** Resolved design-token colors for SVG attributes (recharts can't use CSS variables); follows theme changes. */
export function useTokenColors(names: readonly string[]): string[] {
  const key = names.join(",");
  const [colors, setColors] = useState(() => read(names));
  useEffect(() => {
    const list = key.split(",");
    setColors(read(list));
    const observer = new MutationObserver(() => setColors(read(list)));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, [key]);
  return colors;
}
