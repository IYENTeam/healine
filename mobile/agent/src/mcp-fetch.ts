export function fetchMcp(signal: AbortSignal): typeof fetch {
  return async (resource, init) => {
    const response = await fetch(resource, {
      ...init,
      redirect: "manual",
      signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      throw new Error("Unexpected ptbook MCP redirect");
    }
    return response;
  };
}
