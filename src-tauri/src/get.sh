# Oficjalna paczka programu $0 (gh, glab, node) z najnowszego wydania $1, bez menedżera pakietów i bez hasła:
# gh i glab trafiają do ~/.local/bin, Node do ~/.local/share/koordo/node.
# Niczego nie kasuje: pobrane pliki i poprzedni Node zostają w folderze tymczasowym, który sprząta system.
set -eu
get() { curl -fsSL --proto '=https' --retry 2 --max-time 600 "$@"; }
os=$(uname -s | tr '[:upper:]' '[:lower:]')
case $(uname -m) in arm64 | aarch64) arch=arm64 ;; x86_64) arch=amd64 ;; *) echo "unsupported processor: $(uname -m)" >&2; exit 1 ;; esac
work=$(mktemp -d)
if [ "$0" = node ]; then
  # najnowsza wersja LTS: kolumna 10 to nazwa LTS albo „-”
  get "$1/index.tab" -o "$work/index"
  tag=$(awk -F '\t' 'NR > 1 && $10 != "-" { print $1; exit }' "$work/index")
else
  tag=$(get -o /dev/null -w '%{url_effective}' "$1"); tag=${tag##*/}
fi
case $tag in v[0-9]*) ;; *) echo "no release found: $tag" >&2; exit 1 ;; esac
v=${tag#v}
case $0 in
  gh)
    base=https://github.com/cli/cli/releases/download/$tag sums=gh_${v}_checksums.txt
    if [ "$os" = darwin ]; then file=gh_${v}_macOS_$arch.zip; else file=gh_${v}_linux_$arch.tar.gz; fi ;;
  glab) base=https://gitlab.com/gitlab-org/cli/-/releases/$tag/downloads sums=checksums.txt file=glab_${v}_${os}_$arch.tar.gz ;;
  node) base=$1/$tag sums=SHASUMS256.txt file=node-$tag-$os-$(echo "$arch" | sed s/amd64/x64/).tar.gz ;;
esac
cd "$work"
get "$base/$file" -o "$file"
get "$base/$sums" -o sums
want=$(awk -v f="$file" '$2 == f { print $1 }' sums)
have=$( (sha256sum "$file" 2>/dev/null || shasum -a 256 "$file") | awk '{ print $1 }')
if [ -z "$want" ] || [ "$want" != "$have" ]; then echo "checksum mismatch: $file" >&2; exit 1; fi
mkdir out
# tar w macOS rozpakowuje też .zip
tar -xf "$file" -C out
if [ "$0" = node ]; then
  to=$HOME/.local/share/koordo
  mkdir -p "$to"
  if [ -e "$to/node" ]; then mv "$to/node" "$work/old"; fi
  mv out/node-* "$to/node"
else
  mkdir -p "$HOME/.local/bin"
  mv -f "$(find out -type f -path "*bin/$0")" "$HOME/.local/bin/$0"
fi
