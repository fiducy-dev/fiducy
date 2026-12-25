---
'@fiducy/providers': patch
'@fiducy/widget': patch
'@fiducy/sdk': patch
---

Before the gateway seals a widget key for a named provider, it asks that provider whether the key works, with a request that costs no tokens and a 5 second deadline. A clear "not valid" answer refuses the key and the key box says so. Any other answer, or none, seals the key and the box says the provider did not confirm it. `@fiducy/providers` exports `checkKeyWithProvider`. `onHandle` gets that sentence as a third argument, and `<fiducy-key>` shows it under the connected message.
