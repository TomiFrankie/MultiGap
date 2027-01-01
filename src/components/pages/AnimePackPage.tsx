import { useMemo, useState, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, LoaderCircle, Play, Square, Swords } from "lucide-react";
import { animePackRunner, tauriTeamDeps } from "../../animePack/teamDeps";
import { buildTeams, type Team, type RunGoal, type TeamProgress, type TeamStatus } from "../../animePack/teamRunner";
import { useTr } from "../../i18n/text";
import { useStore } from "../../store";
import { orderGroupKeys, parseGroupName, parseGroupOrder, type Account } from "../../types";
import { accountLabel } from "../../utils/accountName";
import { DUNGEON_FPS_CHOICES, dungeonFpsOf, fieldsWithDungeonFps, type DungeonFps } from "../../utils/dungeonFps";
import { launchErrorText } from "../../utils/robloxErrors";
import { Button } from "../ui/Button";
import { Toggle } from "../ui/Toggle";
import { PageShell } from "./PageShell";

/** Groups the person turned off, on this PC. A new group starts turned on. */
export const SKIPPED_GROUPS_KEY = "multigap.animePack.skippedGroups";

function readSkipped(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(SKIPPED_GROUPS_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((key) => typeof key === "string") : []);
  } catch {
    return new Set();
  }
}

const canPlay = (account: Account) => account.Valid && account.HasCookie;

