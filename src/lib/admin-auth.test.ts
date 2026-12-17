import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  adminAllowed,
  adminConfigured,
  adminPasscodes,
  makeToken,
  matchAdminPasscode,
  primaryAdminAllowed,
} from "./auth";
import { parsePasscodeList } from "./config";

const saved = {
  main: process.env.ADMIN_PASSCODE,
  extra: process.env.ADMIN_EXTRA_PASSCODES,
};

function setEnv(main: string | undefined, extra: string | undefined) {
  if (main === undefined) delete process.env.ADMIN_PASSCODE;
  else process.env.ADMIN_PASSCODE = main;
  if (extra === undefined) delete process.env.ADMIN_EXTRA_PASSCODES;
  else process.env.ADMIN_EXTRA_PASSCODES = extra;
}

afterEach(() => setEnv(saved.main, saved.extra));

describe("extra admin passcodes", () => {
  it("parses comma- and newline-separated lists, trimming and dropping empties", () => {
    assert.deepEqual(parsePasscodeList(undefined), []);
    assert.deepEqual(parsePasscodeList(""), []);
    assert.deepEqual(parsePasscodeList(" a , ,b\n c \r\n,"), ["a", "b", "c"]);
    // Colons are part of the passcode, not a label separator.
    assert.deepEqual(parsePasscodeList("niko:secret"), ["niko:secret"]);
  });

  it("keeps the primary passcode working exactly as before", () => {
    setEnv("main-secret", undefined);
    assert.equal(adminConfigured(), true);
    assert.deepEqual(adminPasscodes(), ["main-secret"]);
    assert.equal(matchAdminPasscode("main-secret"), "main-secret");
    assert.equal(matchAdminPasscode("nope"), null);
    const cookie = makeToken("main-secret", "admin");
    assert.equal(adminAllowed(cookie), true);
    assert.equal(primaryAdminAllowed(cookie), true);
    assert.equal(adminAllowed(undefined), false);
    assert.equal(adminAllowed("garbage"), false);
    // A listener token made from the same passcode is not an admin cookie.
    assert.equal(adminAllowed(makeToken("main-secret", "listener")), false);
  });

  it("accepts a single extra passcode", () => {
    setEnv("main-secret", "niko-secret");
    assert.equal(matchAdminPasscode("niko-secret"), "niko-secret");
    const cookie = makeToken("niko-secret", "admin");
    assert.equal(adminAllowed(cookie), true);
    assert.equal(primaryAdminAllowed(cookie), false);
  });

  it("accepts comma- and newline-separated extra passcodes with spaces", () => {
    setEnv("main-secret", " niko-secret, sam-secret \n pat-secret ,,");
    assert.deepEqual(adminPasscodes(), ["main-secret", "niko-secret", "sam-secret", "pat-secret"]);
    for (const passcode of ["niko-secret", "sam-secret", "pat-secret"]) {
      assert.equal(matchAdminPasscode(passcode), passcode);
      assert.equal(adminAllowed(makeToken(passcode, "admin")), true);
    }
  });

  it("rejects an invalid passcode and an empty one", () => {
    setEnv("main-secret", "niko-secret");
    assert.equal(matchAdminPasscode("wrong"), null);
    assert.equal(matchAdminPasscode(""), null);
    assert.equal(adminAllowed(makeToken("wrong", "admin")), false);
  });

  it("revokes an extra passcode's cookie when it is removed, without logging out the primary admin", () => {
    setEnv("main-secret", "niko-secret,sam-secret");
    const jeff = makeToken("main-secret", "admin");
    const niko = makeToken("niko-secret", "admin");
    const sam = makeToken("sam-secret", "admin");
    assert.equal(adminAllowed(niko), true);
    assert.equal(adminAllowed(sam), true);

    setEnv("main-secret", "sam-secret");
    assert.equal(adminAllowed(niko), false);
    assert.equal(matchAdminPasscode("niko-secret"), null);
    assert.equal(adminAllowed(sam), true);
    assert.equal(adminAllowed(jeff), true);

    setEnv("main-secret", undefined);
    assert.equal(adminAllowed(niko), false);
    assert.equal(adminAllowed(sam), false);
    assert.equal(adminAllowed(jeff), true);
  });

  it("counts as configured when only extra passcodes are set", () => {
    setEnv(undefined, "niko-secret");
    assert.equal(adminConfigured(), true);
    assert.equal(matchAdminPasscode("niko-secret"), "niko-secret");
    assert.equal(adminAllowed(makeToken("niko-secret", "admin")), true);
    assert.equal(primaryAdminAllowed(makeToken("niko-secret", "admin")), false);

    setEnv(undefined, undefined);
    assert.equal(adminConfigured(), false);
    assert.equal(adminAllowed(makeToken("niko-secret", "admin")), false);
  });

  it("treats an extra that duplicates the primary as the primary", () => {
    setEnv("main-secret", "main-secret");
    assert.deepEqual(adminPasscodes(), ["main-secret"]);
    assert.equal(matchAdminPasscode("main-secret"), "main-secret");
  });
});
