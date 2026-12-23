import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, Route, RouterProvider, Routes } from "react-router-dom";
import { NodeDetailPage } from "./NodeDetailPage";
import { useUiStore } from "@/shared/state/ui";
import { ConfirmHost } from "@/shared/ui/ConfirmHost";
import { UnsavedNavigationGuard } from "@/app/UnsavedNavigationGuard";

let client: QueryClient;
afterEach(() => { cleanup(); client?.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("keeps unsaved note text when navigation is cancelled, and discards only after confirmation", async () => {
  const user = userEvent.setup();
  localStorage.setItem("research-workbench-project", "audit");
  useUiStore.setState({ locale: "en" });
  const node = { id: "note:audit", kind: "note", label: "Audit note", summary: "", status: "active" };
  const block = { id: "block:body", title: "正文", type: "richText", role: "body", order: 0, revision: 1, payload: { format: "plain", body: "Original body" }, representations: [] };
  const detail = { node, core: { nodeName: "Audit note", tags: [] }, bodyBlockId: block.id, contentBlocks: [block], pendingCandidates: [], relations: [], nodeRevision: 1, coreRevision: 1, blockCollectionRevision: 1 };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/collaboration/context") return Response.json({ actor: { id: "auditor" }, permissions: ["*"] });
    if (url.startsWith("/api/research-nodes/")) return Response.json(detail);
    if (url.startsWith("/api/research-relations")) return Response.json({ data: { items: [] }, page: { total: 0, nextCursor: null } });
    return Response.json({ nodes: [node], groups: [], edges: [] });
  }));
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const router = createMemoryRouter([{
    path: "*",
    element: <>
      <UnsavedNavigationGuard />
      <ConfirmHost />
      <Routes>
        <Route path="/topology/nodes/:id" element={<NodeDetailPage />} />
        <Route path="/topology" element={<h1>Topology list</h1>} />
      </Routes>
    </>,
  }], { initialEntries: ["/topology/nodes/note:audit"] });
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.clear(screen.getByRole("textbox", { name: "Note body" }));
  await user.type(screen.getByRole("textbox", { name: "Note body" }), "Unsaved conclusion");
  await user.click(screen.getByRole("link", { name: "Research topology" }));
  await user.click(within(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).getByRole("button", { name: "Keep editing" }));
  expect(screen.getByRole("textbox", { name: "Note body" })).toHaveValue("Unsaved conclusion");
  await user.click(screen.getByRole("link", { name: "Research topology" }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
  await screen.findByRole("heading", { name: "Topology list" });
  expect(screen.queryByRole("textbox", { name: "Note body" })).not.toBeInTheDocument();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});
