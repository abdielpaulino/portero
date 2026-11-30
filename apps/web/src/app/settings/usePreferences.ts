"use client";
import { useEffect, useState } from "react";
import { loadPreferences, settingsFailure, type Preferences } from "./data";

export function usePreferences(enabled: boolean) {
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [failure, setFailure] = useState<ReturnType<typeof settingsFailure> | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let inFlight = false;
    let blocked = false;
    async function refresh() {
      if (inFlight || blocked) return;
      inFlight = true;
      try {
        const value = await loadPreferences(controller.signal);
        if (!controller.signal.aborted) { setPreferences(value); setFailure(null); }
      } catch (error) {
        if (controller.signal.aborted) return;
        const cause = settingsFailure(error);
        blocked = cause !== "temporary";
        setPreferences(null);
        setFailure(cause);
      } finally { inFlight = false; }
    }
    refresh(); window.addEventListener("focus", refresh);
    return () => { controller.abort(); window.removeEventListener("focus", refresh); };
  }, [enabled]);
  const disabled = !enabled || failure === "disabled";
  return { preferences: enabled ? preferences : null, disabled, error: !enabled || !failure ? ""
    : failure === "disabled" ? "Configurações desativadas para esta loja."
      : failure === "configuration" ? "Configurações indisponíveis. Solicite uma revisão à administração."
        : "Configurações indisponíveis no momento." };
}
