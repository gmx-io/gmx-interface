export function getProviderNameFromUrl(rpcUrl: string) {
  try {
    const parsedUrl = new URL(rpcUrl);

    // the path holds the chain and purpose, so metrics can tell rpc.gmx.io routes apart
    if (parsedUrl.hostname === "rpc.gmx.io") {
      return parsedUrl.hostname + parsedUrl.pathname;
    }

    const hostnameParts = parsedUrl.hostname.split(".");

    if (hostnameParts.length > 2) {
      return hostnameParts.slice(-2).join(".");
    }

    return parsedUrl.hostname;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(`Invalid rpc URL: ${rpcUrl}`);
  }

  return "unknown";
}
