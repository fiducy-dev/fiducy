---
'@fiducy/providers': patch
---

Before the gateway seals a widget key for a named provider, it asks that provider whether the key works, with a request that costs no tokens and a 5 second deadline. A clear "not valid" answer refuses the key and the key box says so. When the provider cannot be reached, rate-limits or fails, the key is sealed and the box says it could not be checked. `@fiducy/providers` exports `checkKeyWithProvider`.
