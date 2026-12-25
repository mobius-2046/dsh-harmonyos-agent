# Third-party notices

This repository includes Skills copied from the Huawei Device HarmonyOS agent skills repository:

- Source: https://gitcode.com/HarmonyOS_Skills/harmonyos-agent-skills
- Commit: `9915127cd3ff1a39f9c940cb8a69ea090cafab0d`
- Copyright (c) 2026 Huawei Device Co., Ltd.
- License: MIT

Copied content (kept under `skills/`, with integration notes added for this plugin):

- `skills/hmos-window-immersive/`
- `skills/hmos-multidevice-screen-window-size/`
- `skills/hmos-multidevice-scenario-entry/references/multi-device-verification.md`

Modifications for `dsh-harmony`: both `SKILL.md` routing files were condensed into
lightweight routers with a DSH-specific on-demand reading policy (simple tasks
do not load all references or assets), API-version check notes, and verification
guidance. The `references/` and `assets/` files remain the upstream documents
from the pinned commit above.

## MIT License

Copyright (c) 2026 Huawei Device Co., Ltd.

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
