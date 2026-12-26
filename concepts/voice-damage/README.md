# Voice damage test (R240, trial)

A stand-alone page that listens to the table and offers the hits it hears, such as "8 to Goblin 2?", for the DM to tap. It is not part of Roundtable yet. Grant tries it first.

- `listener.py` rereads the last few seconds of the microphone with a free recognizer that runs on the computer (NVIDIA Parakeet through sherpa-onnx). It leans towards numbers, damage types and the names in the fight.
- `table-talk.js` turns one turn's words into hits. It has no page code, so the DM dashboard could load it unchanged.
- `app.py`, `index.html`, `page.js` and `microphone.js` are the test page, served only to this computer.
- `package-windows.sh <empty folder>` builds the Windows folder and zip.
- `check-talk.cjs` checks what the table says against the hits it should give.
- `check.cjs` plays a recorded fight into the page as its microphone. Start `python app.py --no-browser` first.

Measured only with computer voices so far. Side talk nearly as loud as the players is the main weakness.
