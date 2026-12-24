# Third-party notices

BlotStudio's Bio-Rad `.1sc` reader (`src/main/import/formats/bioRad1sc.ts`, Prompt 131) is our own TypeScript code. It was written from the file format
specification below and checked against real `.1sc` files; the structure of its "Scan Header" parsing (collection / item / region fields) follows the approach of
the library below.

## biorad1sc_reader (MIT)

https://github.com/itsayellow/biorad1sc_reader

    MIT License

    Copyright (c) 2017 Matthew A. Clapp

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

## File Specification for Bio-Rad 1sc Files (CC BY-SA 4.0)

Matthew A. Clapp, https://github.com/itsayellow/biorad1sc_doc (rendered at https://biorad1sc-doc.readthedocs.io/), licensed under the Creative Commons
Attribution-ShareAlike 4.0 International License (http://creativecommons.org/licenses/by-sa/4.0/). The specification was used to implement the reader; none of its
text is copied into the application. The specification's own acknowledgement: it is based on examining `.1sc` files, with a start from the Open Microscopy
Environment's Bio-Formats documentation of the format.

## Test data used in development only

The five `.1sc` scans and their Image Lab 5.2.1 export TIFFs used to confirm the reader come from the `tests/testdata` folder of biorad1sc_reader (MIT repository; the
scans' own origin is not stated there). They live in the git-ignored, never-packaged `test-corpus/` folder and are not part of the application or its shipped tests.

## What the installer ships

The installer and the packaged app carry other people's code. Their licences apply whatever licence BlotStudio itself has. The packages below are the production
dependency tree of `package.json` (`dependencies` and everything they pull in, not the development tools), as installed on Windows 10/11 (x64). The macOS build
would add the matching `@img/sharp-darwin-*` binaries of sharp, under the same licences. Versions are the installed ones.

| Package | Version | Licence | Link |
|---|---|---|---|
| @hono/node-server | 2.1.11 | MIT | https://www.npmjs.com/package/@hono/node-server |
| @img/sharp-win32-x64 | 0.33.5 | Apache-2.0 AND LGPL-3.0-or-later | https://www.npmjs.com/package/@img/sharp-win32-x64 |
| @modelcontextprotocol/sdk | 1.32.2 | MIT | https://www.npmjs.com/package/@modelcontextprotocol/sdk |
| accepts | 2.0.0 | MIT | https://www.npmjs.com/package/accepts |
| ajv | 8.20.0 | MIT | https://www.npmjs.com/package/ajv |
| ajv | 8.20.0 | MIT | https://www.npmjs.com/package/ajv |
| ajv-formats | 3.0.1 | MIT | https://www.npmjs.com/package/ajv-formats |
| base64-js | 1.5.1 | MIT | https://www.npmjs.com/package/base64-js |
| better-sqlite3 | 11.10.0 | MIT | https://www.npmjs.com/package/better-sqlite3 |
| bindings | 1.5.0 | MIT | https://www.npmjs.com/package/bindings |
| bl | 4.1.0 | MIT | https://www.npmjs.com/package/bl |
| body-parser | 2.4.0 | MIT | https://www.npmjs.com/package/body-parser |
| buffer | 5.7.1 | MIT | https://www.npmjs.com/package/buffer |
| buffer-crc32 | 1.0.0 | MIT | https://www.npmjs.com/package/buffer-crc32 |
| bytes | 3.1.2 | MIT | https://www.npmjs.com/package/bytes |
| call-bind-apply-helpers | 1.0.2 | MIT | https://www.npmjs.com/package/call-bind-apply-helpers |
| call-bound | 1.0.4 | MIT | https://www.npmjs.com/package/call-bound |
| chownr | 1.1.4 | ISC | https://www.npmjs.com/package/chownr |
| color | 4.2.3 | MIT | https://www.npmjs.com/package/color |
| color-convert | 2.0.1 | MIT | https://www.npmjs.com/package/color-convert |
| color-name | 1.1.4 | MIT | https://www.npmjs.com/package/color-name |
| color-string | 1.9.1 | MIT | https://www.npmjs.com/package/color-string |
| content-disposition | 2.0.1 | MIT | https://www.npmjs.com/package/content-disposition |
| content-type | 1.0.5 | MIT | https://www.npmjs.com/package/content-type |
| content-type | 2.1.0 | MIT | https://www.npmjs.com/package/content-type |
| content-type | 2.1.0 | MIT | https://www.npmjs.com/package/content-type |
| content-type | 2.1.0 | MIT | https://www.npmjs.com/package/content-type |
| content-type | 2.1.0 | MIT | https://www.npmjs.com/package/content-type |
| cookie | 0.7.2 | MIT | https://www.npmjs.com/package/cookie |
| cookie-signature | 1.2.2 | MIT | https://www.npmjs.com/package/cookie-signature |
| cors | 2.8.6 | MIT | https://www.npmjs.com/package/cors |
| cross-spawn | 7.0.6 | MIT | https://www.npmjs.com/package/cross-spawn |
| debug | 4.4.3 | MIT | https://www.npmjs.com/package/debug |
| decompress-response | 6.0.0 | MIT | https://www.npmjs.com/package/decompress-response |
| deep-extend | 0.6.0 | MIT | https://www.npmjs.com/package/deep-extend |
| depd | 2.0.0 | MIT | https://www.npmjs.com/package/depd |
| detect-libc | 2.1.2 | Apache-2.0 | https://www.npmjs.com/package/detect-libc |
| dunder-proto | 1.0.1 | MIT | https://www.npmjs.com/package/dunder-proto |
| ee-first | 1.1.1 | MIT | https://www.npmjs.com/package/ee-first |
| encodeurl | 2.0.3 | MIT | https://www.npmjs.com/package/encodeurl |
| end-of-stream | 1.4.5 | MIT | https://www.npmjs.com/package/end-of-stream |
| es-define-property | 1.0.1 | MIT | https://www.npmjs.com/package/es-define-property |
| es-errors | 1.3.0 | MIT | https://www.npmjs.com/package/es-errors |
| es-object-atoms | 1.1.2 | MIT | https://www.npmjs.com/package/es-object-atoms |
| escape-html | 1.0.3 | MIT | https://www.npmjs.com/package/escape-html |
| etag | 1.8.1 | MIT | https://www.npmjs.com/package/etag |
| eventsource | 3.0.7 | MIT | https://www.npmjs.com/package/eventsource |
| eventsource-parser | 3.1.1 | MIT | https://www.npmjs.com/package/eventsource-parser |
| expand-template | 2.0.3 | (MIT OR WTFPL) | https://www.npmjs.com/package/expand-template |
| express | 5.3.0 | MIT | https://www.npmjs.com/package/express |
| express-rate-limit | 8.7.6 | MIT | https://www.npmjs.com/package/express-rate-limit |
| fast-deep-equal | 3.1.3 | MIT | https://www.npmjs.com/package/fast-deep-equal |
| fast-uri | 3.1.9 | BSD-3-Clause | https://www.npmjs.com/package/fast-uri |
| file-uri-to-path | 1.0.0 | MIT | https://www.npmjs.com/package/file-uri-to-path |
| finalhandler | 2.1.1 | MIT | https://www.npmjs.com/package/finalhandler |
| forwarded | 0.2.0 | MIT | https://www.npmjs.com/package/forwarded |
| fresh | 2.0.0 | MIT | https://www.npmjs.com/package/fresh |
| fs-constants | 1.0.0 | MIT | https://www.npmjs.com/package/fs-constants |
| function-bind | 1.1.2 | MIT | https://www.npmjs.com/package/function-bind |
| get-intrinsic | 1.3.0 | MIT | https://www.npmjs.com/package/get-intrinsic |
| get-proto | 1.0.1 | MIT | https://www.npmjs.com/package/get-proto |
| github-from-package | 0.0.0 | MIT | https://www.npmjs.com/package/github-from-package |
| gopd | 1.2.0 | MIT | https://www.npmjs.com/package/gopd |
| has-symbols | 1.1.0 | MIT | https://www.npmjs.com/package/has-symbols |
| hasown | 2.0.4 | MIT | https://www.npmjs.com/package/hasown |
| hono | 4.13.26 | MIT | https://www.npmjs.com/package/hono |
| http-errors | 2.0.1 | MIT | https://www.npmjs.com/package/http-errors |
| iconv-lite | 0.7.3 | MIT | https://www.npmjs.com/package/iconv-lite |
| iconv-lite | 0.7.3 | MIT | https://www.npmjs.com/package/iconv-lite |
| ieee754 | 1.2.1 | BSD-3-Clause | https://www.npmjs.com/package/ieee754 |
| inherits | 2.0.4 | ISC | https://www.npmjs.com/package/inherits |
| ini | 1.3.8 | ISC | https://www.npmjs.com/package/ini |
| ip-address | 10.5.0 | MIT | https://www.npmjs.com/package/ip-address |
| ipaddr.js | 1.9.1 | MIT | https://www.npmjs.com/package/ipaddr.js |
| is-arrayish | 0.3.4 | MIT | https://www.npmjs.com/package/is-arrayish |
| is-promise | 4.0.0 | MIT | https://www.npmjs.com/package/is-promise |
| isexe | 2.0.0 | ISC | https://www.npmjs.com/package/isexe |
| jose | 6.3.1 | MIT | https://www.npmjs.com/package/jose |
| js-tokens | 4.0.0 | MIT | https://www.npmjs.com/package/js-tokens |
| json-schema-traverse | 1.0.0 | MIT | https://www.npmjs.com/package/json-schema-traverse |
| json-schema-traverse | 1.0.0 | MIT | https://www.npmjs.com/package/json-schema-traverse |
| json-schema-typed | 8.0.2 | BSD-2-Clause | https://www.npmjs.com/package/json-schema-typed |
| loose-envify | 1.4.0 | MIT | https://www.npmjs.com/package/loose-envify |
| math-intrinsics | 1.1.0 | MIT | https://www.npmjs.com/package/math-intrinsics |
| media-typer | 1.1.1 | MIT | https://www.npmjs.com/package/media-typer |
| merge-descriptors | 2.0.0 | MIT | https://www.npmjs.com/package/merge-descriptors |
| mime-db | 1.54.0 | MIT | https://www.npmjs.com/package/mime-db |
| mime-db | 1.54.0 | MIT | https://www.npmjs.com/package/mime-db |
| mime-db | 1.54.0 | MIT | https://www.npmjs.com/package/mime-db |
| mime-db | 1.54.0 | MIT | https://www.npmjs.com/package/mime-db |
| mime-types | 3.0.2 | MIT | https://www.npmjs.com/package/mime-types |
| mime-types | 3.0.2 | MIT | https://www.npmjs.com/package/mime-types |
| mime-types | 3.0.2 | MIT | https://www.npmjs.com/package/mime-types |
| mime-types | 3.0.2 | MIT | https://www.npmjs.com/package/mime-types |
| mimic-response | 3.1.0 | MIT | https://www.npmjs.com/package/mimic-response |
| minimist | 1.2.8 | MIT | https://www.npmjs.com/package/minimist |
| mkdirp-classic | 0.5.3 | MIT | https://www.npmjs.com/package/mkdirp-classic |
| ms | 2.1.3 | MIT | https://www.npmjs.com/package/ms |
| napi-build-utils | 2.0.0 | MIT | https://www.npmjs.com/package/napi-build-utils |
| negotiator | 1.1.0 | MIT | https://www.npmjs.com/package/negotiator |
| node-abi | 3.94.0 | MIT | https://www.npmjs.com/package/node-abi |
| object-assign | 4.1.1 | MIT | https://www.npmjs.com/package/object-assign |
| object-inspect | 1.14.0 | MIT | https://www.npmjs.com/package/object-inspect |
| on-finished | 2.4.2 | MIT | https://www.npmjs.com/package/on-finished |
| once | 1.4.0 | ISC | https://www.npmjs.com/package/once |
| parseurl | 1.3.3 | MIT | https://www.npmjs.com/package/parseurl |
| path-key | 3.1.1 | MIT | https://www.npmjs.com/package/path-key |
| path-to-regexp | 8.4.2 | MIT | https://www.npmjs.com/package/path-to-regexp |
| pend | 1.2.0 | MIT | https://www.npmjs.com/package/pend |
| pkce-challenge | 5.0.2 | MIT | https://www.npmjs.com/package/pkce-challenge |
| prebuild-install | 7.1.3 | MIT | https://www.npmjs.com/package/prebuild-install |
| proxy-addr | 2.0.8 | MIT | https://www.npmjs.com/package/proxy-addr |
| pump | 3.0.4 | MIT | https://www.npmjs.com/package/pump |
| qs | 6.17.2 | BSD-3-Clause | https://www.npmjs.com/package/qs |
| range-parser | 1.3.0 | MIT | https://www.npmjs.com/package/range-parser |
| raw-body | 3.0.2 | MIT | https://www.npmjs.com/package/raw-body |
| rc | 1.2.8 | (BSD-2-Clause OR MIT OR Apache-2.0) | https://www.npmjs.com/package/rc |
| react | 18.3.1 | MIT | https://www.npmjs.com/package/react |
| react-dom | 18.3.1 | MIT | https://www.npmjs.com/package/react-dom |
| readable-stream | 3.6.2 | MIT | https://www.npmjs.com/package/readable-stream |
| require-from-string | 2.0.2 | MIT | https://www.npmjs.com/package/require-from-string |
| router | 2.3.0 | MIT | https://www.npmjs.com/package/router |
| safe-buffer | 5.2.1 | MIT | https://www.npmjs.com/package/safe-buffer |
| safer-buffer | 2.1.2 | MIT | https://www.npmjs.com/package/safer-buffer |
| scheduler | 0.23.2 | MIT | https://www.npmjs.com/package/scheduler |
| semver | 7.8.5 | ISC | https://www.npmjs.com/package/semver |
| semver | 7.8.5 | ISC | https://www.npmjs.com/package/semver |
| send | 1.2.1 | MIT | https://www.npmjs.com/package/send |
| serve-static | 2.2.1 | MIT | https://www.npmjs.com/package/serve-static |
| setprototypeof | 1.2.0 | ISC | https://www.npmjs.com/package/setprototypeof |
| sharp | 0.33.5 | Apache-2.0 | https://www.npmjs.com/package/sharp |
| shebang-command | 2.0.0 | MIT | https://www.npmjs.com/package/shebang-command |
| shebang-regex | 3.0.0 | MIT | https://www.npmjs.com/package/shebang-regex |
| side-channel | 1.1.1 | MIT | https://www.npmjs.com/package/side-channel |
| side-channel-list | 1.0.1 | MIT | https://www.npmjs.com/package/side-channel-list |
| side-channel-map | 1.0.1 | MIT | https://www.npmjs.com/package/side-channel-map |
| side-channel-weakmap | 1.0.2 | MIT | https://www.npmjs.com/package/side-channel-weakmap |
| simple-concat | 1.0.1 | MIT | https://www.npmjs.com/package/simple-concat |
| simple-get | 4.0.1 | MIT | https://www.npmjs.com/package/simple-get |
| simple-swizzle | 0.2.4 | MIT | https://www.npmjs.com/package/simple-swizzle |
| statuses | 2.0.2 | MIT | https://www.npmjs.com/package/statuses |
| string_decoder | 1.3.0 | MIT | https://www.npmjs.com/package/string_decoder |
| strip-json-comments | 2.0.1 | MIT | https://www.npmjs.com/package/strip-json-comments |
| tar-fs | 2.1.5 | MIT | https://www.npmjs.com/package/tar-fs |
| tar-stream | 2.2.0 | MIT | https://www.npmjs.com/package/tar-stream |
| toidentifier | 1.0.1 | MIT | https://www.npmjs.com/package/toidentifier |
| tunnel-agent | 0.6.0 | Apache-2.0 | https://www.npmjs.com/package/tunnel-agent |
| type-is | 2.1.0 | MIT | https://www.npmjs.com/package/type-is |
| unpipe | 1.0.0 | MIT | https://www.npmjs.com/package/unpipe |
| util-deprecate | 1.0.2 | MIT | https://www.npmjs.com/package/util-deprecate |
| vary | 1.1.2 | MIT | https://www.npmjs.com/package/vary |
| which | 2.0.2 | ISC | https://www.npmjs.com/package/which |
| wrappy | 1.0.2 | ISC | https://www.npmjs.com/package/wrappy |
| yauzl | 3.4.0 | MIT | https://www.npmjs.com/package/yauzl |
| yazl | 3.3.1 | MIT | https://www.npmjs.com/package/yazl |
| zod | 4.4.3 | MIT | https://www.npmjs.com/package/zod |
| zod-to-json-schema | 3.25.2 | ISC | https://www.npmjs.com/package/zod-to-json-schema |

## Copyright lines

The copyright line of each package, taken from the licence file inside the package (a package whose file has no copyright line is not listed).

- @hono/node-server: Copyright (c) 2022 - present, Yusuke Wada and Hono contributors
- @modelcontextprotocol/sdk: Copyright (c) 2024 Anthropic, PBC
- accepts: Copyright (c) 2014 Jonathan Ong; Copyright (c) 2015 Douglas Christopher Wilson
- ajv: Copyright (c) 2015-2021 Evgeny Poberezkin
- ajv-formats: Copyright (c) 2020 Evgeny Poberezkin
- base64-js: Copyright (c) 2014 Jameson Little
- better-sqlite3: Copyright (c) 2017 Joshua Wise
- bindings: Copyright (c) 2012 Nathan Rajlich &lt;&gt;
- bl: Copyright (c) 2013-2019 bl contributors
- body-parser: Copyright (c) 2014 Jonathan Ong; Copyright (c) 2014-2015 Douglas Christopher Wilson
- buffer: Copyright (c) Feross Aboukhadijeh, and other contributors.
- buffer-crc32: Copyright (c) 2013-2024 Brian J. Brennan
- bytes: Copyright (c) 2012-2014 TJ Holowaychuk; Copyright (c) 2015 Jed Watson
- call-bind-apply-helpers: Copyright (c) 2024 Jordan Harband
- call-bound: Copyright (c) 2024 Jordan Harband
- chownr: Copyright (c) Isaac Z. Schlueter and Contributors
- color: Copyright (c) 2012 Heather Arthur
- color-convert: Copyright (c) 2011-2016 Heather Arthur
- color-name: Copyright (c) 2015 Dmitry Ivanov
- color-string: Copyright (c) 2011 Heather Arthur
- content-disposition: Copyright (c) 2014-2017 Douglas Christopher Wilson
- content-type: Copyright (c) 2015 Douglas Christopher Wilson
- cookie: Copyright (c) 2012-2014 Roman Shtylman; Copyright (c) 2015 Douglas Christopher Wilson
- cookie-signature: Copyright (c) 2012–2024 LearnBoost and other contributors;
- cors: Copyright (c) 2013 Troy Goode
- cross-spawn: Copyright (c) 2018 Made With MOXY Lda
- debug: Copyright (c) 2014-2017 TJ Holowaychuk; Copyright (c) 2018-2021 Josh Junon
- decompress-response: Copyright (c) Sindre Sorhus
- deep-extend: Copyright (c) 2013-2018, Viacheslav Lotsmanov
- depd: Copyright (c) 2014-2018 Douglas Christopher Wilson
- dunder-proto: Copyright (c) 2024 ECMAScript Shims
- ee-first: Copyright (c) 2014 Jonathan Ong
- encodeurl: Copyright (c) 2016 Douglas Christopher Wilson
- end-of-stream: Copyright (c) 2014 Mathias Buus
- es-define-property: Copyright (c) 2024 Jordan Harband
- es-errors: Copyright (c) 2024 Jordan Harband
- es-object-atoms: Copyright (c) 2024 Jordan Harband
- escape-html: Copyright (c) 2012-2013 TJ Holowaychuk; Copyright (c) 2015 Andreas Lubbe; Copyright (c) 2015 Tiancheng "Timothy" Gu
- etag: Copyright (c) 2014-2016 Douglas Christopher Wilson
- eventsource: Copyright (c) EventSource GitHub organisation
- eventsource-parser: Copyright (c) 2026 Espen Hovlandsdal
- expand-template: Copyright (c) 2018 Lars-Magnus Skog
- express: Copyright (c) 2009-2014 TJ Holowaychuk; Copyright (c) 2013-2014 Roman Shtylman; Copyright (c) 2014-2015 Douglas Christopher Wilson
- express-rate-limit: Copyright 2023 Nathan Friedly, Vedant K
- fast-deep-equal: Copyright (c) 2017 Evgeny Poberezkin
- fast-uri: Copyright (c) 2011-2021, Gary Court until https://github.com/garycourt/uri-js/commit/a1acf730b4bba3f1097c9f52e7d9d3aba8cdcaae; Copyright (c) 2021-present The Fastify team
- file-uri-to-path: Copyright (c) 2014 Nathan Rajlich
- finalhandler: Copyright (c) 2014-2022 Douglas Christopher Wilson
- forwarded: Copyright (c) 2014-2017 Douglas Christopher Wilson
- fresh: Copyright (c) 2012 TJ Holowaychuk; Copyright (c) 2016-2017 Douglas Christopher Wilson
- fs-constants: Copyright (c) 2018 Mathias Buus
- function-bind: Copyright (c) 2013 Raynos.
- get-intrinsic: Copyright (c) 2020 Jordan Harband
- get-proto: Copyright (c) 2025 Jordan Harband
- gopd: Copyright (c) 2022 Jordan Harband
- has-symbols: Copyright (c) 2016 Jordan Harband
- hasown: Copyright (c) Jordan Harband and contributors
- hono: Copyright (c) 2021 - present, Yusuke Wada and Hono contributors
- http-errors: Copyright (c) 2014 Jonathan Ong; Copyright (c) 2016 Douglas Christopher Wilson
- iconv-lite: Copyright (c) 2011 Alexander Shtuchkin
- ieee754: Copyright 2008 Fair Oaks Labs, Inc.
- inherits: Copyright (c) Isaac Z. Schlueter
- ini: Copyright (c) Isaac Z. Schlueter and Contributors
- ip-address: Copyright (C) 2011 by Beau Gunderson
- ipaddr.js: Copyright (C) 2011-2017 whitequark
- is-arrayish: Copyright (c) 2015 JD Ballard
- is-promise: Copyright (c) 2014 Forbes Lindesay
- isexe: Copyright (c) Isaac Z. Schlueter and Contributors
- jose: Copyright (c) 2018 Filip Skokan
- js-tokens: Copyright (c) 2014, 2015, 2016, 2017, 2018 Simon Lydell
- json-schema-traverse: Copyright (c) 2017 Evgeny Poberezkin
- loose-envify: Copyright (c) 2015 Andres Suarez
- math-intrinsics: Copyright (c) 2024 ECMAScript Shims
- media-typer: Copyright (c) 2014-2017 Douglas Christopher Wilson
- merge-descriptors: Copyright (c) Jonathan Ong; Copyright (c) Douglas Christopher Wilson; Copyright (c) Sindre Sorhus
- mime-db: Copyright (c) 2014 Jonathan Ong; Copyright (c) 2015-2022 Douglas Christopher Wilson
- mime-types: Copyright (c) 2014 Jonathan Ong; Copyright (c) 2015 Douglas Christopher Wilson
- mimic-response: Copyright (c) Sindre Sorhus
- mkdirp-classic: Copyright (c) 2020 James Halliday () and Mathias Buus
- ms: Copyright (c) 2020 Vercel, Inc.
- napi-build-utils: Copyright (c) 2018 inspiredware
- negotiator: Copyright (c) 2012-2014 Federico Romero; Copyright (c) 2012-2014 Isaac Z. Schlueter; Copyright (c) 2014-2015 Douglas Christopher Wilson
- node-abi: Copyright (c) 2016 Lukas Geiger
- object-assign: Copyright (c) Sindre Sorhus (sindresorhus.com)
- object-inspect: Copyright (c) 2013 James Halliday
- on-finished: Copyright (c) 2013 Jonathan Ong; Copyright (c) 2014 Douglas Christopher Wilson
- once: Copyright (c) Isaac Z. Schlueter and Contributors
- parseurl: Copyright (c) 2014 Jonathan Ong; Copyright (c) 2014-2017 Douglas Christopher Wilson
- path-key: Copyright (c) Sindre Sorhus (sindresorhus.com)
- path-to-regexp: Copyright (c) 2014 Blake Embrey ()
- pend: Copyright (c) 2014 Andrew Kelley
- pkce-challenge: Copyright (c) 2019
- prebuild-install: Copyright (c) 2015 Mathias Buus
- proxy-addr: Copyright (c) 2014-2016 Douglas Christopher Wilson
- pump: Copyright (c) 2014 Mathias Buus
- qs: Copyright (c) 2014, Nathan LaFreniere and other [contributors]
- range-parser: Copyright (c) 2012-2014 TJ Holowaychuk; Copyright (c) 2015-2016 Douglas Christopher Wilson <
- raw-body: Copyright (c) 2013-2014 Jonathan Ong; Copyright (c) 2014-2022 Douglas Christopher Wilson
- rc: Copyright (c) 2011 Dominic Tarr; Copyright (c) 2013, Dominic Tarr
- react: Copyright (c) Facebook, Inc. and its affiliates.
- react-dom: Copyright (c) Facebook, Inc. and its affiliates.
- require-from-string: Copyright (c) Vsevolod Strukchinsky (github.com/floatdrop)
- router: Copyright (c) 2013 Roman Shtylman; Copyright (c) 2014-2022 Douglas Christopher Wilson
- safe-buffer: Copyright (c) Feross Aboukhadijeh
- safer-buffer: Copyright (c) 2018 Nikita Skovoroda
- scheduler: Copyright (c) Facebook, Inc. and its affiliates.
- semver: Copyright (c) Isaac Z. Schlueter and Contributors
- send: Copyright (c) 2012 TJ Holowaychuk; Copyright (c) 2014-2022 Douglas Christopher Wilson
- serve-static: Copyright (c) 2010 Sencha Inc.; Copyright (c) 2011 LearnBoost; Copyright (c) 2011 TJ Holowaychuk; Copyright (c) 2014-2016 Douglas Christopher Wilson
- setprototypeof: Copyright (c) 2015, Wes Todd
- shebang-command: Copyright (c) Kevin Mårtensson (github.com/kevva)
- shebang-regex: Copyright (c) Sindre Sorhus (sindresorhus.com)
- side-channel: Copyright (c) 2019 Jordan Harband
- side-channel-list: Copyright (c) 2024 Jordan Harband
- side-channel-map: Copyright (c) 2024 Jordan Harband
- side-channel-weakmap: Copyright (c) 2019 Jordan Harband
- simple-concat: Copyright (c) Feross Aboukhadijeh
- simple-get: Copyright (c) Feross Aboukhadijeh
- simple-swizzle: Copyright (c) 2015 Josh Junon
- statuses: Copyright (c) 2014 Jonathan Ong; Copyright (c) 2016 Douglas Christopher Wilson
- strip-json-comments: Copyright (c) Sindre Sorhus (sindresorhus.com)
- tar-fs: Copyright (c) 2014 Mathias Buus
- tar-stream: Copyright (c) 2014 Mathias Buus
- toidentifier: Copyright (c) 2016 Douglas Christopher Wilson
- type-is: Copyright (c) 2014 Jonathan Ong; Copyright (c) 2014-2015 Douglas Christopher Wilson
- unpipe: Copyright (c) 2015 Douglas Christopher Wilson
- util-deprecate: Copyright (c) 2014 Nathan Rajlich
- vary: Copyright (c) 2014-2017 Douglas Christopher Wilson
- which: Copyright (c) Isaac Z. Schlueter and Contributors
- wrappy: Copyright (c) Isaac Z. Schlueter and Contributors
- yauzl: Copyright (c) 2014 Josh Wolfe
- yazl: Copyright (c) 2014 Josh Wolfe
- zod: Copyright (c) 2025 Colin McDonnell
- zod-to-json-schema: Copyright (c) 2020, Stefan Terdell

## Licence texts

### MIT (most packages above)

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

### ISC

    Permission to use, copy, modify, and/or distribute this software for any
    purpose with or without fee is hereby granted, provided that the above
    copyright notice and this permission notice appear in all copies.

    THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
    WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
    MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
    ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
    WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
    ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
    OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

### BSD-2-Clause (json-schema-typed, and an option of rc)

    Redistribution and use in source and binary forms, with or without
    modification, are permitted provided that the following conditions are met:

    1. Redistributions of source code must retain the above copyright notice, this
       list of conditions and the following disclaimer.

    2. Redistributions in binary form must reproduce the above copyright notice,
       this list of conditions and the following disclaimer in the documentation
       and/or other materials provided with the distribution.

    THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
    AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
    IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
    DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
    FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
    DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
    SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
    CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
    OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
    OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

### BSD-3-Clause (fast-uri, ieee754, qs)

    Redistribution and use in source and binary forms, with or without
    modification, are permitted provided that the following conditions are met:

    1. Redistributions of source code must retain the above copyright notice, this
       list of conditions and the following disclaimer.

    2. Redistributions in binary form must reproduce the above copyright notice,
       this list of conditions and the following disclaimer in the documentation
       and/or other materials provided with the distribution.

    3. Neither the name of the copyright holder nor the names of its
       contributors may be used to endorse or promote products derived from
       this software without specific prior written permission.

    THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
    AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
    IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
    DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
    FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
    DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
    SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
    CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
    OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
    OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

### Apache-2.0 (sharp, detect-libc, tunnel-agent, and the sharp binary below)

None of these packages ships a NOTICE file. The licence text:

    Apache License
    Version 2.0, January 2004
    http://www.apache.org/licenses/

    TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

    1. Definitions.

    "License" shall mean the terms and conditions for use, reproduction, and
    distribution as defined by Sections 1 through 9 of this document.

    "Licensor" shall mean the copyright owner or entity authorized by the copyright
    owner that is granting the License.

    "Legal Entity" shall mean the union of the acting entity and all other entities
    that control, are controlled by, or are under common control with that entity.
    For the purposes of this definition, "control" means (i) the power, direct or
    indirect, to cause the direction or management of such entity, whether by
    contract or otherwise, or (ii) ownership of fifty percent (50%) or more of the
    outstanding shares, or (iii) beneficial ownership of such entity.

    "You" (or "Your") shall mean an individual or Legal Entity exercising
    permissions granted by this License.

    "Source" form shall mean the preferred form for making modifications, including
    but not limited to software source code, documentation source, and configuration
    files.

    "Object" form shall mean any form resulting from mechanical transformation or
    translation of a Source form, including but not limited to compiled object code,
    generated documentation, and conversions to other media types.

    "Work" shall mean the work of authorship, whether in Source or Object form, made
    available under the License, as indicated by a copyright notice that is included
    in or attached to the work (an example is provided in the Appendix below).

    "Derivative Works" shall mean any work, whether in Source or Object form, that
    is based on (or derived from) the Work and for which the editorial revisions,
    annotations, elaborations, or other modifications represent, as a whole, an
    original work of authorship. For the purposes of this License, Derivative Works
    shall not include works that remain separable from, or merely link (or bind by
    name) to the interfaces of, the Work and Derivative Works thereof.

    "Contribution" shall mean any work of authorship, including the original version
    of the Work and any modifications or additions to that Work or Derivative Works
    thereof, that is intentionally submitted to Licensor for inclusion in the Work
    by the copyright owner or by an individual or Legal Entity authorized to submit
    on behalf of the copyright owner. For the purposes of this definition,
    "submitted" means any form of electronic, verbal, or written communication sent
    to the Licensor or its representatives, including but not limited to
    communication on electronic mailing lists, source code control systems, and
    issue tracking systems that are managed by, or on behalf of, the Licensor for
    the purpose of discussing and improving the Work, but excluding communication
    that is conspicuously marked or otherwise designated in writing by the copyright
    owner as "Not a Contribution."

    "Contributor" shall mean Licensor and any individual or Legal Entity on behalf
    of whom a Contribution has been received by Licensor and subsequently
    incorporated within the Work.

    2. Grant of Copyright License.

    Subject to the terms and conditions of this License, each Contributor hereby
    grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free,
    irrevocable copyright license to reproduce, prepare Derivative Works of,
    publicly display, publicly perform, sublicense, and distribute the Work and such
    Derivative Works in Source or Object form.

    3. Grant of Patent License.

    Subject to the terms and conditions of this License, each Contributor hereby
    grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free,
    irrevocable (except as stated in this section) patent license to make, have
    made, use, offer to sell, sell, import, and otherwise transfer the Work, where
    such license applies only to those patent claims licensable by such Contributor
    that are necessarily infringed by their Contribution(s) alone or by combination
    of their Contribution(s) with the Work to which such Contribution(s) was
    submitted. If You institute patent litigation against any entity (including a
    cross-claim or counterclaim in a lawsuit) alleging that the Work or a
    Contribution incorporated within the Work constitutes direct or contributory
    patent infringement, then any patent licenses granted to You under this License
    for that Work shall terminate as of the date such litigation is filed.

    4. Redistribution.

    You may reproduce and distribute copies of the Work or Derivative Works thereof
    in any medium, with or without modifications, and in Source or Object form,
    provided that You meet the following conditions:

    You must give any other recipients of the Work or Derivative Works a copy of
    this License; and
    You must cause any modified files to carry prominent notices stating that You
    changed the files; and
    You must retain, in the Source form of any Derivative Works that You distribute,
    all copyright, patent, trademark, and attribution notices from the Source form
    of the Work, excluding those notices that do not pertain to any part of the
    Derivative Works; and
    If the Work includes a "NOTICE" text file as part of its distribution, then any
    Derivative Works that You distribute must include a readable copy of the
    attribution notices contained within such NOTICE file, excluding those notices
    that do not pertain to any part of the Derivative Works, in at least one of the
    following places: within a NOTICE text file distributed as part of the
    Derivative Works; within the Source form or documentation, if provided along
    with the Derivative Works; or, within a display generated by the Derivative
    Works, if and wherever such third-party notices normally appear. The contents of
    the NOTICE file are for informational purposes only and do not modify the
    License. You may add Your own attribution notices within Derivative Works that
    You distribute, alongside or as an addendum to the NOTICE text from the Work,
    provided that such additional attribution notices cannot be construed as
    modifying the License.
    You may add Your own copyright statement to Your modifications and may provide
    additional or different license terms and conditions for use, reproduction, or
    distribution of Your modifications, or for any such Derivative Works as a whole,
    provided Your use, reproduction, and distribution of the Work otherwise complies
    with the conditions stated in this License.

    5. Submission of Contributions.

    Unless You explicitly state otherwise, any Contribution intentionally submitted
    for inclusion in the Work by You to the Licensor shall be under the terms and
    conditions of this License, without any additional terms or conditions.
    Notwithstanding the above, nothing herein shall supersede or modify the terms of
    any separate license agreement you may have executed with Licensor regarding
    such Contributions.

    6. Trademarks.

    This License does not grant permission to use the trade names, trademarks,
    service marks, or product names of the Licensor, except as required for
    reasonable and customary use in describing the origin of the Work and
    reproducing the content of the NOTICE file.

    7. Disclaimer of Warranty.

    Unless required by applicable law or agreed to in writing, Licensor provides the
    Work (and each Contributor provides its Contributions) on an "AS IS" BASIS,
    WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied,
    including, without limitation, any warranties or conditions of TITLE,
    NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A PARTICULAR PURPOSE. You are
    solely responsible for determining the appropriateness of using or
    redistributing the Work and assume any risks associated with Your exercise of
    permissions under this License.

    8. Limitation of Liability.

    In no event and under no legal theory, whether in tort (including negligence),
    contract, or otherwise, unless required by applicable law (such as deliberate
    and grossly negligent acts) or agreed to in writing, shall any Contributor be
    liable to You for damages, including any direct, indirect, special, incidental,
    or consequential damages of any character arising as a result of this License or
    out of the use or inability to use the Work (including but not limited to
    damages for loss of goodwill, work stoppage, computer failure or malfunction, or
    any and all other commercial damages or losses), even if such Contributor has
    been advised of the possibility of such damages.

    9. Accepting Warranty or Additional Liability.

    While redistributing the Work or Derivative Works thereof, You may choose to
    offer, and charge a fee for, acceptance of support, warranty, indemnity, or
    other liability obligations and/or rights consistent with this License. However,
    in accepting such obligations, You may act only on Your own behalf and on Your
    sole responsibility, not on behalf of any other Contributor, and only if You
    agree to indemnify, defend, and hold each Contributor harmless for any liability
    incurred by, or claims asserted against, such Contributor by reason of your
    accepting any such warranty or additional liability.

    END OF TERMS AND CONDITIONS

    APPENDIX: How to apply the Apache License to your work

    To apply the Apache License to your work, attach the following boilerplate
    notice, with the fields enclosed by brackets "[]" replaced with your own
    identifying information. (Don't include the brackets!) The text should be
    enclosed in the appropriate comment syntax for the file format. We also
    recommend that a file or class name and description of purpose be included on
    the same "printed page" as the copyright notice for easier identification within
    third-party archives.

       Copyright [yyyy] [name of copyright owner]

       Licensed under the Apache License, Version 2.0 (the "License");
       you may not use this file except in compliance with the License.
       You may obtain a copy of the License at

         http://www.apache.org/licenses/LICENSE-2.0

       Unless required by applicable law or agreed to in writing, software
       distributed under the License is distributed on an "AS IS" BASIS,
       WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
       See the License for the specific language governing permissions and
       limitations under the License.

### libvips and its libraries, in the sharp binary (LGPL-3.0-or-later)

The package `@img/sharp-win32-x64` (the prebuilt sharp binary for Windows) is licensed `Apache-2.0 AND LGPL-3.0-or-later`: sharp's own code is Apache-2.0, and the
prebuilt libvips shared libraries inside it (`libvips-42.dll`, `libvips-cpp.dll`, and the libraries listed in that package's `versions.json`, for example libvips 8.15.3,
libwebp, libtiff, libpng, mozjpeg, lcms, glib, cairo, pango, librsvg) are LGPL-3.0-or-later or under their own permissive licences. BlotStudio uses them unmodified, as
separate shared libraries (DLLs) that stay replaceable in the installed app's `resources/app.asar.unpacked` folder. The source of libvips is at
https://github.com/libvips/libvips and of the other libraries at the addresses given by https://github.com/lovell/sharp-libvips. The LGPL-3.0 text:

    GNU LESSER GENERAL PUBLIC LICENSE
                           Version 3, 29 June 2007

     Copyright (C) 2007 Free Software Foundation, Inc. <http://fsf.org/>
     Everyone is permitted to copy and distribute verbatim copies
     of this license document, but changing it is not allowed.


      This version of the GNU Lesser General Public License incorporates
    the terms and conditions of version 3 of the GNU General Public
    License, supplemented by the additional permissions listed below.

      0. Additional Definitions.

      As used herein, "this License" refers to version 3 of the GNU Lesser
    General Public License, and the "GNU GPL" refers to version 3 of the GNU
    General Public License.

      "The Library" refers to a covered work governed by this License,
    other than an Application or a Combined Work as defined below.

      An "Application" is any work that makes use of an interface provided
    by the Library, but which is not otherwise based on the Library.
    Defining a subclass of a class defined by the Library is deemed a mode
    of using an interface provided by the Library.

      A "Combined Work" is a work produced by combining or linking an
    Application with the Library.  The particular version of the Library
    with which the Combined Work was made is also called the "Linked
    Version".

      The "Minimal Corresponding Source" for a Combined Work means the
    Corresponding Source for the Combined Work, excluding any source code
    for portions of the Combined Work that, considered in isolation, are
    based on the Application, and not on the Linked Version.

      The "Corresponding Application Code" for a Combined Work means the
    object code and/or source code for the Application, including any data
    and utility programs needed for reproducing the Combined Work from the
    Application, but excluding the System Libraries of the Combined Work.

      1. Exception to Section 3 of the GNU GPL.

      You may convey a covered work under sections 3 and 4 of this License
    without being bound by section 3 of the GNU GPL.

      2. Conveying Modified Versions.

      If you modify a copy of the Library, and, in your modifications, a
    facility refers to a function or data to be supplied by an Application
    that uses the facility (other than as an argument passed when the
    facility is invoked), then you may convey a copy of the modified
    version:

       a) under this License, provided that you make a good faith effort to
       ensure that, in the event an Application does not supply the
       function or data, the facility still operates, and performs
       whatever part of its purpose remains meaningful, or

       b) under the GNU GPL, with none of the additional permissions of
       this License applicable to that copy.

      3. Object Code Incorporating Material from Library Header Files.

      The object code form of an Application may incorporate material from
    a header file that is part of the Library.  You may convey such object
    code under terms of your choice, provided that, if the incorporated
    material is not limited to numerical parameters, data structure
    layouts and accessors, or small macros, inline functions and templates
    (ten or fewer lines in length), you do both of the following:

       a) Give prominent notice with each copy of the object code that the
       Library is used in it and that the Library and its use are
       covered by this License.

       b) Accompany the object code with a copy of the GNU GPL and this license
       document.

      4. Combined Works.

      You may convey a Combined Work under terms of your choice that,
    taken together, effectively do not restrict modification of the
    portions of the Library contained in the Combined Work and reverse
    engineering for debugging such modifications, if you also do each of
    the following:

       a) Give prominent notice with each copy of the Combined Work that
       the Library is used in it and that the Library and its use are
       covered by this License.

       b) Accompany the Combined Work with a copy of the GNU GPL and this license
       document.

       c) For a Combined Work that displays copyright notices during
       execution, include the copyright notice for the Library among
       these notices, as well as a reference directing the user to the
       copies of the GNU GPL and this license document.

       d) Do one of the following:

           0) Convey the Minimal Corresponding Source under the terms of this
           License, and the Corresponding Application Code in a form
           suitable for, and under terms that permit, the user to
           recombine or relink the Application with a modified version of
           the Linked Version to produce a modified Combined Work, in the
           manner specified by section 6 of the GNU GPL for conveying
           Corresponding Source.

           1) Use a suitable shared library mechanism for linking with the
           Library.  A suitable mechanism is one that (a) uses at run time
           a copy of the Library already present on the user's computer
           system, and (b) will operate properly with a modified version
           of the Library that is interface-compatible with the Linked
           Version.

       e) Provide Installation Information, but only if you would otherwise
       be required to provide such information under section 6 of the
       GNU GPL, and only to the extent that such information is
       necessary to install and execute a modified version of the
       Combined Work produced by recombining or relinking the
       Application with a modified version of the Linked Version. (If
       you use option 4d0, the Installation Information must accompany
       the Minimal Corresponding Source and Corresponding Application
       Code. If you use option 4d1, you must provide the Installation
       Information in the manner specified by section 6 of the GNU GPL
       for conveying Corresponding Source.)

      5. Combined Libraries.

      You may place library facilities that are a work based on the
    Library side by side in a single library together with other library
    facilities that are not Applications and are not covered by this
    License, and convey such a combined library under terms of your
    choice, if you do both of the following:

       a) Accompany the combined library with a copy of the same work based
       on the Library, uncombined with any other library facilities,
       conveyed under the terms of this License.

       b) Give prominent notice with the combined library that part of it
       is a work based on the Library, and explaining where to find the
       accompanying uncombined form of the same work.

      6. Revised Versions of the GNU Lesser General Public License.

      The Free Software Foundation may publish revised and/or new versions
    of the GNU Lesser General Public License from time to time. Such new
    versions will be similar in spirit to the present version, but may
    differ in detail to address new problems or concerns.

      Each version is given a distinguishing version number. If the
    Library as you received it specifies that a certain numbered version
    of the GNU Lesser General Public License "or any later version"
    applies to it, you have the option of following the terms and
    conditions either of that published version or of any later version
    published by the Free Software Foundation. If the Library as you
    received it does not specify a version number of the GNU Lesser
    General Public License, you may choose any version of the GNU Lesser
    General Public License ever published by the Free Software Foundation.

      If the Library as you received it specifies that a proxy can decide
    whether future versions of the GNU Lesser General Public License shall
    apply, that proxy's public statement of acceptance of any version is
    permanent authorization for you to choose that version for the
    Library.

### Electron and Chromium

The installed app is built on Electron (MIT) and Chromium. Their licences ship inside the installer, next to `BlotStudio.exe`: `LICENSE.electron.txt` (Electron) and
`LICENSES.chromium.html` (Chromium and the libraries inside it, with their licence texts). Both files are part of the packaged app and are not copied here.
