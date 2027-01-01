const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 500;

export async function fetchCheckStatus(url: string): Promise<string> {
  let attempt = 1;

  while (true) {
    const response = await fetch(url);

    if (response.ok) {
      const body = (await response.json()) as { status: string };

      return body.status;
    }

    if (response.status < 500 || attempt === MAX_ATTEMPTS) {
      throw new Error(`Check status request failed with ${response.status}`);
    }

    const delayMs = RETRY_DELAY_MS * attempt;
    await new Promise((resolve) => {
      setTimeout(resolve, delayMs);
    });
    attempt += 1;
  }
}
