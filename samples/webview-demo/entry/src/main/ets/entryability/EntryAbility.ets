import UIAbility from '@ohos.app.ability.UIAbility';
import window from '@ohos.window';
import webview from '@ohos.web.webview';

export default class EntryAbility extends UIAbility {
  onCreate(): void {
    // The whole point of this sample: expose the ArkWeb devtools socket so a
    // host can attach over CDP. A real app would gate this on a debug build.
    webview.WebviewController.setWebDebuggingAccess(true);
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/Index', (err) => {
      if (err.code) {
        console.error(`loadContent failed: ${JSON.stringify(err)}`);
      }
    });
  }
}
