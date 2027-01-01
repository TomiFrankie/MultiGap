import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import { useStore } from "../../store";
import { useTr } from "../../i18n/text";
import { useEscapeStack } from "../../hooks/useEscapeStack";
import { Spotlight, useSpotlight } from "../tour/useSpotlight";
import { Button } from "../ui/Button";
import { WALKTHROUGH_STEPS, type WalkthroughCorner } from "./walkthroughSteps";

const EDGE = 16;
const CLAMP = 8;

function findTarget(ids: string[]): HTMLElement | null {
  for (const id of ids) {
    // `[...]` é um seletor cru (ex.: a primeira linha de conta); o resto é um `data-tour`.
    const found = document.querySelector<HTMLElement>(id.startsWith("[") ? id : `[data-tour='${id}']`);
    if (found) return found;
  }
  return null;
}

function cornerPosition(corner: WalkthroughCorner, width: number, height: number) {
  const maxLeft = Math.max(CLAMP, window.innerWidth - width - CLAMP);
  const maxTop = Math.max(CLAMP, window.innerHeight - height - CLAMP);
  const left = corner === "bottom-right" ? window.innerWidth - width - EDGE : EDGE;
  const top = corner === "top-left" ? EDGE : window.innerHeight - height - EDGE;
  return {
    left: Math.min(Math.max(CLAMP, left), maxLeft),
    top: Math.min(Math.max(CLAMP, top), maxTop),
  };
}

