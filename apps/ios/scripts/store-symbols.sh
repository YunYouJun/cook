#!/bin/bash
# Archive only the main executable's dSYM, verified against the signed image.
set -euo pipefail
umask 077
archive=${1:?expected xcarchive}
name=${2:?expected executable}
case "$name" in Cook) ;; *) exit 2;; esac
app="$archive/Products/Applications/$name.app/$name"
symbols="$archive/dSYMs/$name.app.dSYM"
dwarf="$symbols/Contents/Resources/DWARF/$name"
image_id() { xcrun dwarfdump --uuid "$1" | awk '$3=="(arm64)" { print $2 }'; }
uuid=$(image_id "$app")
[[ "$uuid" =~ ^[A-Fa-f0-9-]{36}$ && "$uuid" == "$(image_id "$dwarf")" ]]
dest="${YUNLE_SYMBOLS:-$HOME/Library/Application Support/YunleDiagnostics/Symbols}/$uuid"
mkdir -p "$dest"
if [[ ! -d "$dest/$name.app.dSYM" ]]; then
  tmp=$(mktemp -d "$dest/.copy.XXXXXXXX")
  trap 'python3 -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$tmp"' EXIT
  ditto "$symbols" "$tmp/$name.app.dSYM"
  [[ "$(image_id "$tmp/$name.app.dSYM")" == "$uuid" ]]
  mv "$tmp/$name.app.dSYM" "$dest/"
fi
[[ "$(image_id "$dest/$name.app.dSYM")" == "$uuid" ]]
echo "dSYM $name $uuid"
