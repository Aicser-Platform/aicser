#!/usr/bin/env sh
# Make .env from .env.example with random passwords and keys. Run again any time: values already set are kept,
# except published example signing keys (those let anyone forge a sign-in), which are replaced.
set -eu
cd "$(dirname "$0")/.."
command -v openssl >/dev/null 2>&1 || { echo "openssl is needed to generate the keys." >&2; exit 1; }
umask 077
if [ ! -f .env ]; then
  cp .env.example .env
  chmod 600 .env
fi

current() { sed -n "s/^$1=//p" .env | tail -n 1; }
put() {
  if grep -q "^$1=" .env; then
    awk -v k="$1" -v v="$2" 'index($0, k "=") == 1 { print k "=" v; next } { print }' .env > .env.tmp
    mv .env.tmp .env
  else
    printf '%s=%s\n' "$1" "$2" >> .env
  fi
  echo "  $1: generated"
}
fill() { [ -n "$(current "$1")" ] || put "$1" "$2"; }
fill_signing() {
  case "$(current "$1")" in "" | *change-me* | *your-*) put "$1" "$(openssl rand -hex 32)" ;; esac
}

fill_signing SECRET_KEY
fill_signing JWT_SECRET_KEY
fill ENCRYPTION_KEY "$(openssl rand -base64 32 | tr '+/' '-_')"
# A database made earlier keeps the password it was made with: only a new install gets a new one.
fill POSTGRES_PASSWORD "$(openssl rand -hex 24)"
fill REDIS_PASSWORD "$(openssl rand -hex 24)"
echo ".env is ready."
