import { useEffect, useRef, useState } from "react";

/** True once the element has come within `margin` of the viewport (stays true). Without IntersectionObserver, true at once. */
export function useInView<T extends Element>(margin = "400px") {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    if (inView || !ref.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setInView(true);
      },
      { rootMargin: margin },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [inView, margin]);
  return [ref, inView] as const;
}
