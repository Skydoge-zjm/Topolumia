import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { SelectMenu } from "./SelectMenu";

afterEach(cleanup);
it("Agent model selectors support keyboard selection and Escape focus recovery", async () => {
  const change = vi.fn();
  const user = userEvent.setup();
  render(
    <SelectMenu
      ariaLabel="Agent model"
      options={[
        { value: "a", label: "Model A" },
        { value: "b", label: "Model B" },
      ]}
      onChange={change}
    />,
  );
  const trigger = screen.getByRole("combobox", { name: "Agent model" });
  trigger.focus();
  await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
  expect(change).toHaveBeenCalledWith("b");
  expect(trigger).toHaveTextContent("Model B");
  expect(trigger).toHaveFocus();
  await user.keyboard("{ArrowDown}{Escape}");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(trigger).toHaveFocus();
});

it("floats outside clipping containers and jumps to options by their first letter", async () => {
  const change = vi.fn();
  const user = userEvent.setup();
  render(
    <div style={{ overflow: "hidden", height: 20 }} data-testid="clip">
      <SelectMenu
        ariaLabel="Outcome"
        options={[
          { value: "all", label: "All outcomes" },
          { value: "applied", label: "Applied" },
          { value: "pending", label: "Pending" },
        ]}
        onChange={change}
      />
    </div>,
  );
  const trigger = screen.getByRole("combobox", { name: "Outcome" });
  await user.click(trigger);
  expect(screen.getByTestId("clip")).not.toContainElement(screen.getByRole("listbox"));
  await user.keyboard("p");
  expect(screen.getByRole("option", { name: "Pending" })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(change).toHaveBeenCalledWith("pending");
  expect(screen.queryByRole("listbox")).toBeNull();
  trigger.focus();
  await user.keyboard("a");
  expect(change).toHaveBeenLastCalledWith("all");
});

it("supports an empty option without exposing an empty Radix item value", async () => {
  const change = vi.fn();
  const user = userEvent.setup();
  render(
    <SelectMenu
      ariaLabel="Status"
      value="pending"
      options={[
        { value: "", label: "All statuses" },
        { value: "pending", label: "Pending" },
      ]}
      onChange={change}
    />,
  );
  await user.click(screen.getByRole("combobox", { name: "Status" }));
  await user.click(screen.getByRole("option", { name: "All statuses" }));
  expect(change).toHaveBeenCalledWith("");
});
