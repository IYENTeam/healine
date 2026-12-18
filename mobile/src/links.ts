export function safeHttps(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}

export function mediaLink(
  raw: string,
  mediaOrigin: string,
): "meal" | "squat" | null {
  const url = safeHttps(raw);
  if (
    !url ||
    url.origin !== mediaOrigin ||
    url.pathname !== "/upload" ||
    !url.searchParams.get("token")
  )
    return null;
  const kind = url.searchParams.get("kind");
  return kind === "meal" || kind === "squat" ? kind : null;
}

export function proseParts(text: string) {
  return text.split(/(https:\/\/[^\s<>()[\]]+)(?=[\s<>()[\]]|$)/g);
}
