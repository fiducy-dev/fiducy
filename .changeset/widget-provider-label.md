---
'@fiducy/providers': patch
'@fiducy/widget': patch
'@fiducy/sdk': patch
---

The key widget takes a `provider` option and sends it to the gateway, which names the provider in the key box and refuses an unknown value. `<fiducy-key>`, `FiducyKey`, `ConnectKeyWidget` and `KeyWidget` pass their provider through. With a provider set, the gateway refuses a key with a space, line break or non-ASCII character inside, quotes, a pasted `NAME=value` line or another provider's prefix, and says which. `@fiducy/providers` exports `PROVIDER_LABELS`, `isProviderName` and `findKeyFormatProblem`.
