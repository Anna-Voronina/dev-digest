import { afterEach, describe, expect, it } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import { OverviewTab } from "./OverviewTab";

afterEach(cleanup);

describe("OverviewTab", () => {
  it("shows the PR description", () => {
    renderWithProviders(<OverviewTab prBody="Adds rate limiting." />);

    expect(screen.getByText("Description")).toBeInTheDocument();
    expect(screen.getByText("Adds rate limiting.")).toBeInTheDocument();
    expect(screen.queryByText("No description")).not.toBeInTheDocument();
  });

  it.each([
    ["missing", null],
    ["empty", ""],
    ["only whitespace", " \n "],
  ])("keeps the title and says there is no description when it is %s", (_case, prBody) => {
    renderWithProviders(<OverviewTab prBody={prBody} />);

    expect(screen.getByText("No description")).toBeInTheDocument();
    expect(screen.getByText("Description")).toBeInTheDocument();
  });
});
