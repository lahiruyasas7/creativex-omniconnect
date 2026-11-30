export class ProviderError extends Error {
  constructor(
    message: string,
    public ambiguous = false,
  ) {
    super(message);
  }
}
export async function provider(
  url: string,
  token: string,
  init: RequestInit = {},
) {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...init.headers,
      },
      signal: AbortSignal.timeout(18000),
    });
  } catch {
    throw new ProviderError(
      "Provider timeout. Check the source platform before retrying.",
      init.method === "POST",
    );
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.error || (body.code && body.code !== 0))
    throw new ProviderError(
      response.status === 429 ||
        body.error?.errors?.some((e: any) => /quota|rateLimit/i.test(e.reason))
        ? "Platform quota or rate limit reached. Try later."
        : response.status === 401
          ? "Authorization expired. Reconnect this account."
          : `Provider request rejected (${response.status}). Check permissions and account eligibility.`,
      init.method === "POST" && response.status >= 500,
    );
  return body;
}
