import { useEffect, useMemo, useState } from "react";
import { useTr } from "../../i18n/text";
import { type UseSettingsReturn } from "../../hooks/useSettings";
import { useStore } from "../../store";
import { SettingsChip, SettingsPane } from "./settingsLayout";
import { type OptimizationProfileId, type ProfileOption } from "./optimization/profileKeys";
import { OptimizationProfileSection, OptimizationProfilesControls } from "./optimization/OptimizationProfiles";
import { MemoryLimitSettings } from "./optimization/MemoryLimitSettings";
import { CpuControlFields } from "../cpu/CpuControlFields";
import { SettingsGroup } from "./SettingsGroup";

/**
 * Settings › Performance (item 4 do lote de referência, 06/12/2026):
 * era a Optimization, última seção técnica, onde ninguém achava qualidade de
 * textura nem anti-aliasing. Mesmo conteúdo e mesmas chaves `Optimization.*`;
 * a entrada Advanced › Optimization ficou só com o caminho até aqui.
 * Os perfis de launch e, no Windows, "While you play".
 */
export function PerformanceTab({ s }: { s: UseSettingsReturn }) {
  const t = useTr();
  const isWindows = useStore().platformCapabilities?.os === "windows";
  const bottingEnabled = s.getBool("General", "BottingEnabled");
  // Perfil compartilhado é o padrão: só "false" gravado separa main e alts.
  const sharedProfile = s.get("General", "BottingUseSharedClientProfile", "true") !== "false";
  // So existem 2o e 3o perfil quando Auto Rejoin esta ligado com perfis
  // separados; caso contrario so "Normal" existe. Perfis separados vieram do
  // projeto original: gratis nas duas builds (14/11/2026). Antes disso as 3
  // secoes eram montadas de uma vez (67 controles, 6357px de scroll) — agora
  // so a escolhida monta.
  const profiles: ProfileOption[] = useMemo(() => {
    const list: ProfileOption[] = [{ id: "Normal", label: t("Normal") }];
    if (bottingEnabled && !sharedProfile) {
      list.push(
        { id: "BottingPlayer", label: t("Auto Rejoin Main") },
        { id: "BottingBot", label: t("Auto Rejoin Alt") }
      );
    }
    return list;
  }, [bottingEnabled, sharedProfile, t]);

  const [selectedProfile, setSelectedProfile] = useState<OptimizationProfileId>("Normal");

  // Se Auto Rejoin for desligado (ou voltar a perfil compartilhado) enquanto um
  // perfil de bot esta selecionado, essa secao deixa de existir — cai de
  // volta em Normal em vez de nao renderizar nada.
  useEffect(() => {
    if (!profiles.some((p) => p.id === selectedProfile)) {
      setSelectedProfile("Normal");
    }
  }, [profiles, selectedProfile]);

  const activeProfile = profiles.find((p) => p.id === selectedProfile) ?? profiles[0];

  return (
    <SettingsPane>
      {/* Vale na hora: fica acima dos perfis (que valem no próximo launch),
          para não separar o seletor de perfil das opções dele. */}
      {isWindows ? (
        <SettingsGroup
          id="performance-while-you-play"
          title={t("While you play")}
          aside={<SettingsChip tone="ok">{t("Applies right away")}</SettingsChip>}
        >
          <MemoryLimitSettings s={s} />
        </SettingsGroup>
      ) : null}
      {/* Controle de CPU (06/12/2026): o mesmo componente do cartão da Session. Só no Windows, como lá. */}
      {isWindows ? <CpuControlFields layout="settings" /> : null}

      {/* Perfis de otimização: grátis (vieram do projeto original). */}
      <OptimizationProfilesControls
        s={s}
        isWindows={isWindows}
        bottingEnabled={bottingEnabled}
        sharedProfile={sharedProfile}
        profiles={profiles}
        activeProfileId={activeProfile.id}
        onSelectProfile={setSelectedProfile}
      />
      <OptimizationProfileSection s={s} profile={activeProfile.id} isWindows={isWindows} />
    </SettingsPane>
  );
}
