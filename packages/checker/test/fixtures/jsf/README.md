# JSF test vectors

The `*.json` files are the JSON Signature Format test vectors from
[cyberphone/openkeystore](https://github.com/cyberphone/openkeystore) (`testdata/json-signatures`),
Copyright 2018 Anders Rundgren, Apache License 2.0. They are unchanged.

File names: `<key>#<algorithm>@<how the key is given>.json`. `jwk` embeds the public key,
`cer` embeds a certificate path, `kid` names a key id only, `imp` gives no key at all;
`mult` and `chai` are multiple signatures and signature chains; `excl` uses `excludes`.
