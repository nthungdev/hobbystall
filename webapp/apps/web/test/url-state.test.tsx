import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  MemoryRouter,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { expect, it } from "vitest";
import { useUrlState } from "@/lib/url-state";

function setup(route = "/list") {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter
      initialEntries={[route]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      {children}
    </MemoryRouter>
  );
  const { result } = renderHook(
    () => ({
      update: useUrlState()[1],
      search: useLocation().search,
      navigate: useNavigate(),
      setParams: useSearchParams()[1],
    }),
    { wrapper },
  );
  return result;
}

it("keeps every change made before the page renders again", () => {
  const hook = setup("/list?q=fox");
  act(() => {
    hook.current.update({ type: "buy" });
    hook.current.update({ voided: true });
    hook.current.update({ q: null });
  });
  expect(hook.current.search).toBe("?type=buy&voided=1");
  act(() => hook.current.update({ type: null }));
  expect(hook.current.search).toBe("?voided=1");
});

it("builds on the page's params after Back, a link or another writer", () => {
  const hook = setup("/list?q=fox");
  act(() => hook.current.update({ type: "buy" }));
  act(() => hook.current.navigate(-1));
  expect(hook.current.search).toBe("?q=fox");
  act(() => hook.current.update({ voided: true }));
  expect(hook.current.search).toBe("?q=fox&voided=1");
  act(() => hook.current.navigate("/list"));
  act(() => hook.current.update({ page: 2 }));
  expect(hook.current.search).toBe("?page=2");
  act(() => hook.current.setParams({ page: "3" }));
  act(() => hook.current.update({ type: "sell" }));
  expect(hook.current.search).toBe("?page=3&type=sell");
});

it("ignores an own change that does not change the URL", () => {
  const hook = setup("/list?q=fox");
  act(() => hook.current.update({ q: "fox" }));
  act(() => hook.current.navigate("/list?q=cat"));
  act(() => hook.current.update({ type: "buy" }));
  expect(hook.current.search).toBe("?q=cat&type=buy");
});
