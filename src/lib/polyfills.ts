import "core-js/stable/aggregate-error";
import "core-js/stable/array/at";
import "core-js/stable/array/flat";
import "core-js/stable/array/flat-map";
import "core-js/stable/array/find-last-index";
import "core-js/stable/object/from-entries";
import "core-js/stable/promise/any";
import "core-js/stable/promise/all-settled";
import "core-js/stable/promise/with-resolvers";

if (typeof AbortSignal.timeout !== "function") {
  AbortSignal.timeout = (milliseconds: number) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("signal timed out", "TimeoutError")), milliseconds);

    return controller.signal;
  };
}
