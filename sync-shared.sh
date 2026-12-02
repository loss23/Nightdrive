#!/bin/sh
# Copies server logic into the web app (demo mode runs it in the browser). Run after editing server/.
cd "$(dirname "$0")"
cp server/logic.js public/js/logic.js
cp server/test/mockdb.js public/js/server/mockdb.js
sed "s#'./logic.js'#'../logic.js'#" server/handlers.js > public/js/server/handlers.js
echo "Synced."
./stamp.sh
