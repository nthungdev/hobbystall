import { useCallback, useLayoutEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";

export type UrlPatch = Record<
  string,
  string | number | boolean | null | undefined
>;

/** Applies a patch to search params: blank, null, undefined and false delete the key. */
export function applyPatch(
  prev: URLSearchParams,
  patch: UrlPatch,
): URLSearchParams {
  const next = new URLSearchParams(prev);
  for (const [key, value] of Object.entries(patch)) {
    if (
      value === undefined ||
      value === null ||
      value === "" ||
      value === false
    )
      next.delete(key);
    else next.set(key, value === true ? "1" : String(value));
  }
  return next;
}

/** URL search params as page state, so filters and sort can be shared and Back works. */
export function useUrlState(): [
  URLSearchParams,
  (patch: UrlPatch, options?: { replace?: boolean }) => void,
] {
  const [params, setParams] = useSearchParams();
  // `setParams` only knows the params of the last render. A second change can come before that, so changes build on
  // `latest`. `unrendered` lists the own changes not on screen yet; other params come from a link or Back and win.
  const latest = useRef(params);
  const unrendered = useRef<string[]>([]);
  useLayoutEffect(() => {
    const index = unrendered.current.lastIndexOf(params.toString());
    unrendered.current = unrendered.current.slice(index + 1);
    if (index !== -1) return;
    unrendered.current = [];
    latest.current = params;
  }, [params]);
  const update = useCallback(
    (patch: UrlPatch, options?: { replace?: boolean }) => {
      latest.current = applyPatch(latest.current, patch);
      unrendered.current.push(latest.current.toString());
      setParams(latest.current, {
        replace: options?.replace ?? false,
        preventScrollReset: true,
      });
    },
    [setParams],
  );
  return [params, update];
}
