import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { createMemoryRouter, Link, Route, RouterProvider, Routes, useNavigate } from "react-router-dom";
import { useState } from "react";
import { useUnsavedChanges } from "@/shared/ui/useUnsavedChanges";
import { ConfirmHost } from "@/shared/ui/ConfirmHost";
import { UnsavedNavigationGuard } from "@/app/UnsavedNavigationGuard";

afterEach(cleanup);

function DirtyEditor() {
  const [draft, setDraft] = useState("");
  const navigate = useNavigate();
  useUnsavedChanges(true);
  return (
    <main>
      <h1>Editor</h1>
      <label>Draft<input aria-label="Draft" value={draft} onChange={event => setDraft(event.target.value)} /></label>
      <Link to="/next">Leave editor</Link>
      <button type="button" onClick={() => void navigate(-1)}>Go back</button>
    </main>
  );
}

function renderGuardedApp(initialEntries: string[]) {
  const router = createMemoryRouter([{
    path: "*",
    element: <>
      <UnsavedNavigationGuard />
      <ConfirmHost />
      <Routes>
        <Route path="/edit" element={<DirtyEditor />} />
        <Route path="/next" element={<h1>Next page</h1>} />
      </Routes>
    </>,
  }], { initialEntries });
  render(<RouterProvider router={router} />);
  return router;
}

it("keeps the draft after cancel and discards it only after the confirmed route change", async () => {
  const user = userEvent.setup();
  renderGuardedApp(["/edit"]);
  const draft = screen.getByRole("textbox", { name: "Draft" });
  await user.type(draft, "saved later");
  await user.click(screen.getByRole("link", { name: "Leave editor" }));

  const cancelPrompt = await screen.findByRole("alertdialog", { name: "放弃未保存的修改？" });
  await user.click(within(cancelPrompt).getByRole("button", { name: "继续编辑" }));
  expect(screen.getByRole("textbox", { name: "Draft" })).toHaveValue("saved later");

  await user.click(screen.getByRole("link", { name: "Leave editor" }));
  const secondCancelPrompt = await screen.findByRole("alertdialog", { name: "放弃未保存的修改？" });
  await user.click(within(secondCancelPrompt).getByRole("button", { name: "继续编辑" }));

  await user.click(screen.getByRole("link", { name: "Leave editor" }));
  const discardPrompt = await screen.findByRole("alertdialog", { name: "放弃未保存的修改？" });
  await user.click(within(discardPrompt).getByRole("button", { name: "放弃修改" }));
  expect(await screen.findByRole("heading", { name: "Next page" })).toBeInTheDocument();
});

it("blocks imperative browser-history navigation through the same confirmation", async () => {
  const user = userEvent.setup();
  renderGuardedApp(["/next", "/edit"]);
  await user.click(screen.getByRole("button", { name: "Go back" }));
  const prompt = await screen.findByRole("alertdialog", { name: "放弃未保存的修改？" });
  await user.click(within(prompt).getByRole("button", { name: "继续编辑" }));
  expect(screen.getByRole("heading", { name: "Editor" })).toBeInTheDocument();
});
