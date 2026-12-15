# English build

`index.html` (Vietnamese) is the source of truth. `en/index.html` is generated:

    python3 tools/i18n/build_en.py

The script translates every text fragment found in `index.html` using `t1.txt`/`t2.txt`
(index into `vn_text.json`) and `extra.json` (Vietnamese fragment -> English). Context-specific fixes
live in `misc.json`. After editing `index.html`, run the script: it lists any new Vietnamese
fragments that have no translation. Add them to `extra.json` and run it again.
