// RMP (Remunerative Media Productions) brand settings for Nightdrive. Edit the roster here when it
// changes; it should match the artist names in the RMP site's content.js.
export const RMP = {
  name: 'Remunerative Media Productions',
  short: 'RMP',
  site: 'https://loss23.github.io/RMPro/',
  email: 'Remunerativerecords@gmail.com',
  // RMP's own account names count too, for events RMP presents
  roster: ['RMP', 'Remunerative Media Productions', 'CUDDiE', 'Apollyon', 'Michael Ville', 'DeeRob', 'E.A.Z.E'],
  links: [
    ['Listen', '#listen'], ['RMP.TV', 'tv.html'], ['Spotlight', 'spotlight.html'], ['Artists', '#artists'], ['Book RMP', '#book'],
  ],
  instagram: 'https://www.instagram.com/remmediapro/',
  youtube: 'https://www.youtube.com/@rrmediapro',
};

const key = s => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const ROSTER = new Set(RMP.roster.map(key));
export const isRmp = name => ROSTER.has(key(name));
export const rmpUrl = path => new URL(path, RMP.site).href;
