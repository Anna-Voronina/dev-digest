import { useState } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Checkbox } from "./Checkbox";

afterEach(() => {
  cleanup();
});

/** Holds the state, as the callers of the controlled checkbox do. */
function StatefulCheckbox({ disabled, onChange }: { disabled: boolean; onChange: (checked: boolean) => void }) {
  const [isChecked, setIsChecked] = useState(false);

  const changeChecked = (checked: boolean) => {
    onChange(checked);
    setIsChecked(checked);
  };

  return <Checkbox checked={isChecked} onChange={changeChecked} label="docs/api.md" disabled={disabled} />;
}

describe("Checkbox", () => {
  it("changes on a click on the box or on its label", () => {
    const onChange = vi.fn();
    render(<StatefulCheckbox disabled={false} onChange={onChange} />);
    const box = screen.getByRole("checkbox");

    fireEvent.click(box);

    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(box).toHaveAttribute("aria-checked", "true");

    fireEvent.click(screen.getByText("docs/api.md"));

    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(box).toHaveAttribute("aria-checked", "false");
  });

  it("ignores a click on the box and on its label when disabled", () => {
    const onChange = vi.fn();
    render(<StatefulCheckbox disabled onChange={onChange} />);
    const box = screen.getByRole("checkbox");

    fireEvent.click(box);
    fireEvent.click(screen.getByText("docs/api.md"));

    expect(box).toBeDisabled();
    expect(onChange).not.toHaveBeenCalled();
    expect(box).toHaveAttribute("aria-checked", "false");
  });
});
