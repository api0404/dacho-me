export const providers = {
  boostcamp: { scope: "personal", capabilities: ["training.sessions", "training.programs"], transport: "legacy" },
  skiline: { scope: "personal", capabilities: ["physical_activity.sessions", "skiing.profiles"], transport: "pull" },
  mysports: { scope: "system", capabilities: ["occupancy.observations", "occupancy.forecasts"], transport: "legacy" },
} as const;
export type ProviderId = keyof typeof providers;
export type PullProvider = { [K in ProviderId]: typeof providers[K]["transport"] extends "pull" ? K : never }[ProviderId];
export type PullFailure = "auth_required" | "rate_limited" | "invalid_response" | "account_mismatch" | "unavailable";
export class ProviderFailure extends Error {
  constructor(readonly code: PullFailure, readonly retryAt: Date | null = null) {
    super(code);
  }
}
export interface PullAdapter<T, Selection> {
  readonly id: PullProvider;
  account(secret: string): Promise<string>;
  checkBinding?(client: import('pg').PoolClient, user: string, account: string): Promise<void>;
  pull(secret: string, expectedAccount: string, selection: Selection): Promise<T>;
}
