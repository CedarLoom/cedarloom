# Countdown, an example extension for CedarLoom

It shows on the Home page of the CedarLoom app how many days are left until a date you set. Use it as the start of your own extension.

**Start here: [Your first extension](https://cedarloom.github.io/cedarloom/extensions/your-first-extension).** The page takes you from this repository to the number on Home, step by step.

| File | What it is |
|---|---|
| `cedarloom-extension.json` | The manifest: it tells CedarLoom what the extension adds |
| `bin/countdown.mjs` | The program CedarLoom runs: settings in, JSON out |
| `test/countdown.test.mjs` | The test of the program |

You need Node.js 22.19 or newer. Run the test:

```sh
node --test
```

This repository is a copy of the folder `site/extension-example` in [CedarLoom/cedarloom](https://github.com/CedarLoom/cedarloom), where every change of CedarLoom is tested against it. Report a problem there.
