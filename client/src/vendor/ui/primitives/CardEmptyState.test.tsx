import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Button, CardEmptyState } from "@devdigest/ui";

afterEach(cleanup);

describe("CardEmptyState", () => {
  it("shows the title and description without an action", () => {
    render(<CardEmptyState title="Nothing here" description="Add something first." />);

    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    expect(screen.getByText("Add something first.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows the action", () => {
    const handleAdd = vi.fn();
    render(
      <CardEmptyState
        title="Nothing here"
        description="Add something first."
        action={<Button onClick={handleAdd}>Add</Button>}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    expect(handleAdd).toHaveBeenCalledTimes(1);
  });
});
