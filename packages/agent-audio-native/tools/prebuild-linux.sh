#!/usr/bin/env bash
# The Linux addon built against an old C library, so that it loads on the systems VS Code itself
# runs on (glibc 2.28 and later). Built on a new system it would ask for that system's glibc.
#
#   bash tools/prebuild-linux.sh <rust triple>     needs docker; the machine's own Rust is used
#
# The image is PyPA's manylinux_2_28 (AlmaLinux 8 with a current compiler), pinned by digest.
set -euo pipefail
triple=$1
case "$triple" in
  x86_64-unknown-linux-gnu)
    image=quay.io/pypa/manylinux_2_28_x86_64@sha256:8b07e7e2192a5b19e30453e93b3e7298989f8f8170a1b067a4c997d94a721851 ;;
  aarch64-unknown-linux-gnu)
    image=quay.io/pypa/manylinux_2_28_aarch64@sha256:b646bdac16619cbb3eb9aa48439b707942ec821a51803d12df3478cb1c2739cb ;;
  *) echo "Not a Linux target: $triple" >&2; exit 1 ;;
esac
cd "$(dirname "$0")/.."
cargo=${CARGO_HOME:-$HOME/.cargo}
rustup=${RUSTUP_HOME:-$HOME/.rustup}
# The crates are fetched here: the container only compiles.
cargo fetch --locked
docker run --rm -v "$PWD:/src" -v "$cargo:/cargo" -v "$rustup:/rustup" \
  -e CARGO_HOME=/cargo -e RUSTUP_HOME=/rustup -e CARGO_TARGET_DIR=/src/target/glibc-2.28 \
  ${DOCKER_RUN_ARGS:-} -w /src "$image" bash -euc "
    # From the distribution's own server, not from whichever mirror answers first.
    sed -i -e 's/^mirrorlist=/#&/' -e 's/^# *baseurl=/baseurl=/' /etc/yum.repos.d/almalinux*.repo
    dnf install -y -q --disablerepo='*' --enablerepo=baseos,appstream alsa-lib-devel
    export PATH=/cargo/bin:\$PATH
    cargo build --release --locked --offline --target $triple
    chown -R $(id -u):$(id -g) target/glibc-2.28 /cargo/registry"
CARGO_TARGET_DIR=target/glibc-2.28 node tools/prebuild.mjs --built --target "$triple"
