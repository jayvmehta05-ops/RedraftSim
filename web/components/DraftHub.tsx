"use client";

import { useState } from "react";
import type { LeaguemateProfile } from "@/lib/leaguemates";
import type { LeagueConfig, RankedPlayer } from "@/lib/types";
import MockDraft from "./MockDraft";
import StrategyLab from "./StrategyLab";

/** Mock Draft tab: the interactive draft room and the strategy lab. */
export default function DraftHub({ mode, ...props }: {
  mode: "mock" | "lab";
  board: RankedPlayer[]; cfg: LeagueConfig; leaguemates: LeaguemateProfile[]; myManager: string | null;
  leagueName: string | null; onOpenEditor: () => void;
  onTuneLeaguemate?: (managerId: string, issueIds: string[]) => void;
}) {
  const [labOpened, setLabOpened] = useState(mode === "lab");
  if (mode === "lab" && !labOpened) setLabOpened(true);
  return (
    <div className="space-y-4">
      {/* Keep both mounted so a draft in progress, or a finished lab run, survives switching between them */}
      <div className={mode === "mock" ? "" : "hidden"}><MockDraft {...props} /></div>
      {labOpened && (
        <div className={mode === "lab" ? "" : "hidden"}>
          <StrategyLab board={props.board} cfg={props.cfg} leaguemates={props.leaguemates} myManager={props.myManager} leagueName={props.leagueName} />
        </div>
      )}
    </div>
  );
}
