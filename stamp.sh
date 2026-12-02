#!/bin/sh
# Gives every script a version tag from its contents, so browsers never mix old and new files
# after an update. Writes an import map into public/index.html. Run before each commit
# (sync-shared.sh runs it too).
cd "$(dirname "$0")/public"
python3 - <<'PY'
import hashlib, json, os, re
files = sorted(os.path.join(r, f)[2:] for r, _, fs in os.walk('.') for f in fs if f.endswith('.js'))
v = lambda f: hashlib.sha1(open(f, 'rb').read()).hexdigest()[:10]
imports = {f'./{f}': f'./{f}?v={v(f)}' for f in files}
tag = '<script type="importmap" id="versions">' + json.dumps({'imports': imports}, separators=(',', ':')) + '</script>'
html = open('index.html').read()
html = re.sub(r'\s*<script type="importmap" id="versions">.*?</script>', '', html, flags=re.S)
html = html.replace('  <script type="module" src=', f'  {tag}\n  <script type="module" src=', 1)
html = re.sub(r'src="js/app\.js(\?v=[^"]*)?"', f'src="js/app.js?v={v("js/app.js")}"', html)
css = hashlib.sha1(open('styles.css', 'rb').read()).hexdigest()[:10]
html = re.sub(r'styles\.css\?v=[^"]*', f'styles.css?v={css}', html)
open('index.html', 'w').write(html)
print(f'Stamped {len(files)} scripts.')
PY
