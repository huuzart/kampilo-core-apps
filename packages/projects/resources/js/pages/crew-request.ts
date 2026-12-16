export async function crewRequest<T>(url: string, method = "GET", payload?: unknown): Promise<T> {
  const csrf = document.cookie
    .split("; ")
    .find((part) => part.startsWith("XSRF-TOKEN="))
    ?.slice("XSRF-TOKEN=".length);
  const response = await fetch(url, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      Accept: "application/json",
      ...(payload === undefined ? {} : { "Content-Type": "application/json" }),
      ...(csrf ? { "X-XSRF-TOKEN": decodeURIComponent(csrf) } : {}),
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as {
      errors?: Record<string, string[]>;
    } | null;
    const messages = data?.errors && Object.values(data.errors)[0];
    throw new Error(
      response.status === 409
        ? "Iemand bewaarde intussen een wijziging. Herlaad de pagina en probeer opnieuw."
        : [401, 403, 404].includes(response.status)
          ? "Je hebt geen toegang tot deze gegevens of de selectie is niet meer beschikbaar."
          : (messages?.[0] ?? "De selectie kon niet worden verwerkt. Controleer de invoer."),
    );
  }

  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

export const crewError = (reason: unknown) =>
  reason instanceof Error ? reason.message : "De actie kon niet worden uitgevoerd.";
