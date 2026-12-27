/**
 * @file client.ts
 * @description Client HTTP Enable Banking (AIS — Account Information Service).
 */

import { createEnableBankingJwt } from "./jwt";
import type {
  EnableBankingAspsp,
  EnableBankingAuthResponse,
  EnableBankingBalancesResponse,
  EnableBankingSessionResponse,
  EnableBankingTransactionsResponse,
} from "./types";

const API_BASE = "https://api.enablebanking.com";

/** Session définitivement close : seule une reconnexion peut la rétablir. */
const SESSION_OVER_CODES = [
  "CLOSED_SESSION",
  "EXPIRED_SESSION",
  "REVOKED_SESSION",
];

export class EnableBankingError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
  ) {
    super(message);
    this.name = "EnableBankingError";
  }
}

export function isSessionOverError(error: unknown): boolean {
  return (
    error instanceof EnableBankingError &&
    error.code !== null &&
    SESSION_OVER_CODES.includes(error.code)
  );
}

async function toApiError(
  operation: string,
  response: Response,
): Promise<EnableBankingError> {
  const body = await response.text();
  let code: string | null = null;
  try {
    code = JSON.parse(body).error ?? null;
  } catch {
    // Réponse non JSON (passerelle, proxy) : pas de code exploitable.
  }
  return new EnableBankingError(
    `Enable Banking ${operation} failed: ${response.status} ${body}`,
    code,
  );
}

async function getAuthHeaders(): Promise<HeadersInit> {
  const appId = process.env.ENABLE_BANKING_APP_ID;

  if (!appId) {
    throw new Error("ENABLE_BANKING_APP_ID is not configured.");
  }

  const jwt = await createEnableBankingJwt(appId);

  return {
    Authorization: `Bearer ${jwt}`,
    "Content-Type": "application/json",
  };
}

/**
 * Démarre le flux d'autorisation OAuth auprès d'une banque (ASPSP).
 */
export async function startAuthorization(params: {
  aspsp: EnableBankingAspsp;
  redirectUrl: string;
  state: string;
  validUntil: string;
}): Promise<EnableBankingAuthResponse> {
  const headers = await getAuthHeaders();

  const response = await fetch(`${API_BASE}/auth`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      access: { valid_until: params.validUntil },
      aspsp: params.aspsp,
      state: params.state,
      redirect_url: params.redirectUrl,
      psu_type: "personal",
    }),
  });

  if (!response.ok) {
    throw await toApiError("auth", response);
  }

  return response.json();
}

/**
 * Échange le code OAuth contre une session et la liste des comptes autorisés.
 */
export async function createSession(
  code: string,
): Promise<EnableBankingSessionResponse> {
  const headers = await getAuthHeaders();

  const response = await fetch(`${API_BASE}/sessions`, {
    method: "POST",
    headers,
    body: JSON.stringify({ code }),
  });

  if (!response.ok) {
    throw await toApiError("session", response);
  }

  return response.json();
}

/**
 * Récupère les transactions d'un compte (avec pagination via continuation_key).
 */
export async function fetchTransactions(
  accountUid: string,
  options?: {
    dateFrom?: string;
    strategy?: "default" | "longest";
    continuationKey?: string;
  },
): Promise<EnableBankingTransactionsResponse> {
  const headers = await getAuthHeaders();
  const params = new URLSearchParams();

  if (options?.dateFrom) {
    params.set("date_from", options.dateFrom);
  }
  if (options?.strategy) {
    params.set("strategy", options.strategy);
  }
  if (options?.continuationKey) {
    params.set("continuation_key", options.continuationKey);
  }

  const query = params.toString();
  const url = `${API_BASE}/accounts/${accountUid}/transactions${query ? `?${query}` : ""}`;

  const response = await fetch(url, { headers });

  if (!response.ok) {
    throw await toApiError("transactions", response);
  }

  return response.json();
}

/**
 * Récupère le solde courant d'un compte.
 */
export async function fetchBalances(
  accountUid: string,
): Promise<EnableBankingBalancesResponse> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_BASE}/accounts/${accountUid}/balances`, {
    headers,
  });

  if (!response.ok) {
    throw await toApiError("balances", response);
  }

  return response.json();
}
