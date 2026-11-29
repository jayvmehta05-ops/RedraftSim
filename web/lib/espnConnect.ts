/**
 * One-tap ESPN connect from a phone (or any browser): a bookmarklet the user runs on fantasy.espn.com reads
 * the two login cookies (and the league ID from the page address) and opens Future Fantasy with them after
 * "#espn-connect=". The part after # is never sent to any server; an inline script in app/layout.tsx moves it
 * into sessionStorage and strips it from the address and history before anything else runs (analytics
 * included). The app then saves the login on this device only, like "Remember on this device".
 */
export const CONNECT_KEY = "redraft.espnConnect";         // raw JSON handed over by the inline script
export const CONNECT_LEAGUE_KEY = "redraft.espnConnectLeague"; // league ID to prefill in the import form
export const CONNECT_FLAG_KEY = "redraft.espnJustConnected";   // show "connected" in the import form

/** Inline script for the root layout: capture "#espn-connect=..." and remove it from the URL immediately. */
export const CONNECT_CAPTURE_SCRIPT = `(function(){try{var h=location.hash;if(h.indexOf('#espn-connect=')!==0)return;sessionStorage.setItem('${CONNECT_KEY}',decodeURIComponent(h.slice(14)));history.replaceState(null,'',location.pathname+location.search);}catch(e){}})();`;

/** The bookmarklet. Cookie values are passed exactly as stored (ESPN expects them that way). */
export function bookmarkletCode(origin: string): string {
  const js = `(function(){var g=function(n){var m=document.cookie.match(new RegExp('(?:^|; )'+n+'=([^;]*)'));return m?m[1]:''};`
    + `if(!/(^|\\.)espn\\.com$/.test(location.hostname)){alert('Open fantasy.espn.com in your browser (logged in), then tap this bookmark.');return}`
    + `var s2=g('espn_s2'),sw=g('SWID');if(!s2||!sw){alert('Log in to ESPN Fantasy in this browser first, then tap this bookmark again.');return}`
    + `var l=(location.href.match(/leagueId=(\\d+)/)||[])[1]||'';`
    + `location.href='${origin}/app#espn-connect='+encodeURIComponent(JSON.stringify({s2:s2,sw:sw,lid:l}))})();`;
  return `javascript:${js}`;
}

/** Called once on app load: turn a handed-over connect into a saved ESPN login. Returns true if it did. */
export function consumeEspnConnect(save: (a: { espnS2: string; swid: string }) => void): boolean {
  try {
    const raw = sessionStorage.getItem(CONNECT_KEY);
    if (!raw) return false;
    sessionStorage.removeItem(CONNECT_KEY);
    const c = JSON.parse(raw) as { s2?: string; sw?: string; lid?: string };
    if (!c?.s2 || !c?.sw) return false;
    save({ espnS2: c.s2, swid: c.sw });
    const lid = String(c.lid ?? "").replace(/\D/g, "");
    if (lid) sessionStorage.setItem(CONNECT_LEAGUE_KEY, lid);
    sessionStorage.setItem(CONNECT_FLAG_KEY, "1");
    return true;
  } catch {
    return false;
  }
}
