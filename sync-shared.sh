#!/bin/sh
# Copies server logic into the web app (demo mode runs it in the browser). Run after editing functions/.
cd "$(dirname "$0")"
cp functions/logic.js public/js/logic.js
cp functions/test/mockdb.js public/js/server/mockdb.js
sed "s#'./logic.js'#'../logic.js'#" functions/handlers.js > public/js/server/handlers.js
echo "Synced."
