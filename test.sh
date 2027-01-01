set -eu
node test-wallet.mjs
node test-email.mjs
root=$PWD
d=$(mktemp -d)
(cd "$d"; exec node "$root/mock.mjs") &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
(cd "$d"; python "$root/test.py")
