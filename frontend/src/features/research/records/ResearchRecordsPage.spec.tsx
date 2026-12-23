import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { ResearchRecordsPage } from "./ResearchRecordsPage";
import { RecordDetailPage } from "./RecordDetailPage";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("restores the selected record view and filters after opening the create form", async () => {
  const requests: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    requests.push(String(url));
    if (url === "/api/collaboration/context")
      return Response.json({ actor: { id: "owner", serverRole: "s-admin" }, permissions: ["*"] });
    if (url.startsWith("/api/research-records?"))
      return Response.json({ items: [], total: 0, nextOffset: null });
    if (url === "/api/topology") return Response.json({ nodes: [] });
    throw new Error(`Unexpected runtime request ${url}`);
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/records?view=records&record-q=attention&record-type=reading&record-status=confirmed&record-offset=40"]}><Routes>
    <Route path="/records" element={<ResearchRecordsPage />} />
    <Route path="/records/new" element={<RecordDetailPage />} />
  </Routes></MemoryRouter></QueryClientProvider>);

  await waitFor(() => expect(requests.some(url => url.includes("q=attention") && url.includes("type=reading") && url.includes("status=confirmed") && url.includes("offset=40"))).toBe(true));
  expect(screen.getByRole("button", { name: /纪要与记录/ })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click((await screen.findAllByRole("link", { name: "新建记录" }))[0]);
  expect(await screen.findByRole("heading", { name: "新建研究记录" })).toBeInTheDocument();
  const backLink = screen.getByRole("link", { name: "← 研究记录" });
  expect(backLink).toHaveAttribute("href", expect.stringContaining("record-type=reading"));
  expect(backLink).toHaveAttribute("href", expect.stringContaining("record-offset=40"));
  fireEvent.click(backLink);

  expect(await screen.findByRole("textbox", { name: "搜索研究记录" })).toHaveValue("attention");
  expect(screen.getByRole("button", { name: /纪要与记录/ })).toHaveAttribute("aria-pressed", "true");
});
