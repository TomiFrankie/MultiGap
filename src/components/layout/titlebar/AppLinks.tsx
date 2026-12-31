import { useEffect, useState, type ReactNode } from "react";
import { CircleArrowUp, Github, Loader2, Sparkles } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "../../../store";
import { useTr } from "../../../i18n/text";
import { useUpdateToNewest } from "../../../hooks/useUpdateToNewest";
import { REPO_URL } from "../../../repo";
import { Tooltip } from "../../ui/Tooltip";
import { hasUnreadWhatsNew, readWhatsNewSeen, writeWhatsNewSeen } from "../../../utils/whatsNewSeen";

/**
 * Os atalhos do app na barra de título (dono, 07/12/2026): o rodapé da barra
 * lateral estava cheio, e "Star on GitHub" e "What's new" viraram ícones aqui.
 *
 * - Update baixa e instala a versão mais nova (useUpdateToNewest).
 * - What's new ganha um ponto quando a versão atual ainda não foi vista lá.
 * - O botão de recolher continua na barra lateral, e o Help voltou para lá
 *   (dono, 07/12/2026: o rodapé tinha ficado vazio, só com o recolher).
 */
export function AppLinks({ version, unreachable = false }: { version: string | null; unreachable?: boolean }) {
  const t = useTr();
  const store = useStore();
  const { checking, update } = useUpdateToNewest();
  const [seen, setSeen] = useState(readWhatsNewSeen);

  const onWhatsNew = store.activePage === "changelog";
  // Abrir a página marca a versão atual como vista (e apaga o ponto na hora).
  useEffect(() => {
    if (!onWhatsNew || !version) return;
    writeWhatsNewSeen(version);
    setSeen(version);
  }, [onWhatsNew, version]);
  const unread = !onWhatsNew && hasUnreadWhatsNew(version, seen);

  const openRepository = () => {
    invoke("open_repo_url").catch(() => {
      window.open(REPO_URL, "_blank");
    });
  };

  const repoLabel = t("Star on GitHub");
  const whatsNewLabel = unread ? t("What's new · new version notes") : t("What's new");

  return (
    <div data-testid="titlebar-app-links" className="flex items-stretch">
      <LinkButton
        label={checking ? t("Checking...") : t("Update to the newest version")}
        testId="titlebar-update"
        onClick={() => void update()}
        unreachable={unreachable}
      >
        {checking ? <Loader2 size={15} className="animate-spin" /> : <CircleArrowUp size={15} strokeWidth={1.8} />}
      </LinkButton>
      <LinkButton
        label={whatsNewLabel}
        testId="titlebar-whats-new"
        current={onWhatsNew}
        onClick={() => store.setActivePage("changelog")}
        unreachable={unreachable}
      >
        <span className="relative grid place-items-center">
          <Sparkles size={15} strokeWidth={1.8} />
          {unread ? (
            <span
              data-testid="titlebar-whats-new-dot"
              aria-hidden="true"
              className="absolute -top-[3px] -end-[4px] size-[7px] rounded-full bg-[var(--accent-color)] shadow-[0_0_0_2px_var(--titlebar-bg,var(--surface-ground))]"
            />
          ) : null}
        </span>
      </LinkButton>
      <LinkButton label={repoLabel} testId="titlebar-github" onClick={openRepository} unreachable={unreachable}>
        <Github size={15} />
      </LinkButton>
    </div>
  );
}

/** Ícone da barra de título: mais estreito que minimizar/maximizar/fechar, mesma altura. */
function LinkButton({
  label,
  testId,
  onClick,
  current = false,
  unreachable,
  children,
}: {
  label: string;
  testId: string;
  onClick: () => void;
  current?: boolean;
  unreachable: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip content={label} side="bottom" delayMs={300}>
      <button
        type="button"
        aria-label={label}
        aria-current={current ? "page" : undefined}
        data-testid={testId}
        onClick={onClick}
        tabIndex={unreachable ? -1 : undefined}
        className={`titlebar-link h-9 w-9 grid place-items-center transition-colors outline-none focus-visible:shadow-[inset_var(--focus-ring)] ${current ? "titlebar-link-current" : ""}`}
      >
        {children}
      </button>
    </Tooltip>
  );
}
