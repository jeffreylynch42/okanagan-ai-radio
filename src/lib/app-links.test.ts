import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { downloadPlan, isIosDevice, isIosSafari } from "./app-links";

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const IPHONE_CHROME =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";

describe("download app button", () => {
  it("hides itself inside the installed app", () => {
    assert.equal(downloadPlan({ appStoreUrl: "https://apps.apple.com/x", standalone: true, ios: true, canPrompt: false }), "hidden");
    assert.equal(downloadPlan({ appStoreUrl: "", standalone: true, ios: false, canPrompt: true }), "hidden");
  });

  it("sends iPhones to the App Store once there is a link, and to the Home Screen guide until then", () => {
    assert.equal(downloadPlan({ appStoreUrl: "https://apps.apple.com/x", standalone: false, ios: true, canPrompt: false }), "app-store");
    assert.equal(downloadPlan({ appStoreUrl: "", standalone: false, ios: true, canPrompt: false }), "ios-guide");
  });

  it("uses the browser's own install prompt elsewhere, with a menu hint as the fallback", () => {
    assert.equal(downloadPlan({ appStoreUrl: "", standalone: false, ios: false, canPrompt: true }), "install-prompt");
    assert.equal(downloadPlan({ appStoreUrl: "https://apps.apple.com/x", standalone: false, ios: false, canPrompt: true }), "install-prompt");
    assert.equal(downloadPlan({ appStoreUrl: "", standalone: false, ios: false, canPrompt: false }), "browser-guide");
  });

  it("recognises iPhones, iPads posing as Macs, and real Safari", () => {
    assert.equal(isIosDevice(IPHONE_SAFARI, 5), true);
    assert.equal(isIosDevice(MAC, 5), true);
    assert.equal(isIosDevice(MAC, 0), false);
    assert.equal(isIosSafari(IPHONE_SAFARI), true);
    assert.equal(isIosSafari(IPHONE_CHROME), false);
  });
});
