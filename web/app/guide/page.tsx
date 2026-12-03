import type { Metadata } from "next";
import Link from "next/link";
import { SITE_NAME, TARGET } from "@/lib/season";
import PageHeader from "@/components/PageHeader";

export const metadata: Metadata = {
  title: `How it works — ${SITE_NAME}`,
  description: `What every tool on ${SITE_NAME} does and how to use it: the ${TARGET} big board, league import, mock drafts against your real leaguemates, live draft help, keepers and more.`,
};

const SECTIONS: { title: string; what: string; how: string[]; tip?: string }[] = [
  {
    title: `${TARGET} Rankings`,
    what: "A ranked top 250 for next season's redraft leagues, rebuilt every Tuesday from this season's games. Each player shows projected 2027 points per game, value over replacement (VORP), a tier, a projected draft position (ADP) and how far they moved this week.",
    how: [
      "Filter by position or rookies, search by name, team or college, and sort by any column.",
      "Click a player to see the projected stat line and why the model moved them (age, injury, second-year bump, ESPN's view).",
      "Tier breaks mark where value drops off: if your tier is about to run dry, that's the time to take the last player in it.",
    ],
    tip: "VORP is what drives draft order: points above the best player you could get late at the same position.",
  },
  {
    title: "League settings and import",
    what: "Rankings change with your league's rules. A 6-point passing TD, superflex or TE premium league values players very differently.",
    how: [
      "The app starts by asking for your league. To use it without one, open Settings to flip FLEX count, superflex, PPR, passing TD points and TE premium; the whole site re-ranks instantly.",
      "Or add your league. Sleeper: type your username and tap the league. ESPN: enter your league ID (ESPN app: League tab → League Info) or paste any league link. No codes for Sleeper or public ESPN leagues.",
      "Private ESPN league? If you're the commissioner, you don't need codes: on ESPN's website (not the app) go to League → Settings → Basic Settings → Edit Basic Settings, set public viewing to Yes and save. If you're not, send the commissioner the ready-made message, open a leaguemate's league link, or connect once on a computer.",
      "Share with your league (in Settings) makes a link your leaguemates open with no login: they tap their team and they're in. For private ESPN leagues, rosters on the link update when the person who shared it opens My League.",
      "Check which team is yours, so the tools know whose lineup to help.",
      "No Sleeper or ESPN league, or your ESPN league is private? Set your league up by hand: league name and team names.",
    ],
  },
  {
    title: "Describe your leaguemates (manual overrides)",
    what: "Anything the site learns automatically can be set by hand, and your edits always win: how each leaguemate drafts and trades, and every team's roster.",
    how: [
      "Open ⚙ Settings → Describe leaguemates & edit rosters (also linked from the Mock Draft and Trades tabs).",
      "Type a description like “takes a QB in the 2nd round, loves rookies, never trades” and press Apply. The site shows exactly what it understood.",
      "Or pick a style preset (Zero RB, Hero RB, early QB, elite TE, rookie lover, veterans only, reacher, ADP follower, run follower) and fine-tune the sliders: position leans, randomness, rookies vs veterans, run-following and trade openness.",
      "Add or remove players on any roster to fix import misses or build rosters for a hand-made league. Your roster edits survive a refresh.",
    ],
    tip: "Mock drafts get much more realistic when the two or three leaguemates you know best are described accurately.",
  },
  {
    title: "Mock Draft Room",
    what: "A full snake draft against 11 bots that draft like real people: they follow ADP and value, fill their lineup, react to positional runs, and each has a personality.",
    how: [
      "Choose your draft slot and bot speed, then start. When you're on the clock, the best options for your roster are marked SUGGESTED.",
      "With a league imported, choose 'My leaguemates': each bot copies a real manager's habits from your league's past drafts.",
      "During the draft: steal and reach badges on every pick, live grades for every team from round 3, and a tier countdown (how many players are left in the best tier at each position).",
      "At the end every team gets a grade, and the replay shows your best-value pick and the biggest players you passed on. Tap 'Share result' for a link with a preview image.",
    ],
    tip: "When you're on the clock, the Next column shows each player's chance of still being there at your next pick (150 simulated drafts). If your target is 80%+ to come back, take someone else now.",
  },
  {
    title: "Draft strategy lab",
    what: "Which plan works best from your draft slot? The lab runs full simulated drafts with your team following each strategy, against the same bots (or your leaguemates), then plays each season out week by week using busts, breakouts and injuries from real past seasons.",
    how: [
      "Open Draft → Strategy lab, pick your slot and how many drafts to run per plan. League-sized is your teams × rounds.",
      "Plans: best available, Hero RB, Zero RB, Robust RB, skip the RB dead zone, WR-heavy, early or late QB, and early or late TE.",
      "Every plan faces the same opponents and the same luck. You get points per week, playoff and title chances, and what the first four picks usually look like.",
    ],
    tip: "Run it from your real draft slot against your leaguemates. Plans marked 'could be luck' are tied as far as the lab can tell, so take the one that fits who falls to you.",
  },
  {
    title: "Live Draft",
    what: "Help during your real draft. It tracks who's gone, says when you're up and tells you who to take.",
    how: [
      "Sleeper: if your league is added, its draft shows up by itself. Otherwise paste the draft's link. Picks fill in every 5 seconds.",
      "ESPN, Yahoo or in person: choose how many teams and which pick you have, then tap each player as he's taken. Undo fixes a wrong tap.",
      "On your turn you get five players with a short reason for each, and the chance he'd still be there at your next pick.",
      "Try a pretend draft first to see how it works. You can lock your phone or reload without losing your place.",
    ],
  },
  {
    title: "My League: how it's organized",
    what: "Once your league is imported, My League holds every in-season tool, grouped by what you're trying to do. A banner at the top says where you are in the season (for example, days left until your trade deadline) and what to focus on.",
    how: [
      "Every week: This week (a short list of what to do for your team), Start/Sit (your lineup) and Waivers (pickups).",
      "Your team: Rosters (any team's roster, click a player for trade ideas) and Trades (deal ideas and a trade checker).",
      "Whole league: Power rankings, Playoff odds and the Luck meter.",
      "The site adapts to the calendar: after your trade deadline, trade ideas switch off and lineups come first; during the playoffs, values count only the weeks left.",
      "Rosters refresh from Sleeper or ESPN every 10 minutes while you use My League; press Refresh now after a trade or pickup.",
    ],
  },
  {
    title: "This week",
    what: "The first screen in season: the few things to do for your team, most important first.",
    how: [
      "Who to start over whom, who to pick up when nobody healthy can fill a spot, and which questionable starters to check before kickoff (with the backup to use).",
      "Tap anything for the details. Make the change on Sleeper or ESPN and the list updates itself.",
    ],
    tip: "Teams announce who's out about 90 minutes before kickoff, so look once more on game day.",
  },
  {
    title: "Start/Sit",
    what: "Who to put in your lineup this week.",
    how: [
      "ESPN leagues use ESPN's own projection for every player in your exact league, kickers and defenses included, so totals match the ESPN app. Other leagues use ESPN's weekly stats scored with your rules. Both add each player's matchup, kickoff time, bye and injury status.",
      "Compares the best lineup with the one you've actually set on Sleeper or ESPN and lists exactly who to start and bench.",
      "Injuries: anyone out, doubtful, or hurt with no projected points is never put in your lineup. Injury news refreshes every few minutes.",
      "Toss-ups (within 1.5 points) are flagged. Players whose game has started stay locked where they are.",
    ],
  },
  {
    title: "Rosters and click-to-trade",
    what: "See any team's best lineup and bench, and start a trade from any player.",
    how: [
      "Pick a team from the dropdown. Click another team's player for offers that manager would likely accept, or a 1-week trade if your league allows them (turn that on in the league editor's League rules).",
      "Click your own player to see the best offers from every team.",
      "Lock a player who can't be traded right now (for example he's on a 1-week trade): he still counts in lineups but never appears in trade ideas.",
    ],
  },
  {
    title: "Playoff odds",
    what: "Each team's chance to make the playoffs, get a bye and win the title, from 10,000 simulated finishes to the season.",
    how: [
      "Plays out your league's real remaining schedule using each roster's projections and how it has actually scored.",
      "Shows what this week's game is worth to you (odds if you win vs lose) and which other games to root for.",
      "Tap Share card for a link and image to post in your league chat.",
    ],
  },
  {
    title: "Luck meter",
    what: "Has your schedule helped or hurt you?",
    how: [
      "All-play record: how you'd do playing every team every week. Expected wins: what your weekly scores earned.",
      "Luck = actual wins minus expected wins. It also shows the best and worst record your scores could have had with other teams' schedules.",
      "Tap Share card to post it.",
    ],
  },
  {
    title: "Waivers and power rankings",
    what: "In-season help from your imported league's rosters: the best free agents for your lineup, and every team ranked by roster strength.",
    how: [
      "Open My League → Waivers. Free agents are ranked by how much each improves your best starting lineup, with who they'd start over, who to drop and a FAAB bid range.",
      "My League → Power rankings ranks every team by its projected starting lineup, next to its real record, so you can see who's better or worse than their record.",
      "Tap Share rankings for a link with a preview image to drop in your league chat.",
    ],
  },
  {
    title: "Trade assistant",
    what: "Finds trades that improve your starting lineup and that the other manager would plausibly accept, and grades any trade you're considering.",
    how: [
      "Import your league (Settings) and pick your team. The assistant loads every roster.",
      "Values are rest-of-season points, because redraft rosters reset every year. In a keeper league? Set League type to Keeper in settings to also count next season.",
      "Each suggestion shows how many points it adds to your best lineup, what it does to theirs, and a chance they say yes based on their lineup gain, how the names look by ADP, and what they've favored in past drafts.",
      "Use the analyzer to tick any players on either side and see the result instantly.",
    ],
    tip: "Win-win trades get accepted. The assistant only suggests trades that don't meaningfully hurt the other team.",
  },
  {
    title: "Keepers",
    what: "For keeper leagues only (set League type to Keeper in settings to show this tab): is a player worth the pick he costs you?",
    how: [
      "Set your draft slot and how many keepers you get, then add candidates and the round each would cost.",
      `Keeper value = the player's ${TARGET} VORP minus the value you'd expect to draft with that pick. The best positive values are marked KEEP.`,
    ],
  },
  {
    title: "Weekly Trends and risers",
    what: `Who's moving up or down for ${TARGET}, week by week.`,
    how: [
      "Open Players → Risers & fallers for 1-week, 3-week or season windows by position.",
      "The /risers page lists this week's biggest movers and is easy to share.",
    ],
  },
  {
    title: "Accuracy",
    what: "We test the projection model by projecting past seasons with only the data that existed then, and publish how it did against ESPN and a simple baseline.",
    how: ["Read the full results on the accuracy page, including the players the model missed most."],
  },
];