/** The "Steal An Anime Pack" tab: puts every team in its own server, together, and takes it into the dungeon. */
export function AnimePackPage({ active, onLeave }: { active: boolean; onLeave: () => void }) {
  const t = useTr();
  const store = useStore();
  const run = useSyncExternalStore(animePackRunner.subscribe, animePackRunner.getState);
  const [skipped, setSkipped] = useState(readSkipped);
  const [stopping, setStopping] = useState(false);
  const [fpsError, setFpsError] = useState<string | null>(null);

  const { accounts, settings } = store;
  const groups = useMemo(() => {
    const members = new Map<string, Account[]>();
    for (const account of accounts) {
      const key = account.Group || "Default";
      members.set(key, [...(members.get(key) ?? []), account]);
    }
    return orderGroupKeys(members.keys(), parseGroupOrder(settings?.General?.GroupOrder)).map((key) => ({
      key,
      accounts: members.get(key) ?? [],
    }));
  }, [accounts, settings?.General?.GroupOrder]);

  const pythonMissing = !run.running && run.teams.some((row) => row.error === "pythonMissing");

  if (!active) return null;

  const multiRobloxOff = settings?.General?.EnableMultiRbx !== "true";
  const teamsOf = (group: (typeof groups)[number]) =>
    buildTeams([{ key: group.key, userIds: group.accounts.filter(canPlay).map((a) => a.UserID) }]);
  const chosen = groups.filter((group) => !skipped.has(group.key)).flatMap(teamsOf);
  const progressOf = (team: Team) =>
    run.teams.find((row) => row.team.id === team.id && row.team.userIds.join() === team.userIds.join());

  const toggleGroup = (key: string, on: boolean) => {
    const next = new Set(skipped);
    if (on) next.delete(key);
    else next.add(key);
    setSkipped(next);
    try {
      localStorage.setItem(SKIPPED_GROUPS_KEY, JSON.stringify([...next]));
    } catch {
      // Storage blocked: the choice lasts until the app closes.
    }
  };

  const start = (goal: RunGoal) => void animePackRunner.run(chosen, tauriTeamDeps, goal);

  const stop = async () => {
    setStopping(true);
    await animePackRunner.stop(tauriTeamDeps);
    setStopping(false);
  };

  const fpsOf = (userId: number) => dungeonFpsOf(accounts.find((a) => a.UserID === userId)?.Fields);

  const setFps = async (userId: number, fps: DungeonFps) => {
    const account = accounts.find((a) => a.UserID === userId);
    if (!account) return;
    setFpsError(null);
    try {
      await store.updateAccount({ ...account, Fields: fieldsWithDungeonFps(account.Fields, fps) });
    } catch (e) {
      setFpsError(String(e));
    }
  };

  const nameOf = (userId: number) => accountLabel(accounts.find((a) => a.UserID === userId), store, userId);

  return (
    <PageShell
      title={t("Steal An Anime Pack")}
      description={t("Puts each team of up to 3 accounts in the same server and keeps trying until they are together.")}
      onLeave={onLeave}
      actions={
        run.running ? (
          <Button variant="danger" disabled={stopping} onClick={() => void stop()}>
            <Square size={14} aria-hidden="true" />
            {t("Stop")}
          </Button>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={multiRobloxOff || chosen.length === 0} onClick={() => start("together")}>
              <Play size={14} aria-hidden="true" />
              {t("Join together")}
            </Button>
            <Button variant="brand" disabled={multiRobloxOff || chosen.length === 0} onClick={() => start("dungeon")}>
              <Swords size={14} aria-hidden="true" />
              {t("Enter dungeon")}
            </Button>
          </div>
        )
      }
    >
      <div className="flex max-w-[760px] flex-col gap-4">
        {multiRobloxOff ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border theme-border p-3 text-[13px]">
            <span>{t("Multi Roblox is off. Turn it on in Settings so several accounts can be open at once.")}</span>
            <Button size="sm" onClick={() => store.setActivePage("settings")}>
              {t("Open Settings")}
            </Button>
          </div>
        ) : null}
        {pythonMissing ? <PythonMissing /> : null}
        <p className="text-[12.5px] leading-relaxed text-[var(--panel-muted)]">
          {t("Each group in your account list is a team. A group with more than 3 accounts is split into teams of 3. An account that is somewhere else changes server in its open window: MultiGap uses your mouse and keyboard for a few seconds. If that does not work, the account is closed and opened again.")}
        </p>
        <p className="text-[12.5px] leading-relaxed text-[var(--panel-muted)]">
          {t("Enter dungeon also takes each team into Ghoul's Playground: the first account leads and invites the others, then the windows are arranged and the team's are minimized. With more teams, the next one starts in another server when the one before is in the dungeon. It uses your mouse and keyboard for a few minutes; click any other window to stop it. Needs Python 3.8 or newer.")}
        </p>
        <p className="text-[12.5px] leading-relaxed text-[var(--panel-muted)]">
          {t("To save CPU, each account runs at about 10 FPS while it is in the dungeon. Choose more next to its name, or on the Session page: it changes in a few seconds. If an account loses the connection, give it full speed. The numbers are approximate, and an account runs at full speed again when it leaves the dungeon or MultiGap closes.")}
        </p>
        {fpsError ? <p role="alert" className="text-[12px] text-[var(--status-invalid-ink)]">{fpsError}</p> : null}
        {groups.length === 0 ? <p className="text-[13px]">{t("Add accounts first.")}</p> : null}
        {groups.map((group) => {
          const on = !skipped.has(group.key);
          const left = group.accounts.filter((account) => !canPlay(account));
          return (
            <section key={group.key} data-group={group.key} className="rounded-lg border theme-border p-3">
              <Toggle
                checked={on}
                disabled={run.running}
                onChange={(value) => toggleGroup(group.key, value)}
                label={group.key === "Default" ? t("Default") : parseGroupName(group.key).displayName}
              />
              {on ? (
                <ul className="mt-2 flex flex-col gap-2">
                  {teamsOf(group).map((team, index) => (
                    <TeamRow key={team.id} number={index + 1} team={team} progress={progressOf(team)} nameOf={nameOf} fpsOf={fpsOf} onFps={(userId, fps) => void setFps(userId, fps)} />
                  ))}
                  {left.length > 0 ? (
                    <li className="text-[12px] text-[var(--panel-muted)]">
                      {t("Left out until you sign in again: {{names}}", {
                        names: left.map((account) => nameOf(account.UserID)).join(", "),
                      })}
                    </li>
                  ) : null}
                </ul>
              ) : null}
            </section>
          );
        })}
      </div>
    </PageShell>
  );
}

