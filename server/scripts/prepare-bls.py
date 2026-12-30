#!/usr/bin/env python3
"""Download/validate BLS 4.0 and emit normalized JSON lines; no database access."""
import argparse
import io
import http.cookiejar
import json
import math
import re
import sys
import unicodedata
import urllib.parse
import urllib.request
import zipfile
from html.parser import HTMLParser
from pathlib import Path

from openpyxl import load_workbook

LANDING = "https://blsdb.de/download"
WORKBOOK = "BLS_4_0_Daten_2025_DE.xlsx"
LIMIT = 150 * 1024 * 1024
OPENER = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
RELEASE = "4.0 (2025)"
MACROS = {"kcal": "ENERCC", "protein": "PROT625", "carbs": "CHO", "fat": "FAT"}


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            href = dict(attrs).get("href", "")
            url = urllib.parse.urljoin(LANDING, href)
            parsed = urllib.parse.urlparse(url)
            if (parsed.scheme == "https" and parsed.hostname in ("blsdb.de", "www.blsdb.de")
                    and parsed.path.endswith("/BLS_4_0_2025_DE.zip")):
                self.links.append(url)


def fetch(url):
    request = urllib.request.Request(url, headers={"User-Agent": "dacho.me/1.0 (https://dacho.me)"})
    with OPENER.open(request, timeout=90) as response:
        data = response.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise ValueError("Download exceeded the size limit.")
    return data


def workbook_bytes(path):
    if path:
        data = Path(path).read_bytes()
    else:
        links = Links()
        links.feed(fetch(LANDING).decode("utf-8"))
        if not links.links:
            raise ValueError("Official BLS download link unavailable. Download the ZIP/XLSX manually.")
        data = fetch(links.links[0])
    if len(data) > LIMIT:
        raise ValueError("Input exceeded the size limit.")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        members = [item for item in archive.infolist() if Path(item.filename).name == WORKBOOK]
        if members:
            if len(members) != 1 or members[0].file_size > LIMIT:
                raise ValueError("Unexpected workbook archive.")
            return archive.read(members[0])
        if "[Content_Types].xml" in archive.namelist():
            return data
    raise ValueError("The download is not the expected BLS workbook or archive.")


def norm(value):
    decomposed = unicodedata.normalize("NFKD", value).lower().replace("ß", "ss")
    return " ".join("".join(c if c.isalnum() else " " for c in decomposed
                            if not unicodedata.combining(c)).split())


def number(value):
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return value if math.isfinite(value) and value >= 0 else None
    if isinstance(value, str) and re.fullmatch(r"\d+(?:[.,]\d+)?", value.strip()):
        parsed = float(value.strip().replace(",", "."))
        return parsed if math.isfinite(parsed) else None
    return None


# BLS 4.0 marks amounts that are too small to quantify as TR, <LOD or <LOQ. Such a
# trace is not a missing value ("-"). Both stay null here because neither has a
# number, and the marker is kept in raw so that the nutrient analysis can tell
# them apart. Also accept a numeric limit such as "< 0,1".
TRACE = re.compile(r"TR|<\s*(?:LOD|LOQ|\d+(?:[.,]\d+)?)(?:\s+or\s+<\s*(?:LOD|LOQ))?")
MISSING = "-"


def marker(raw):
    """The text of a cell without a number, or None if the cell is empty."""
    text = "" if raw is None else str(raw).strip()
    if text and text != MISSING and not TRACE.fullmatch(text):
        raise ValueError(f"Unexpected BLS value: {text[:40]!r}")
    return text or None


def parse(data):
    book = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        # Locate the actual food table by its documented component codes.
        for sheet in book.worksheets:
            rows = sheet.iter_rows(values_only=True)
            for _, row in zip(range(12), rows):
                header = [" ".join(str(x or "").split()) for x in row]
                columns = {}
                for index, value in enumerate(header):
                    match = re.match(r"^(\S+)\s+.+\[\s*([^\]]+?)\s*/\s*100\s*g\s*\]\s*$", value)
                    if match:
                        columns[match.group(1)] = (index, match.group(2), value)
                if not set(MACROS.values()).issubset(columns):
                    continue
                if len(columns) != 138:
                    raise ValueError(f"Expected 138 BLS components, found {len(columns)}.")
                for macro, code in MACROS.items():
                    expected = "kcal" if macro == "kcal" else "g"
                    if columns[code][1] != expected:
                        raise ValueError(f"Unexpected unit for {code}.")
                seen = set()
                for row in rows:
                    if not row or not row[0]:
                        continue
                    code, name, english = [str(x or "").strip() for x in row[:3]]
                    if not re.fullmatch(r"[A-Za-z0-9]{2,40}", code) or not name or code in seen:
                        raise ValueError(f"Unexpected or duplicate BLS food code: {code}")
                    seen.add(code)
                    nutrients = {}
                    for component, (i, unit, label) in columns.items():
                        raw = row[i] if i < len(row) else None
                        value = number(raw)
                        origin = row[i + 1] if i + 1 < len(row) else None
                        reference = row[i + 2] if i + 2 < len(row) else None
                        nutrients[component] = {
                            "value": value, "unit": unit, "label": label,
                            "origin": "" if origin is None else str(origin),
                            "reference": "" if reference is None else str(reference),
                        }
                        text = marker(raw) if value is None else None
                        if text:
                            nutrients[component]["raw"] = text
                    macros = {key: nutrients[component]["value"] for key, component in MACROS.items()}
                    for key, value in macros.items():
                        if value is not None and value > (1000 if key == "kcal" else 100):
                            raise ValueError(f"Invalid {key} value for {code}.")
                    yield {"code": code, "name": name, "english_name": english,
                           "search_text": norm(name + " " + english + " " + code),
                           "release": RELEASE, **macros, "nutrients": nutrients}
                if len(seen) != 7140:
                    raise ValueError(f"Expected 7140 foods in BLS 4.0, found {len(seen)}.")
                return
        raise ValueError("Could not locate the BLS 4.0 food table.")
    finally:
        book.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", nargs="?", help="Local official ZIP or XLSX; omit to download")
    args = parser.parse_args()
    for food in parse(workbook_bytes(args.file)):
        print(json.dumps(food, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
