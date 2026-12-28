import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Alert } from "./Alert";

afterEach(() => {
  cleanup();
});

describe("Alert", () => {
  it("is a note for `warn`, with its title and text only", () => {
    render(
      <Alert tone="warn" title="Incomplete index">
        The import graph failed.
      </Alert>,
    );

    expect(screen.getByRole("note")).toHaveTextContent("Incomplete indexThe import graph failed.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("is an alert for `crit`, with the action and the details that it was given", () => {
    render(<Alert tone="crit" title="Injection detected" action={<button>Recheck</button>} details={<p>Line 3</p>} />);

    expect(screen.getByRole("alert")).toContainElement(screen.getByRole("button", { name: "Recheck" }));
    expect(screen.getByRole("alert")).toContainElement(screen.getByText("Line 3"));
  });
});
