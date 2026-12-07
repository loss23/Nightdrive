# Connecting the RMP site (loss23/RMPro, live at remmed.io) to Nightdrive

These files make the RMP site list RMP artists' Nightdrive shows under "Upcoming shows" with a
Get tickets button, add a "Tickets" link to the menu, and add a "Book studio time" link to the
Book section.

1. Copy `nightdrive.js` and `nightdrive.css` into the RMPro repo (next to `app.js`).
2. In `index.html`, add after the `styles.css` link:
   `<link rel="stylesheet" href="nightdrive.css">`
   and after the `effects.js` script:
   `<script src="nightdrive.js"></script>`
3. In `config.js`, add this inside `window.RMP_CONFIG` (before `tracks`):

```js
  nightdrive: {
    site: "https://loss23.github.io/Nightdrive/",
    projectId: "nightdrive-9cf12",
    apiKey: "AIzaSyA3O1_rzVKrY0N0bnw54d0ntn3EZcJ_5wg",
    alsoShow: [],
    showAll: false
  },
```

Shows appear when the Nightdrive artist name matches a name in `content.js` (case and punctuation
don't matter). Add other names to `alsoShow`, or set `showAll: true` to list every Nightdrive show.
