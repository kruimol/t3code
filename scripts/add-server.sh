#!/usr/bin/env bash
# Installs this fork's Linux build on another Ubuntu server and links it to this machine, or
# updates it there. Run it here, on the machine your devices are paired with. See
# docs/operations/custom-build.md.
#
#   scripts/add-server.sh user@server t3-0.1.18-linux-x64.tar.gz
set -euo pipefail

target=${1:-} archive=${2:-}
name=$(basename "$archive")
if [[ -z $target || $target == -* || ! -f $archive || ! $name =~ ^t3-([0-9]+\.[0-9]+\.[0-9]+)-linux-x64\.tar\.gz$ ]]; then
  echo "Usage: $0 user@server t3-<version>-linux-x64.tar.gz" >&2
  exit 2
fi
version=${BASH_REMATCH[1]}
port=3773
# T3_CLI overrides the command that runs T3 Code on this machine.
read -ra t3 <<<"${T3_CLI:-node $(dirname "$(realpath "$0")")/../apps/server/dist/bin.mjs}"
"${t3[@]}" --version >/dev/null || { echo "T3 Code doesn't run here: ${t3[*]}" >&2; exit 1; }

install_server() {
  set -euo pipefail
  local version=$1 port=$2 ip versions dropin
  # Not local: the trap still needs them after this function returns.
  archive=$3 new=
  trap 'rm -rf "$archive" "$new"' EXIT
  [[ $EUID -ne 0 ]] || { echo "Sign in as a normal user, not root." >&2; exit 1; }
  [[ $(uname -m) == x86_64 ]] || { echo "This build only runs on x86_64." >&2; exit 1; }
  ip=$(ip -4 -o addr show dev wt0 2>/dev/null | awk '{ sub("/.*", "", $4); print $4; exit }')
  [[ -n $ip ]] || { echo "NetBird isn't connected on this server (no address on wt0)." >&2; exit 1; }

  versions=$HOME/.t3/runtime/versions
  mkdir -p "$versions" "$HOME/.config/systemd/user/t3code.service.d"
  new=$(mktemp -d "$versions/.staging-XXXXXX")
  tar -xzf "$archive" -C "$new" --strip-components=1
  "$new/t3" --version >/dev/null
  echo "$version" > "$new/.install-complete"

  # Listens on the NetBird address only, so it has to wait until NetBird has one.
  touch "$HOME/.t3/service.env"
  sed -i '/^T3CODE_\(HOST\|PORT\|LAN\)=/d' "$HOME/.t3/service.env"
  printf 'T3CODE_HOST=%s\nT3CODE_PORT=%s\n' "$ip" "$port" >> "$HOME/.t3/service.env"
  dropin=$HOME/.config/systemd/user/t3code.service.d/netbird.conf
  cat > "$dropin" <<UNIT
[Service]
TimeoutStartSec=infinity
ExecStartPre=/bin/sh -c 'until ip -4 addr show dev wt0 | grep -q "inet $ip/"; do sleep 2; done'
UNIT

  if [[ $(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null) != yes ]]; then
    sudo loginctl enable-linger "$(id -un)"
  fi
  if grep -qs '^ENABLED=yes' /etc/ufw/ufw.conf; then
    sudo ufw allow in on wt0 to any port "$port" proto tcp comment "T3 Code"
  fi

  export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
  systemctl --user stop t3code 2>/dev/null || true
  rm -rf "${versions:?}/$version"
  mv "$new" "$versions/$version"
  "$versions/$version/t3" install
  "$versions/$version/t3" service install
  systemctl --user daemon-reload
  "$versions/$version/t3" service restart
  for _ in $(seq 60); do
    curl -fsS -o /dev/null "http://$ip:$port/.well-known/t3/environment" 2>/dev/null && return
    sleep 1
  done
  echo "T3 Code didn't start; see: $versions/$version/t3 service status" >&2
  exit 1
}

quoted() { printf 'bash -c %q' "$1"; }

echo "Copying $name to $target..."
upload=$(ssh "$target" mktemp /tmp/t3-XXXXXX.tar.gz)
scp -q "$archive" "$target:$upload"
ssh -t "$target" "$(quoted "$(declare -f install_server); install_server $version $port $upload")"

echo "Linking $target to this machine..."
# The code goes over stdin, so it never shows in a process list.
# shellcheck disable=SC2029 # The version, port and script are meant to be filled in here.
ssh "$target" "$(quoted "
  ip=\$(sed -n 's/^T3CODE_HOST=//p' ~/.t3/service.env)
  code=\$(~/.t3/runtime/versions/$version/t3 auth pairing create --ttl 5m --json | sed -n 's/^  \"credential\": \"\(.*\)\",\$/\1/p')
  echo \"http://\$ip:$port \$code\"
")" | "${t3[@]}" environment link --from - --access full-access
