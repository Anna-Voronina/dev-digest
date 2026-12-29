import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Alert } from "./Alert";

afterEach(() => {
  cleanup();
});

describe("Alert", () => {
  it("is a note for `warning`, with its title and text only", () => {
    render(
      <Alert variant="warning" title="Incomplete index">
        The import graph failed.
      </Alert>,
    );

    expect(screen.getByRole("note")).toHaveTextContent("Incomplete indexThe import graph failed.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("is an alert for `error`, with the action and the details that it was given", () => {
    render(<Alert variant="error" title="Injection detected" action={<button>Recheck</button>} details={<p>Line 3</p>} />);

    expect(screen.getByRole("alert")).toContainElement(screen.getByRole("button", { name: "Recheck" }));
    expect(screen.getByRole("alert")).toContainElement(screen.getByText("Line 3"));
  });
});
