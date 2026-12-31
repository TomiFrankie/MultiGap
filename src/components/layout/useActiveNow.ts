// O que está ativo agora, página por página, para o ponto verde da barra lateral
// (a fonte única; ver activeNow.ts). Junta o que a store já sabe, as marcas das
// telas e o que o backend avisa.
import { useMemo } from "react";
import { useStore, type AppPage } from "../../store";
import { selectActiveNow, useActivityFlags, useBackendActivity, type ActivityKey } from "./activeNow";

export function useActiveNow(): Map<AppPage, ActivityKey[]> {
  const store = useStore();
  const flags = useActivityFlags();
  useBackendActivity(store.activePage);

  const afk = store.afkStatus?.active === true || store.bottingStatus?.active === true;

  return useMemo(() => {
    const on = new Set<ActivityKey>(flags);
    if (afk) on.add("afk");
    return selectActiveNow(on);
  }, [flags, afk]);
}
