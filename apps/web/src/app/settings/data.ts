export type Preferences = { limiteRuptura: number; notificacoesAtivas: boolean; emailNotificacoes: string | null; atualizacaoAutomatica: boolean; intervaloSegundos: number; versao: number;
  envioConfigurado: boolean; monitorEm?: string | null; monitorResultado?: string | null; monitorProximaPagina?: number;
  alertas?: { eventoId: string; varianteId: string; nome: string; estado: string }[] };
class SettingsError extends Error {
  constructor(message: string, public code?: string) { super(message); }
}

export function settingsFailure(error: unknown) {
  const code = error instanceof SettingsError ? error.code : undefined;
  if (code === "SETTINGS_DISABLED") return "disabled";
  if (code === "SETTINGS_SCHEMA_MISSING" || code === "SETTINGS_STORAGE_FORBIDDEN") return "configuration";
  return "temporary";
}

export async function settingsRequest(path = "", init: RequestInit = {}, fetcher: typeof fetch = fetch) {
  const timeout = AbortSignal.timeout(45_000);
  const signal = init.signal ? AbortSignal.any?.([init.signal, timeout]) ?? init.signal : timeout;
  const response = await fetcher(`/api/settings${path}`, { ...init, credentials: "same-origin", cache: "no-store", signal });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new SettingsError(typeof data?.message === "string" ? data.message : "Não foi possível confirmar as preferências.",
    typeof data?.code === "string" ? data.code : undefined);
  if (!data || typeof data !== "object") throw new Error("Resposta inválida das configurações.");
  return data;
}
export async function loadPreferences(signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<Preferences> {
  const data = await settingsRequest("", { signal }, fetcher);
  if (!Number.isInteger(data.limiteRuptura) || data.limiteRuptura < 0 || !Number.isInteger(data.intervaloSegundos) || data.intervaloSegundos < 60 || data.intervaloSegundos > 3600
    || !Number.isInteger(data.versao) || typeof data.atualizacaoAutomatica !== "boolean" || typeof data.notificacoesAtivas !== "boolean" || typeof data.envioConfigurado !== "boolean") throw new Error("Preferências inválidas no servidor.");
  return data;
}
