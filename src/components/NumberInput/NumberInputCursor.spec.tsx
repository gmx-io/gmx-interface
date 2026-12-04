import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import NumberInput from "./NumberInput";

afterEach(cleanup);

// Edits the field the way a browser does: the edited text first, with the cursor right after the key, then the event.
function editAt(input: HTMLInputElement, editedValue: string, cursor: number) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setValue?.call(input, editedValue);
  input.setSelectionRange(cursor, cursor);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function renderInput(value: string) {
  const passedValues: string[] = [];
  const onValueChange = vi.fn((e: { target: { value: string } }) => passedValues.push(e.target.value));
  const { container } = render(<NumberInput value={value} onValueChange={onValueChange} />);
  return { input: container.querySelector("input") as HTMLInputElement, onValueChange, passedValues };
}

describe("NumberInput cursor on a refused key", () => {
  it("keeps the value and the cursor in place when a letter or symbol is typed mid-number", () => {
    const { input, onValueChange } = renderInput("1234");

    editAt(input, "12a34", 3);

    expect(input.value).toBe("1234");
    expect(input.selectionStart).toBe(2);
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("keeps the cursor in place when a full field refuses another digit", () => {
    const { input, onValueChange } = renderInput("123456789012345");

    editAt(input, "1237456789012345", 4);

    expect(input.value).toBe("123456789012345");
    expect(input.selectionStart).toBe(3);
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("leaves the cursor where it was when Backspace is refused", () => {
    const { input, onValueChange } = renderInput("100");

    editAt(input, "00", 0);

    expect(input.value).toBe("100");
    expect(input.selectionStart).toBe(1);
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("still passes an accepted key on", () => {
    const { input, passedValues } = renderInput("1234");

    editAt(input, "12534", 3);

    expect(passedValues).toEqual(["12534"]);
  });
});