/** Shown after a run that found no Python: how to get one, or where it is. */
function PythonMissing() {
  const t = useTr();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const choose = async () => {
    setBusy(true);
    try {
      const version = await invoke<string | null>("choose_python");
      if (version) setMessage(t("Python {{version}} is ready. Press Enter dungeon again.", { version }));
    } catch (e) {
      setMessage(e === "pythonNotWorking" ? t("That file is not a working Python 3.8 or newer. Choose another one.") : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border theme-border p-3 text-[13px]">
      <span className="min-w-0 flex-1 basis-[320px]">
        {message ?? t("MultiGap did not find Python 3.8 or newer. Install it from python.org and press Enter dungeon again. If you already have it, show MultiGap where python.exe is.")}
      </span>
      <Button size="sm" disabled={busy} onClick={() => void choose()}>
        {t("Choose python.exe")}
      </Button>
    </div>
  );
}

function TeamRow({
  number,
  team,
  progress,
  nameOf,
  fpsOf,
  onFps,
}: {
  number: number;
  team: Team;
  progress: TeamProgress | undefined;
  nameOf: (userId: number) => string;
  fpsOf: (userId: number) => DungeonFps;
  onFps: (userId: number, fps: DungeonFps) => void;
}) {
  const t = useTr();
  const text: Record<TeamStatus, string> = {
    waiting: t("Waiting"),
    finding: t("Looking for a server with room"),
    joining: t("Joining"),
    challenge: t("Confirm that you are human in the Roblox window"),
    retrying: t("Not together yet. Trying again soon."),
    together: t("Together in one server"),
    entering: t("Going into the dungeon"),
    dungeon: t("In the dungeon"),
    dungeonFailed: t("Did not get into the dungeon"),
    stopped: t("Stopped"),
  };
  const dungeonErrors: Record<string, string> = {
    pythonMissing: t("Python was not found."),
    focusLost: t("Stopped because another window came to the front."),
    noWindow: t("The Roblox window of an account was not found."),
    timedOut: t("It took too long."),
  };
  return (
    <li className="rounded-md bg-[color-mix(in_srgb,var(--panel-fg)_4%,transparent)] px-3 py-2 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span className="font-semibold">{t("Team {{number}}", { number })}</span>
        {progress ? (
          <span role="status" className="text-[12px] text-[var(--panel-muted)]">
            {text[progress.status]}
            {progress.attempt > 1 ? ` · ${t("Attempt {{count}}", { count: progress.attempt })}` : ""}
          </span>
        ) : null}
      </div>
      <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
        {team.userIds.map((userId) => {
          const joined = progress?.joined.includes(userId) ?? false;
          const busy = progress !== undefined && !joined && progress.status !== "stopped" && progress.status !== "waiting";
          return (
            <li key={userId} data-joined={joined} className="flex items-center gap-1.5">
              {joined ? <Check size={13} aria-label={t("In game")} className="text-[var(--status-ingame-ink)]" /> : null}
              {busy ? <LoaderCircle size={13} aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : null}
              {nameOf(userId)}
              <select
                aria-label={t("FPS of {{name}} in the dungeon", { name: nameOf(userId) })}
                value={fpsOf(userId)}
                onChange={(e) => onFps(userId, e.target.value as DungeonFps)}
                className="ui-field ui-field-sm"
              >
                {DUNGEON_FPS_CHOICES.map((fps) => (
                  <option key={fps} value={fps}>
                    {fps === "full" ? t("Full speed") : t("About {{fps}} FPS", { fps })}
                  </option>
                ))}
              </select>
            </li>
          );
        })}
      </ul>
      {progress?.error ? <p className="mt-1 break-words text-[12px] text-[var(--status-invalid-ink)]">{dungeonErrors[progress.error] ?? launchErrorText(progress.error, t)}</p> : null}
    </li>
  );
}
