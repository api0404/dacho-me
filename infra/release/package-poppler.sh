#!/usr/bin/env bash
set -euo pipefail

destination=$1
pdfinfo=$(command -v pdfinfo)
pdftotext=$(command -v pdftotext)
read -r soname library < <(ldd "$pdftotext" | awk '/^[[:space:]]*libpoppler[.]so[.]/ && $2 == "=>" {print $1, $3}')
test -f "$library"

install -d "$destination/bin" "$destination/lib" "$destination/licenses"
install -m 0644 "$pdfinfo" "$destination/bin/pdfinfo"
install -m 0644 "$pdftotext" "$destination/bin/pdftotext"
install -m 0644 "$library" "$destination/lib/$soname"
for package in poppler-utils "$(dpkg-query -S "*/$soname" | cut -d: -f1)"; do
  install -m 0644 "/usr/share/doc/$package/copyright" "$destination/licenses/$package"
done

# Match the permissions on files written by the production receiver.
for command in pdfinfo pdftotext; do
  /lib64/ld-linux-x86-64.so.2 --library-path "$destination/lib" "$destination/bin/$command" -v
done
