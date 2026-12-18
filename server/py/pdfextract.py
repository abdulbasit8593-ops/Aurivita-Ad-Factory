"""Extract the text and the embedded pictures of a PDF brief. Prints JSON to stdout.

usage: python3 pdfextract.py <file.pdf> [image output dir]
Each picture comes with the page text around it, so captions like "FELICIA (with TAVIO):" stay attached.
"""
import json
import os
import re
import sys

import pypdf


def clean(t):
    t = re.sub(r'[ \t]{2,}', ' ', t or '')
    t = re.sub(r' *\n *', '\n', t)
    return t.strip()


def main():
    path = sys.argv[1]
    out_dir = sys.argv[2] if len(sys.argv) > 2 else None
    r = pypdf.PdfReader(path)
    pages, images = [], []
    for i, p in enumerate(r.pages):
        txt = clean(p.extract_text() or '')
        pages.append(txt)
        if not out_dir:
            continue
        try:
            imgs = list(p.images)
        except Exception:
            imgs = []
        for k, im in enumerate(imgs):
            if len(im.data) < 15000:  # icons, bullets
                continue
            ext = os.path.splitext(im.name)[1].lower() or '.png'
            name = f'p{i + 1}-{k + 1}{ext}'
            os.makedirs(out_dir, exist_ok=True)
            with open(os.path.join(out_dir, name), 'wb') as fh:
                fh.write(im.data)
            images.append({'file': name, 'path': os.path.join(out_dir, name), 'page': i + 1, 'context': txt[-400:]})
    print(json.dumps({'pages': len(pages), 'text': '\n\n'.join(pages), 'images': images}))


if __name__ == '__main__':
    main()
