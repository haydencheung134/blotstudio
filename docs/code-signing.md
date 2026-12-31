# Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org)

BlotStudio plans to apply to SignPath Foundation. Until the application is approved, releases are not code-signed.

## How a release is built and signed

GitHub builds the Windows installer from the public source code of this repository, with the [Release workflow](https://github.com/haydencheung134/blotstudio/blob/main/.github/workflows/release.yml). Once signing is set up, the installer then goes to SignPath, where an approver checks and approves each signing request by hand. Download BlotStudio only from the [Releases page](https://github.com/haydencheung134/blotstudio/releases).

## Team roles

- Committers and reviewers: [haydencheung134](https://github.com/haydencheung134)
- Approvers: [haydencheung134](https://github.com/haydencheung134)

## Privacy

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

The connection to an AI assistant is off until you connect an AI app yourself. What the assistant reads goes only to the app you connected, and that app's own privacy policy applies to it. When you click a link to a web page, such as the BlotStudio page on GitHub or its documentation, your browser opens it, and the privacy policy of that website applies. See [AI assistants](guide/ai-assistants.md) for what an assistant can read.
