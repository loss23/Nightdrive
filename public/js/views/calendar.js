// Calendars: "Add to calendar" for one show, and live feeds people subscribe to once
// (their own tickets and follows, or one artist's or group's shows). Feeds are served by the Worker at /cal/….
import { html, $, toast, busy, modal } from '../ui.js';
import { showEvent, icsCalendar, googleCalLink, toMs } from '../logic.js';

const pretty = () => /(^|\.)nightdrive\.life$|\.workers\.dev$/.test(location.hostname);
const ORIGIN = () => pretty() ? location.origin : 'https://nightdrive.life';

// one show: Google Calendar, or a file that Apple Calendar and Outlook open
export function addShow(s) {
  const e = showEvent(s, ORIGIN());
  if (!e) return;
  const file = URL.createObjectURL(new Blob([icsCalendar(s.title || 'Show', [e])], { type: 'text/calendar' }));
  const d = modal(html`<div class="calbox"><h2 class="h2 flush">Add to calendar</h2>
    <p class="muted">${s.title}, ${new Date(toMs(s.startsAt)).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>
    <div class="callist">
      <a class="btn" href="${googleCalLink(e)}" target="_blank" rel="noopener">Google Calendar</a>
      <a class="btn ghost" href="${file}" download="${String(s.title || 'show').replace(/[^\w-]+/g, '-').slice(0, 50)}.ics">Apple Calendar or Outlook</a>
    </div>
    <p class="hint">The Apple and Outlook option downloads a calendar file. Open it to add the show.</p>
    <div class="row end"><button class="btn ghost" data-close>Done</button></div></div>`);
  d.addEventListener('close', () => setTimeout(() => URL.revokeObjectURL(file), 1000));
}

// a feed to subscribe to; it keeps itself up to date
function subscribeBox({ url, heading, lede, extra = '' }) {
  const webcal = url.replace(/^https?:/, 'webcal:');
  const d = modal(html`<div class="calbox"><h2 class="h2 flush">${heading}</h2>
    <p class="muted">${lede} New shows show up on their own, and changes and cancellations update. Calendars check for changes every few hours.</p>
    <div class="callist">
      <a class="btn" href="https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}" target="_blank" rel="noopener">Google Calendar</a>
      <a class="btn ghost" href="${webcal}">Apple Calendar</a>
      <a class="btn ghost" href="https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(url)}&name=Nightdrive" target="_blank" rel="noopener">Outlook</a>
    </div>
    <label class="field"><span class="lbl">Or add it by address</span><input id="calUrl" readonly value="${url}"></label>
    <div class="row wrap"><button class="btn ghost sm" id="calCopy">Copy address</button>${extra}</div>
    <div class="row end"><button class="btn ghost" data-close>Done</button></div></div>`);
  $('#calUrl', d).onfocus = e => e.target.select();
  $('#calCopy', d).onclick = async () => { try { await navigator.clipboard.writeText(url); toast('Address copied.', 'good'); } catch { $('#calUrl', d).select(); } };
  return d;
}

// your own feed: every show you have tickets for, plus shows from artists and groups you follow
export async function mine(ctx, btn) {
  if (!ctx.requireUser()) return;
  await busy(btn, async () => {
    const { key } = await ctx.api.calendarLink();
    const d = subscribeBox({ url: `${ORIGIN()}/cal/${key}.ics`, heading: 'Your shows on your calendar',
      lede: 'Every show you have tickets for, and every show from the artists and groups you follow.',
      extra: html`<button class="btn ghost sm" id="calReset">Make a new address</button>` });
    if (ctx.api.demo) $('.calbox .muted', d).insertAdjacentHTML('afterend', '<p class="note">Demo mode: this address works on the real site, not in the demo.</p>');
    $('#calReset', d).onclick = e => busy(e.currentTarget, async () => {
      const r = await ctx.api.calendarLink(true);
      const u = `${ORIGIN()}/cal/${r.key}.ics`;
      d.close(); toast('New address made. The old one has stopped working.', 'good');
      subscribeBox({ url: u, heading: 'Your new calendar address', lede: 'Add this address to your calendar, and remove the old Nightdrive calendar.' });
    });
  });
}

// one artist's or group's shows
export function follow(kind, id, name) {
  subscribeBox({ url: `${ORIGIN()}/cal/${kind}/${id}.ics`, heading: `${name} on your calendar`, lede: kind === 'artist' ? `Every show from ${name}, including ones they’re on the lineup for.` : `Every show ${name} puts on.` });
}
