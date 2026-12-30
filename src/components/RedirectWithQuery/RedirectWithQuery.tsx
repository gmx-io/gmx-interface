import { Redirect, useLocation } from "react-router-dom";

type Props = {
  to: string;
  from?: string;
  exact?: boolean;
};

export function mergeRedirectToWithSearch(to: string, currentSearch: string): string {
  const normalizedCurrent = currentSearch.startsWith("?") ? currentSearch.slice(1) : currentSearch;
  if (!normalizedCurrent) {
    return to;
  }

  const hashIndex = to.indexOf("#");
  const withoutHash = hashIndex >= 0 ? to.slice(0, hashIndex) : to;
  const hash = hashIndex >= 0 ? to.slice(hashIndex) : "";

  const queryIndex = withoutHash.indexOf("?");
  if (queryIndex < 0) {
    return `${withoutHash}?${normalizedCurrent}${hash}`;
  }

  const pathname = withoutHash.slice(0, queryIndex);
  const targetQuery = withoutHash.slice(queryIndex + 1);

  const merged = new URLSearchParams(normalizedCurrent);
  const targetParams = new URLSearchParams(targetQuery);
  targetParams.forEach((value, key) => {
    merged.set(key, value);
  });

  const mergedString = merged.toString();
  return `${pathname}${mergedString ? `?${mergedString}` : ""}${hash}`;
}

export function RedirectWithQuery({ to, exact, from }: Props) {
  const { search: reactSearch } = useLocation();

  const queryParams = reactSearch || window.location.search;

  return <Redirect exact={exact} from={from} to={mergeRedirectToWithSearch(to, queryParams)} />;
}
