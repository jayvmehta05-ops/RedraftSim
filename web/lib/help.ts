/**
 * Plain-English descriptions of every tool, in one place, so the app tabs, the help panel and the guide
 * all say the same thing. Written for someone who has never used the site.
 */
import { TARGET } from "./season";

export type MainTab = "board" | "mock" | "lab" | "live" | "trades" | "keepers" | "trends";
export type LeagueSection = "week" | "team" | "startsit" | "trades" | "waivers" | "power" | "odds" | "luck";

export const MAIN_HELP: Record<MainTab, { name: string; what: string; when: string }> = {
  board: { name: `${TARGET} Rankings`, what: `Every player ranked for next season, rebuilt every Tuesday.`, when: "Planning ahead, or before your draft." },
  mock: { name: "Mock Draft", what: "Practice drafts against bots that pick like real people (or like your actual leaguemates).", when: "Before your draft." },
  lab: { name: "Strategy lab", what: "Which draft plan wins most from your spot? Plays out full seasons for each one.", when: "Planning your draft." },
  live: { name: "Live Draft", what: "Keep it open during your real draft and it tells you who to take. Sleeper picks fill in by themselves; for ESPN you tap them. You can try a pretend draft first.", when: "On draft day." },
  trades: { name: "My League", what: "Your league's tools: lineup help, trades, waivers, standings odds and more.", when: "Every week of the season." },
  keepers: { name: "Keepers", what: "Is a player worth the draft pick he'd cost to keep?", when: "Keeper leagues, before the draft." },
  trends: { name: "Risers & fallers", what: "Who's rising or falling in next season's rankings, week to week.", when: "Any time." },
};

export const LEAGUE_GROUPS: { label: string; ids: LeagueSection[] }[] = [
  { label: "Every week", ids: ["week", "startsit", "waivers"] },
  { label: "Your team", ids: ["team", "trades"] },
  { label: "Whole league", ids: ["power", "odds", "luck"] },
];

export const LEAGUE_HELP: Record<LeagueSection, { name: string; what: string }> = {
  week: { name: "This week", what: "The few things to do for your team this week, most important first. Tap one for details." },
  startsit: { name: "Start/Sit", what: "Who to put in your lineup this week, using this week's projections and your league's scoring." },
  waivers: { name: "Waivers", what: "Free agents worth picking up, ranked by how much they'd improve your lineup, with who to drop and what to bid." },
  team: { name: "Rosters", what: "See any team's roster. Click a player to find trades for him, or to see what your own player would get you." },
  trades: { name: "Trades", what: "Trade ideas that help you and that the other manager would likely accept, plus a tool to check any trade." },
  power: { name: "Power rankings", what: "Every team ranked by how strong its lineup is for the rest of the season." },
  odds: { name: "Playoff odds", what: "Each team's chance to make the playoffs and win it all, and what this week's game means for you." },
  luck: { name: "Luck meter", what: "Has your schedule helped or hurt you? Your record compared with what your weekly scores earned." },
};

export const START_STEPS = [
  { title: "Import your league", body: "Type your Sleeper username or enter your ESPN league ID (ESPN app: League → League Info). If a leaguemate already uses the site, just open the league link they send you." },
  { title: "Pick your team", body: "Choose which team is yours so the tools know whose lineup to help." },
  { title: "Open My League", body: "This week lists what to do for your team: who to start, who's hurt, who to pick up." },
];