export default function GuidePage() {
  return (
    <>
    <PageHeader />
    <main className="mx-auto max-w-3xl px-4 py-8 text-slate-200">
      <h1 className="mt-3 text-2xl font-bold text-white">How it works</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-400">
        {SITE_NAME} projects next season for redraft fantasy football and gives you tools to plan your draft: a big board
        that updates every week, mock drafts against bots (or your actual leaguemates), live draft help and a keeper calculator.
        It&apos;s built for 12-team, 1QB, full-PPR leagues by default, and adapts to your league&apos;s settings.
      </p>
      {SECTIONS.map((s) => (
        <section key={s.title} className="mt-8">
          <h2 className="text-lg font-semibold text-white">{s.title}</h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-300">{s.what}</p>
          <ul className="mt-2 space-y-1 text-sm text-slate-400">
            {s.how.map((h) => <li key={h}>• {h}</li>)}
          </ul>
          {s.tip && <p className="mt-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200 ring-1 ring-emerald-500/20">Tip: {s.tip}</p>}
        </section>
      ))}
      <section className="mt-8">
        <h2 className="text-lg font-semibold text-white">Where the data comes from</h2>
        <p className="mt-1 text-sm leading-relaxed text-slate-400">
          Weekly box scores from nflverse, player details and injuries from Sleeper, and ESPN&apos;s public fantasy data for
          draft position and rest-of-season projections. Rookies come from a hand-maintained prospect list with draft-capital tiers.
          Projections are estimates, not guarantees.
        </p>
      </section>
      <p className="mt-8 text-sm">
        Questions or ideas? Use the <b>Feedback</b> button on the main page. <Link href="/app" className="text-emerald-400 hover:underline">Back to the board →</Link>
      </p>
    </main>
    </>
  );
}
