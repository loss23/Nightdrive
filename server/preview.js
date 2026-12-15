// Link previews. Chat apps and social sites (iMessage, Facebook, Discord, X, Slack…) read a page's meta tags
// without running its JavaScript, and never see the part of a link after "#". So shared links use real paths
// (/show/<id>, /artist/<id>, …): this answers them with the site's page plus a title, description and image
// for that show, artist or group, then hands over to the app at the matching #/ route.
//   /og/<kind>/<id>  the page's photo as an image file (photos are stored inside the documents as data URLs)
const KINDS = { studio: 'studios', venue: 'venues', show: 'shows', artist: 'artists', coordinator: 'artists', media: 'creators', group: 'groups', tour: 'tours', giveaway: 'giveaways', epk: 'artists', friend: 'friendLinks' };
export const PREVIEW_PATH = /^\/(show|artist|coordinator|media|group|tour|giveaway|epk|friend|venue|city|studio)\/([A-Za-z0-9_-]{1,64})\/?$/;
export const OG_PATH = /^\/og\/(show|artist|coordinator|media|group|tour|giveaway|epk|venue|studio)\/([A-Za-z0-9_-]{1,64})$/;
const SITE = 'Nightdrive';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length <= n ? s : s.slice(0, s.lastIndexOf(' ', n - 1) > n * .6 ? s.lastIndexOf(' ', n - 1) : n - 1).replace(/[,;:.\s]+$/, '') + '…'; };
const toMs = v => v == null ? 0 : typeof v === 'number' ? v : v.ms ?? v.toMillis?.() ?? (v instanceof Date ? v.getTime() : Date.parse(v) || 0);
const when = ms => new Date(ms).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });
const photoOf = (kind, d) => (kind === 'group' ? d.logoURL : d.photoURL) || '';

// What a link to this page should say. Returns null for pages that shouldn't be previewed (missing, hidden).
export function describe(kind, id, d, now = Date.now()) {
  if (!d) return null;
  switch (kind) {
    case 'show': {
      if (d.hidden) return null;
      const host = d.hostName || d.artistName || 'Nightdrive';
      if (d.publishAt && toMs(d.publishAt) > now) return { title: `Something’s coming from ${host}`, desc: `A new show will be announced ${when(toMs(d.publishAt))}.`, photo: false };
      const t = toMs(d.startsAt), past = t < now - 6 * 3600e3;
      const low = Math.min(...[d.price, ...(d.tiers || []).map(x => x.price)].filter(x => x > 0));
      const price = Number.isFinite(low) ? `Tickets from $${(low / 100).toFixed(low % 100 ? 2 : 0)}` : 'Free with RSVP';
      return {
        title: `${d.status === 'cancelled' ? 'Cancelled: ' : ''}${d.title}`,
        desc: [`${host} at ${d.venue}${d.city ? `, ${d.city}` : ''}`, when(t), d.status === 'cancelled' || past ? '' : price, d.ages ? `${d.ages}` : ''].filter(Boolean).join('. ') + '.',
        photo: !!photoOf(kind, d),
      };
    }
    case 'artist': case 'coordinator':
      if (d.hidden || d.retired) return null;
      return { title: d.name, desc: clip(d.bio, 180) || `${d.name}${d.genre ? `, ${d.genre}` : ''}${d.city || d.hood ? ` from ${d.city || d.hood}` : ''}. Shows, music and merch on Nightdrive.`, photo: !!photoOf(kind, d), type: 'profile' };
    case 'epk':
      if (d.hidden || d.retired) return null;
      return { title: `${d.name}: press kit`, desc: clip(d.epk?.press || d.bio, 180) || `Press kit for ${d.name}: stats, photos, rider and booking contact.`, photo: !!photoOf(kind, d) };
    case 'media':
      if (d.hidden) return null;
      return { title: d.name, desc: clip(d.bio, 180) || `${d.name}: photo and video for shows, on Nightdrive.`, photo: !!photoOf(kind, d), type: 'profile' };
    case 'group':
      if (d.hidden) return null;
      return { title: d.name, desc: clip(d.description, 180) || `${d.fullName || d.name} on Nightdrive: shows, artists and merch.`, photo: !!photoOf(kind, d) };
    case 'tour':
      return { title: d.name, desc: clip(d.desc, 180) || `${d.artistName ? `${d.artistName} on tour` : 'Tour dates'}. Every date and tickets on Nightdrive.`, photo: !!photoOf(kind, d) };
    case 'giveaway': {
      const prize = d.kind === 'tickets' ? `${d.qtyEach > 1 ? `${d.qtyEach} tickets` : 'a ticket'} to ${d.showTitle}` : d.itemName || 'a prize';
      const open = d.status === 'open' && toMs(d.endsAt) > now;
      return { title: `Win ${prize}`, desc: open ? `From ${d.hostName || 'the host'}. Free to enter until ${when(toMs(d.endsAt))}.` : 'This giveaway has closed.', photo: !!photoOf(kind, d) };
    }
    case 'studio':
      return { title: d.name, desc: clip(d.bio, 180) || `Recording studio${d.address || d.city ? ` in ${d.city || d.address}` : ''}. See the rooms and rates and book a session on Nightdrive.`, photo: !!photoOf(kind, d) };
    case 'venue':
      if (d.hidden) return null;
      return { title: `${d.name}${d.city ? `, ${d.city}` : ''}`, desc: clip(d.about, 180) || `${d.name}${d.capacity ? `, capacity ${d.capacity}` : ''}. Upcoming shows${d.bookable ? ' and booking requests' : ''} on Nightdrive.`, photo: !!photoOf(kind, d) };
    case 'city': {
      const name = String(d.slug || '').split('-').map(w => w ? w[0].toUpperCase() + w.slice(1) : '').join(' ');
      return { title: `Shows in ${name}`, desc: `Upcoming shows, venues and independent artists in ${name}. Find something to do this weekend on Nightdrive.`, photo: false };
    }
    case 'friend':
      return { title: `${d.name} wants to be friends on Nightdrive`, desc: 'Friends see which shows each other is going to.', photo: false };
  }
  return null;
}

