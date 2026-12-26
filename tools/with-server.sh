# Runs a command while the game is served on 127.0.0.1:5199, and stops the server when the command ends.
#   bash tools/with-server.sh bun tools/capture.ts --url "http://127.0.0.1:5199/?capture" …
cd "$(dirname "$0")/.."
TOLL_NO_HMR=1 bunx vite --host 127.0.0.1 --port 5199 --strictPort >/dev/null 2>&1 &
server=$!
trap 'kill $server 2>/dev/null' EXIT
for _ in $(seq 1 100); do curl -s -o /dev/null http://127.0.0.1:5199/ && break; sleep 0.1; done
"$@"
