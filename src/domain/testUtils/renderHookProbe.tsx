import { render } from "@testing-library/react";
import { useLayoutEffect, type JSXElementConstructor, type ReactNode } from "react";

/** Observe committed hook values with the same DOM renderer that mounts the surrounding providers. */
export function renderHookProbe<Value, Props>(
  useValue: (props: Props) => Value,
  initialProps: Props,
  Wrapper?: JSXElementConstructor<{ children: ReactNode }>
) {
  let latest!: Value;
  let props = initialProps;

  function Probe({ input }: { input: Props }) {
    const value = useValue(input);
    useLayoutEffect(() => {
      latest = value;
    }, [value]);
    return null;
  }

  function element() {
    const probe = <Probe input={props} />;
    return Wrapper ? <Wrapper>{probe}</Wrapper> : probe;
  }

  const view = render(element());
  return {
    result: {
      get current() {
        return latest;
      },
    },
    rerender(next = props) {
      props = next;
      view.rerender(element());
    },
    unmount: view.unmount,
  };
}
