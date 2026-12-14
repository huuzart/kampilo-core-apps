export class KitchenRequestError extends Error {
    constructor(
        public readonly status: number,
        message: string,
    ) {
        super(message);
    }

    get accessLost() {
        return [401, 403, 404].includes(this.status);
    }
}

export async function kitchenRequest<T>(
    url: string,
    method = 'GET',
    payload?: unknown,
): Promise<T> {
    const csrf = document.cookie
        .split('; ')
        .find((item) => item.startsWith('XSRF-TOKEN='))
        ?.slice('XSRF-TOKEN='.length);
    const response = await fetch(url, {
        method,
        cache: 'no-store',
        credentials: 'same-origin',
        headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            ...(csrf ? { 'X-XSRF-TOKEN': decodeURIComponent(csrf) } : {}),
        },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    if (!response.ok) {
        const data = (await response.json().catch(() => null)) as {
            errors?: Record<string, string[]>;
        } | null;
        const error = data?.errors && Object.values(data.errors)[0]?.[0];
        const message =
            response.status === 409
                ? 'Iemand bewaarde intussen een wijziging. Laad de laatste versie en probeer opnieuw.'
                : [401, 403, 404].includes(response.status)
                  ? 'Je hebt geen toegang meer tot deze gegevens.'
                  : (error ?? 'De actie is mislukt. Probeer opnieuw.');
        throw new KitchenRequestError(response.status, message);
    }
    return response.status === 204
        ? (undefined as T)
        : ((await response.json()) as T);
}