/** O tour guiado de boas-vindas (e o replay pela Ajuda). */
export function FirstRunWalkthrough() {
  const store = useStore();
  const t = useTr();
  const open = store.firstRunWalkthroughOpen;
  const mode = store.firstRunWalkthroughMode;
  const hasAccounts = store.accounts.length > 0;

  // Os passos ficam sempre os mesmos; sem conta, os de jogar mostram a dica (walkthroughSteps.ts).
  const steps = WALKTHROUGH_STEPS;

  const [index, setIndex] = useState(0);

  // Cada abertura começa do primeiro passo.
  useEffect(() => {
    if (!open) return;
    setIndex(0);
  }, [open, mode]);

  const lastIndex = steps.length - 1;
  const safeIndex = Math.min(index, lastIndex);
  useEffect(() => {
    if (index > lastIndex) setIndex(lastIndex);
  }, [index, lastIndex]);

  const step = steps[safeIndex];

  // Efeitos de cada passo, uma vez ao entrar nele.
  const storeRef = useRef(store);
  storeRef.current = store;
  useEffect(() => {
    if (!open) return;
    const s = storeRef.current;
    if (step.onAccountsPage && s.activePage !== "accounts") s.setActivePage("accounts");
    step.onEnter?.(s);
    if (step.id === "ready") {
      s.setServerListOpen(false);
      s.setImportDialogOpen(false);
      s.setAccountFieldsOpen(false);
      s.setAccountUtilsOpen(false);
      s.closeAfkMode();
      s.setUpdateDialogOpen(false);
      s.setMissingAssets(null);
      s.closeModal();
    }
    // Ao sair do passo (ou fechar o tour), desfaz o que ele abriu (ex.: a Choose Game).
    return () => step.onLeave?.(storeRef.current);
  }, [open, step]);

  const resolveTarget = useCallback(() => findTarget(step.targets), [step]);
  const { target, rect } = useSpotlight(resolveTarget, step.id);

  const goNext = useCallback(() => {
    setIndex((current) => Math.min(current + 1, lastIndex));
  }, [lastIndex]);
  const goBack = useCallback(() => setIndex((current) => Math.max(current - 1, 0)), []);

  const dismiss = useCallback(() => {
    if (mode === "firstRun") void storeRef.current.skipFirstRunWalkthrough();
    else storeRef.current.closeFirstRunWalkthrough();
  }, [mode]);

  useEscapeStack(open, dismiss, { ignoreFromFields: true });

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      if (event.key === "ArrowRight") goNext();
      else if (event.key === "ArrowLeft") goBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, goNext, goBack]);

  // Posição do painel: canto do passo, presa à janela.
  const panelRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const panel = panelRef.current;
      if (!panel) return;
      const next = cornerPosition(step.corner, panel.offsetWidth, panel.offsetHeight);
      setPosition((prev) => (prev && prev.left === next.left && prev.top === next.top ? prev : next));
    };
    place();
    window.addEventListener("resize", place);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    if (observer && panelRef.current) observer.observe(panelRef.current);
    return () => {
      window.removeEventListener("resize", place);
      observer?.disconnect();
    };
  }, [open, step.corner]);

  if (!open) return null;

  const isLast = safeIndex === lastIndex;
  const dialogName = mode === "firstRun" ? t("First-Time Walkthrough") : t("Walkthrough Replay");
  const titleId = "first-run-walkthrough-title";
  const showNoAccountsHint = !hasAccounts && !!step.noAccountsHint;
  const showMissingHint = !showNoAccountsHint && step.targets.length > 0 && !target && step.missingTargetHint;
  const showAction = step.action && (step.action.when ? step.action.when(store) : true);

  return (
    <>
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[125]">
        <Spotlight rect={rect} />
      </div>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="false"
        aria-label={dialogName}
        aria-describedby={titleId}
        className="walkthrough-panel z-[130]"
        style={position ?? undefined}
      >
        <div className="tour-head">
          <span className="tour-step">
            {t("Walkthrough step {{current}} of {{total}}", { current: safeIndex + 1, total: steps.length })}
          </span>
          <div className="tour-dots" aria-hidden="true">
            {steps.map((s, i) => (
              <span key={s.id} className="tour-dot" data-done={i <= safeIndex ? "true" : "false"} />
            ))}
          </div>
          <button type="button" className="walkthrough-close-btn" aria-label={t("Close walkthrough")} onClick={dismiss}>
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <h2 id={titleId} className="tour-title">
          {t(step.title)}
        </h2>
        <p className="tour-summary">{t(step.summary)}</p>

        <ul className="tour-points">
          {step.points.map((point) => (
            <li key={point} className="walkthrough-highlight-row">
              <span className="walkthrough-highlight-dot" aria-hidden="true" />
              <span>{t(point)}</span>
            </li>
          ))}
        </ul>

        {showNoAccountsHint ? (
          <p className="walkthrough-inline-tip mt-3" data-testid="walkthrough-hint">
            {t(step.noAccountsHint!)}
          </p>
        ) : showMissingHint ? (
          <p className="walkthrough-inline-tip mt-3" data-testid="walkthrough-hint">
            {t(step.missingTargetHint!)}
          </p>
        ) : null}

        {showAction && step.action ? (
          <div className="mt-3">
            <Button size="sm" variant="tinted" onClick={() => step.action!.run(store)}>
              {t(step.action.label)}
            </Button>
          </div>
        ) : null}

        <div className="tour-foot">
          <button type="button" className="walkthrough-tertiary-btn" disabled={safeIndex === 0} onClick={goBack}>
            <ArrowLeft size={13} aria-hidden="true" />
            {t("Back")}
          </button>
          <div className="flex items-center gap-2">
            <button type="button" className="walkthrough-tertiary-btn" onClick={dismiss}>
              {mode === "firstRun" ? t("Skip Walkthrough") : t("Close")}
            </button>
            <button
              type="button"
              className="walkthrough-action-btn"
              onClick={() => (isLast ? void store.completeFirstRunWalkthrough() : goNext())}
            >
              {isLast ? t("Finish") : t("Next")}
              {isLast ? null : <ArrowRight size={13} aria-hidden="true" />}
            </button>
          </div>
        </div>
        <p className="tour-note">{t("Skip it now if you like: Settings can play it again whenever you want.")}</p>
      </div>
    </>
  );
}
