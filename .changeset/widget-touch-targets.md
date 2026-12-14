---
'@fiducy/widget': patch
---

The key widget now tells the host page how tall it is, so the iframe fits its content instead of standing at a fixed 210px and cutting off the bottom on a narrow screen. On a touch screen the key input, the Show button and the Save key button are 44px tall. The key input carries `autocomplete="off"` and the attributes password managers read to skip a field, so a pasted provider key is not offered or saved as a password.
