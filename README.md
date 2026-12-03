# Romaji-Subtitles

## Chrome extension

Load `chrome_extension/` as an unpacked extension, open it on Netflix or Crunchyroll and choose a `.srt` file.

* A Japanese `.srt` (for example Netflix `ja[cc]`) is turned into romaji inside the extension. No Python needed.
  After converting, "Save the romaji .srt" downloads the result.
* A romaji `.srt` loads as it is.

The converter in `chrome_extension/js/romaji/` is a JavaScript port of `translation_script/translation_engine.py`.
It splits words with [Lindera](https://github.com/lindera/lindera) and its built-in UniDic dictionary
(`chrome_extension/lib/lindera/`, about 54 MB). The fix tables at the top of `js/romaji/engine.js`
match the ones in the Python script, so add new fixes to both.

## Python script

```
pip install cutlet fugashi unidic-lite
python translation_script/translation_engine.py episode01.srt
```