export function metaTags({ title, desc, url, image, large, type = 'website' }) {
  return [
    `<title>${esc(title)} | ${SITE}</title>`,
    `<meta name="description" content="${esc(desc)}">`,
    `<link rel="canonical" href="${esc(url)}">`,
    `<meta property="og:site_name" content="${SITE}">`,
    `<meta property="og:type" content="${esc(type)}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta property="og:image" content="${esc(image)}">`,
    `<meta property="og:image:alt" content="${esc(title)}">`,
    ...(/og-default\.png$/.test(image) ? ['<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">'] : []),
    `<meta name="twitter:card" content="${large ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(desc)}">`,
    `<meta name="twitter:image" content="${esc(image)}">`,
  ].join('\n  ');
}

// db: the Firestore client; assets: the static files binding (returns index.html).
export async function previewPage(req, { db, assets }) {
  const url = new URL(req.url), m = url.pathname.match(PREVIEW_PATH);
  const [, kind, id] = m;
  let d = null;
  if (kind === 'city') d = { slug: id };
  else try { const s = await db.doc(`${KINDS[kind]}/${id}`).get(); d = s.exists ? s.data() : null; } catch { d = null; }
  const info = describe(kind, id, d);
  const index = await (await assets.fetch(new Request(`${url.origin}/index.html`))).text();
  // street team links keep their code (?ref=) for the ticket page
  // and widget links say what to open: ?book=1 (an artist's booking form), ?room= (a studio room)
  const keep = { ref: ['show', 'artist', 'coordinator', 'studio'], book: ['artist'], room: ['studio'] };
  const qs = Object.entries(keep).filter(([k, kinds]) => kinds.includes(kind) && url.searchParams.get(k))
    .map(([k]) => `${k}=${url.searchParams.get(k).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)}`).filter(x => !x.endsWith('=')).join('&');
  const route = `/#/${kind}/${id}${qs ? `?${qs}` : ''}`;
  // the app runs from the site root: put the address back to its #/ route before anything else loads
  const boot = `<base href="/">\n  <script>history.replaceState(null, '', ${JSON.stringify(route)});</script>`;
  let html = index.replace('<head>', `<head>\n  ${boot}`);
  if (info) {
    const image = info.photo ? `${url.origin}/og/${kind}/${id}` : `${url.origin}/images/og-default.png`;
    const tags = metaTags({ ...info, url: `${url.origin}${url.pathname}`, image, large: true });
    html = html.replace(/<title>[\s\S]*?<\/title>\s*/, '').replace(/<meta name="description"[^>]*>\s*/, '').replace('</head>', `  ${tags}\n</head>`);
  }
  return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=120',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'strict-origin-when-cross-origin' } });
}

// The page's photo as an image file, for previews. Falls back to the default card.
export async function previewImage(req, { db }) {
  const url = new URL(req.url), [, kind, id] = url.pathname.match(OG_PATH);
  let d = null;
  try { const s = await db.doc(`${KINDS[kind]}/${id}`).get(); d = s.exists ? s.data() : null; } catch { d = null; }
  const src = d && describe(kind, id, d)?.photo ? photoOf(kind, d) : '';
  const dm = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(src);
  if (dm) {
    const bin = atob(dm[2]), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Response(bytes, { headers: { 'Content-Type': dm[1], 'Cache-Control': 'public, max-age=3600' } });
  }
  if (/^https:\/\//.test(src)) return Response.redirect(src, 302);
  return Response.redirect(`${url.origin}/images/og-default.png`, 302);
}

// /sitemap.xml: city pages, venue pages and upcoming shows, for search engines
export async function sitemap(req, { db, now = Date.now() }) {
  const o = new URL(req.url).origin, urls = new Map([[`${o}/`, 'daily']]);
  const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  try {
    let sq = db.collection('shows').where('startsAt', '>=', new Date(now - 86400e3));
    if (sq.select) sq = sq.select('city', 'hidden', 'publishAt', 'status', 'private');
    let vq = db.collection('venues');
    if (vq.select) vq = vq.select('hidden');
    const [shows, venues] = await Promise.all([sq.get(), vq.get()]);
    for (const d of shows.docs) {
      const s = d.data();
      if (s.private) continue;
      if (s.hidden || s.status === 'cancelled' || (s.publishAt && toMs(s.publishAt) > now)) continue;
      urls.set(`${o}/show/${d.id}`, 'daily');
      if (slug(s.city)) urls.set(`${o}/city/${slug(s.city)}`, 'daily');
    }
    for (const d of venues.docs) if (!d.data().hidden) urls.set(`${o}/venue/${d.id}`, 'weekly');
  } catch { /* just the home page */ }
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...urls].map(([u, f]) => `<url><loc>${esc(u)}</loc><changefreq>${f}</changefreq></url>`).join('\n')}\n</urlset>\n`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}
